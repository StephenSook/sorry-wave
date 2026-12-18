package com.stephensookra.sorrywave

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class ModelsTest {
    // The two record views in convex/corners.ts and the public fields in convex/schema.ts.
    private val summary = """
        "city":"Kennesaw, GA","slug":"ga-chastain-frey","title":"Chastain Rd x Frey Rd",
        "sourceKind":"dots","judgeDoor":false,"windowStart":"2023-12-18","windowEnd":"2026-11-17"
    """

    @Test fun listAndGeorgiaPile() {
        val list = Json.decodeFromString<List<CornerSummary>>("[{$summary}]")
        val pile = Json.decodeFromString<Pile>("""{
            "corner":{$summary,"_id":"c","_creationTime":42.1,"radiusM":40.0,
                "legs":[{"legId":"chastain-e","name":"Chastain Road","bearingDeg":68.2}],
                "snapshotSha256":"hash","attribution":["Source: Georgia DOT Crash Data Dashboard, downloaded 2026-12-16. Locations are approximate."]},
            "records":[{"_id":"r","date":"2026-10-01","x":1.0,"y":2,"collisionType":null}],
            "rowsHidden":false}""")
        assertEquals(list.single().slug, pile.corner.slug)
        assertNull(pile.records.single().vehicles)
        assertNull(pile.corner.retrievedAt)
        assertNull(Json.decodeFromString<Pile?>("null"))
    }

    @Test fun fullRecordWithNullableFields() {
        val r = Json.decodeFromString<Crash>("""{"_id":"r","date":"2026-10-01",
            "x":-1.5,"y":2,"collisionType":"Turning","pedBike":null,
            "vehicles":[{"leg":null,"maneuver":"PARKED"},{"leg":"halsted-n","maneuver":"LEFT","onRed":false}],
            "movementKey":"halsted-n:LEFT"}""")
        assertEquals(false, r.vehicles!!.last().onRed)
        assertNull(r.vehicles.first().leg)
    }

    @Test fun liveAndSaveResponse() {
        val live = Json.decodeFromString<Live>("""{"recordsTotal":1.0,"neighboursPublic":0,
            "byMovement":{"halsted-n:LEFT":1.0}}""")
        assertEquals(1.0, live.byMovement["halsted-n:LEFT"])
        assertNull(Json.decodeFromString<Live?>("null"))
        val saved = Json.decodeFromString<Saved>("""{"accountId":"a","fromLeg":"halsted-n",
            "movement":"LEFT","matchCount":1.0,"stamp":"MATCH","basis":"records","held":true}""")
        assertTrue(saved.held)
        assertEquals(Turn.LEFT, saved.movement)
    }

    @Test fun spokenCornerTitleSaysAnd() {
        assertEquals("Chastain Rd and Frey Rd", spokenCornerTitle("Chastain Rd x Frey Rd"))
        assertEquals("Xavier Ave", spokenCornerTitle("Xavier Ave"))
    }
}
