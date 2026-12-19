package com.stephensookra.sorrywave

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant

class MapTest {
    @Test fun allFourRoadsReadInLocalMeters() {
        val files = File("../../data/corners").listFiles { file -> file.extension == "json" }!!
        assertEquals(4, files.size)
        for (file in files) {
            val map = parseMap(file.nameWithoutExtension, file.readText())
            assertTrue(map.roads.all { it.points.size >= 2 })
            assertTrue(map.roads.isNotEmpty())
        }
    }

    @Test fun nearbySpotsJoinTheBusiestRealPosition() {
        val points = listOf(Point(2.0, 0.0), Point(0.0, 0.0), Point(0.0, 0.0), Point(6.0, 0.0))
        assertEquals(listOf(3, 1), groupSpots(points, 358f).values.toList())
        assertEquals(Point(0.0, 0.0), groupSpots(points, 358f).keys.first())
        assertEquals(3, groupSpots(points, 800f).size)
    }

    @Serializable
    private class Said(
        val name: String, val corner: Corner, val recordsTotal: Int, val now: String,
        val count: String, val freshness: String,
    )

    /** The site writes these cases with its own functions (convex/nativeFreshness.test.ts). */
    @Test fun countAndFreshnessSayWhatTheSiteSays() {
        val cases = Json { ignoreUnknownKeys = true }.decodeFromString<List<Said>>(
            File("../../data/native-contract/freshness.json").readText())
        assertTrue("only ${cases.size} cases read", cases.size >= 10)
        for (case in cases) {
            assertEquals(case.name, case.count, case.corner.countLine(case.recordsTotal))
            assertEquals(case.name, case.freshness, case.corner.freshnessLine(Instant.parse(case.now)))
        }
    }
}
