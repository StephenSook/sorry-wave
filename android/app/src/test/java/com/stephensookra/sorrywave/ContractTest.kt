package com.stephensookra.sorrywave

import com.stephensookra.sorrywave.shipped.CornerSummary as ShippedCornerSummary
import com.stephensookra.sorrywave.shipped.Current as ShippedCurrent
import com.stephensookra.sorrywave.shipped.Live as ShippedLive
import com.stephensookra.sorrywave.shipped.Mint as ShippedMint
import com.stephensookra.sorrywave.shipped.Opened as ShippedOpened
import com.stephensookra.sorrywave.shipped.Pile as ShippedPile
import com.stephensookra.sorrywave.shipped.Pushed as ShippedPushed
import com.stephensookra.sorrywave.shipped.Reading as ShippedReading
import com.stephensookra.sorrywave.shipped.Refusal as ShippedRefusal
import com.stephensookra.sorrywave.shipped.Removed as ShippedRemoved
import com.stephensookra.sorrywave.shipped.Saved as ShippedSaved
import com.stephensookra.sorrywave.shipped.Story as ShippedStory
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Decodes the server's own replies (data/native-contract/replies.json, written by
 * convex/nativeContract.test.ts) with this build's models and with the released APK's
 * (ShippedModels.kt). The JSON settings are the Convex client's: unknown keys are ignored, and a
 * missing key with no default fails.
 */
class ContractTest {
    @Serializable
    private class Replies(
        val list: List<CornerSummary>,
        val pileChicago: Pile,
        val pileGeorgia: Pile,
        val pileUnknown: Pile? = null,
        val live: Live,
        val liveUnknown: Live? = null,
        val mint: Mint,
        val mintRefused: Mint,
        val opened: Opened,
        val pushed: Pushed,
        val currentEmpty: Current,
        val currentUnknown: Current? = null,
        val currentWords: Current,
        val currentLanded: Current,
        val reading: Reading,
        val readingRefused: Reading,
        val refusedPickALeg: Refusal,
        val refusedReadingChanged: Refusal,
        val saved: Saved,
        val matches: List<Story>,
        val matchesUnknown: List<Story>? = null,
        val removed: Removed,
    )

    @Serializable
    private class ShippedReplies(
        val list: List<ShippedCornerSummary>,
        val pileChicago: ShippedPile,
        val pileGeorgia: ShippedPile,
        val pileUnknown: ShippedPile? = null,
        val live: ShippedLive,
        val liveUnknown: ShippedLive? = null,
        val mint: ShippedMint,
        val mintRefused: ShippedMint,
        val opened: ShippedOpened,
        val pushed: ShippedPushed,
        val currentEmpty: ShippedCurrent,
        val currentUnknown: ShippedCurrent? = null,
        val currentWords: ShippedCurrent,
        val currentLanded: ShippedCurrent,
        val reading: ShippedReading,
        val readingRefused: ShippedReading,
        val refusedPickALeg: ShippedRefusal,
        val refusedReadingChanged: ShippedRefusal,
        val saved: ShippedSaved,
        val matches: List<ShippedStory>,
        val matchesUnknown: List<ShippedStory>? = null,
        val removed: ShippedRemoved,
    )

    private val json = Json { ignoreUnknownKeys = true }
    private val sent = File("../../data/native-contract/replies.json").readText()

    @Test fun theReleasedAppDecodesEveryReply() {
        val r = json.decodeFromString<ShippedReplies>(sent)
        assertEquals(2, r.list.size)
        assertEquals(2, r.pileChicago.records.size)
        assertEquals(1, r.pileGeorgia.records.size)
        assertTrue(r.reading.usable)
        assertEquals(1, r.matches.size)
        assertTrue(r.mint.ok && !r.mintRefused.ok)
        assertTrue(r.removed.removed)
        assertEquals(listOf("roosevelt-e", "roosevelt-w"), r.refusedPickALeg.options)
        assertEquals("READING_CHANGED", r.refusedReadingChanged.code)
        assertTrue(r.mintRefused.retryAfterMs!! > 0)
    }

    @Test fun thisBuildDecodesEveryReply() {
        val r = json.decodeFromString<Replies>(sent)
        assertEquals("ga-chastain-frey", r.pileGeorgia.corner.slug)
        assertEquals(2, r.pileChicago.records.size)
        assertTrue(r.reading.usable)
        assertEquals(1, r.matches.size)
        assertTrue(r.mint.ok && !r.mintRefused.ok)
        assertTrue(r.removed.removed)
        assertEquals(listOf("roosevelt-e", "roosevelt-w"), r.refusedPickALeg.options)
        assertEquals("READING_CHANGED", r.refusedReadingChanged.code)
        assertTrue(r.mintRefused.retryAfterMs!! > 0)
    }

    /** A null key may be left out of a later reply, as records[].collisionType was. */
    @Test fun thisBuildDecodesRepliesWithEveryNullKeyLeftOut() {
        val all = json.parseToJsonElement(sent)
        val trimmed = withoutNulls(all)
        assertNotEquals(all, trimmed)
        assertEquals(json.decodeFromJsonElement<Replies>(all).pileChicago,
            json.decodeFromJsonElement<Replies>(trimmed).pileChicago)
    }

    private fun withoutNulls(value: JsonElement): JsonElement = when (value) {
        is JsonObject -> JsonObject(value.filterValues { it != JsonNull }.mapValues { withoutNulls(it.value) })
        is JsonArray -> JsonArray(value.map(::withoutNulls))
        else -> value
    }
}
