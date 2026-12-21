package com.stephensookra.sorrywave

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class TellTest {
    @Test fun debugStartsInJudgeAndOnlyThatRoomsKindDeterminesThePile() {
        assertEquals("judge", roomKind(BuildConfig.DEBUG))
        assertEquals("public", roomKind(false))
        val preview = Preview(Room("id", "judge", "corner", "device"), "raw", "kept", "typed")
        val args = preview.saveArgs(true, "frey-n", Turn.RIGHT)
        assertEquals("id", args["roomId"])
        assertEquals("raw", args["text"])
        assertFalse("words" in args)
        assertFalse("pile" in args)
        assertEquals("frey-n", args["fromLeg"])
        assertEquals("RIGHT", args["movement"])
        assertEquals(1.0, args["clientVersion"])
        assertEquals(mapOf("storeWords" to true, "publicCorner" to true, "trainingDisclosed" to false),
            args["consent"])
        val private = preview.saveArgs(false, "frey-n", Turn.U_TURN)
        assertEquals("U_TURN", private["movement"])
        assertEquals(false, (private["consent"] as Map<*, *>)["publicCorner"])
    }

    @Test fun aReadingIsUsableOnlyWithATurnAndAChoice() {
        val json = Json { ignoreUnknownKeys = true }
        val read = json.decodeFromString<Reading>("""{"kind":"read","movement":"LEFT",
            "choices":[{"fromLeg":"roosevelt-w","line":"A car was turning left from the west on Roosevelt Rd."}]}""")
        assertTrue(read.usable)
        assertEquals(Choice("roosevelt-w", "A car was turning left from the west on Roosevelt Rd."), read.choices.single())
        val refused = json.decodeFromString<Reading>("""{"kind":"refused","code":"NO_MOVEMENT"}""")
        assertFalse(refused.usable)
        assertEquals("NO_MOVEMENT", refused.code)
        assertFalse(read.copy(choices = emptyList()).usable)
    }

    @Test fun onlyAcceptCurrentWordsForThisRoomAndEngine() {
        val current = Json.decodeFromString<Current>("""{"_id":"r","kind":"judge","cornerSlug":"here",
            "expiresAt":100,"expired":false,"live":{"words":"kept exactly","engine":"voice",
            "progress":1,"updatedAt":50}}""")
        val room = Room("r", "judge", "here", "device")
        assertEquals("kept exactly", current.wordsFor(room, "voice"))
        assertNull(current.wordsFor(room.copy(kind = "public"), "voice"))
        assertNull(current.wordsFor(room.copy(slug = "there"), "voice"))
        assertNull(current.wordsFor(room, "typed"))
        assertNull(current.copy(expired = true).wordsFor(room, "voice"))
        assertNull(current.copy(live = null).wordsFor(room, "voice"))
    }

    @Test fun placeOnlyAnAvailableExit() {
        val legs = listOf(Leg("e","East",68.2), Leg("se","Southeast",149.3),
            Leg("sw","Southwest",234.8), Leg("nw","Northwest",319.2))
        assertEquals("nw", exitLeg(legs, "e", Turn.RIGHT)?.legId)
        assertEquals("sw", exitLeg(legs, "e", Turn.STRAIGHT)?.legId)
        assertEquals("e", exitLeg(legs, "e", Turn.U_TURN)?.legId)
        assertNull(exitLeg(legs.take(1), "e", Turn.LEFT))
    }

    @Test fun takeBackSendsOnlyTheAccountAndTheDeviceHash() {
        val saved = Saved("acct1", "e", Turn.LEFT, 0.0, "stamp", "records", false)
        assertEquals(mapOf("accountId" to "acct1", "keyHash" to "device"), takeBackArgs(saved, "device"))
        val removed = Json.decodeFromString<Removed>("""{"removed":true}""")
        assertTrue(removed.removed)
    }

    @Test fun othersShowAsACountAndTheLatestMonthNeverWords() {
        assertNull(othersLine(emptyList()))
        val story = Json { ignoreUnknownKeys = true }.decodeFromString<Story>(
            """{"accountId":"a","seat":"walker","monthBucket":"2026-11","engine":"typed",
            "wordsKept":"planted words"}""")
        assertEquals("1 other story told this way, latest in November 2026.", othersLine(listOf(story)))
        val later = story.copy(accountId = "b", monthBucket = "2026-12")
        val line = othersLine(listOf(story, later))
        assertEquals("2 other stories told this way, latest in December 2026.", line)
        assertFalse(line!!.contains("planted"))
    }

    @Test fun aFullMatchListSaysAtLeastBecauseTheServerStopsAtItsLimit() {
        val one = Json { ignoreUnknownKeys = true }.decodeFromString<Story>(
            """{"accountId":"x","seat":"walker","monthBucket":"2026-12","engine":"typed"}""")
        fun rows(n: Int, own: Boolean) =
            List(n) { i -> one.copy(accountId = if (own && i == 0) "me" else "s$i") }
        assertEquals("At least 49 other stories told this way, latest in December 2026.",
            othersLineFor(rows(MATCHES_LIMIT, own = true), "me"))
        assertEquals("At least 50 other stories told this way, latest in December 2026.",
            othersLineFor(rows(MATCHES_LIMIT, own = false), "me"))
        assertEquals("49 other stories told this way, latest in December 2026.",
            othersLineFor(rows(MATCHES_LIMIT - 1, own = false), "me"))
        assertEquals("48 other stories told this way, latest in December 2026.",
            othersLineFor(rows(MATCHES_LIMIT - 1, own = true), "me"))
        assertNull(othersLineFor(null, "me"))
        assertNull(othersLineFor(rows(1, own = true), "me"))
    }

    @Test fun theMatchLimitIsTheServersLimit() {
        val server = java.io.File("../../convex/accounts.ts").readText()
        assertTrue(server.contains("const MATCHES_LIMIT = $MATCHES_LIMIT;"))
        assertTrue(server.contains(".take(MATCHES_LIMIT)"))
    }
}
