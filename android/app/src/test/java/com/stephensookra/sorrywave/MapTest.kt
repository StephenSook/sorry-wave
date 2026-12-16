package com.stephensookra.sorrywave

import org.junit.Assert.*
import org.junit.Test
import java.io.File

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

    @Test fun countUsesSnapshotMonths() {
        assertEquals("1 crash on file within 40 m, Dec 2023 to Nov 2026.",
            countLine(1, 40, "2023-12-18", "2026-11-17"))
    }
}
