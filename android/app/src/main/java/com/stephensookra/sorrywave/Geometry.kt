package com.stephensookra.sorrywave

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.hypot
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class StreetMap(val slug: String, val roads: List<Road>)

@Serializable
data class Road(val highway: String, val oneway: String, val points: List<List<Double>>) {
    val width: Float get() = when (highway) {
        "primary" -> if (oneway == "yes") 11f else 20f
        "secondary" -> if (oneway == "yes") 9f else 16f
        "tertiary" -> if (oneway == "yes") 7f else 12f
        else -> if (oneway == "yes") 5f else 9f
    }
}

private val mapJson = Json { ignoreUnknownKeys = true }

fun parseMap(slug: String, json: String): StreetMap {
    val map = mapJson.decodeFromString<StreetMap>(json)
    require(map.slug == slug && map.roads.isNotEmpty())
    require(map.roads.all { road ->
        road.points.size >= 2 && road.points.all { it.size == 2 && it.all(Double::isFinite) }
    })
    return map
}

data class Point(val x: Double, val y: Double)

// Same 120 m viewport and 7.65 dp ring diameter as src/corner/geometry.ts.
fun groupSpots(points: List<Point>, widthDp: Float): Map<Point, Int> {
    val distance = 7.65 * 120 / widthDp
    val spots = linkedMapOf<Point, Int>()
    val exact = points.groupingBy { it }.eachCount()
    for (point in exact.keys.sortedWith(compareByDescending<Point> { exact[it] }
        .thenBy { it.x }.thenBy { it.y })) {
        val at = spots.keys.firstOrNull { hypot(it.x - point.x, it.y - point.y) < distance } ?: point
        spots[at] = spots.getOrDefault(at, 0) + exact.getValue(point)
    }
    return spots
}

fun countLine(count: Int, radius: Int, start: String, end: String): String {
    val format = DateTimeFormatter.ofPattern("MMM yyyy", Locale.US)
    fun month(iso: String) = LocalDate.parse(iso.take(10)).format(format)
    val noun = if (count == 1) "crash" else "crashes"
    return "$count $noun on file within $radius m, ${month(start)} to ${month(end)}."
}
