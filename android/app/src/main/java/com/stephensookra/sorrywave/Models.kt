package com.stephensookra.sorrywave

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// The server may stop sending a nullable field, so each one needs "= null": without a default, a
// missing key fails the whole reply.
@Serializable
data class CornerSummary(
    val slug: String, val title: String, val city: String, val sourceKind: String,
    val judgeDoor: Boolean, val windowStart: String, val windowEnd: String,
)

@Serializable
data class Leg(val legId: String, val name: String, val bearingDeg: Double)

/** The daily refresh's dates on a corner; none on one it never reads (Georgia). */
@Serializable
data class Refresh(
    val checkedAt: String? = null, val changedAt: String? = null, val failure: Failure? = null,
) {
    @Serializable
    data class Failure(val reason: String? = null)
}

@Serializable
data class Corner(
    @SerialName("_id") val id: String,
    @SerialName("_creationTime") val creationTime: Double,
    val slug: String, val title: String, val city: String, val sourceKind: String,
    val radiusM: Double, val legs: List<Leg>, val eraNotes: String? = null,
    val snapshotSha256: String, val retrievedAt: String? = null,
    val windowStart: String, val windowEnd: String,
    val attribution: List<String>, val judgeDoor: Boolean, val refresh: Refresh? = null,
)

@Serializable
data class Vehicle(val leg: String? = null, val maneuver: String, val onRed: Boolean? = null)

@Serializable
data class Crash(
    @SerialName("_id") val id: String,
    val date: String, val x: Double, val y: Double, val collisionType: String? = null,
    val vehicles: List<Vehicle>? = null, val movementKey: String? = null, val pedBike: Boolean? = null,
)

@Serializable
data class Pile(val corner: Corner, val records: List<Crash>, val rowsHidden: Boolean)

// With slug alone corners:live omits room. All Convex v.number values are doubles.
@Serializable
data class Live(
    val recordsTotal: Double, val neighboursPublic: Double, val byMovement: Map<String, Double>,
)

@Serializable
enum class Turn { STRAIGHT, LEFT, RIGHT, U_TURN }

/** One approach the words allow, said the way a text reply says it. */
@Serializable
data class Choice(val fromLeg: String, val line: String)

/** accounts:reading: what the server reads in the words before a save, or its refusal code. */
@Serializable
data class Reading(
    val kind: String, val movement: Turn? = null, val choices: List<Choice> = emptyList(),
    val code: String? = null,
) {
    val usable get() = kind == "read" && movement != null && choices.isNotEmpty()
}

@Serializable
data class Saved(
    val accountId: String, val fromLeg: String, val movement: Turn, val matchCount: Double,
    val stamp: String, val basis: String, val held: Boolean,
)

@Serializable
data class Story(
    val accountId: String, val seat: String, val otherParty: String? = null,
    val monthBucket: String, val engine: String,
)

@Serializable
data class Removed(val removed: Boolean)

// accounts:removeMine proves ownership with the device key hash alone.
fun takeBackArgs(saved: Saved, keyHash: String) =
    mapOf("accountId" to saved.accountId, "keyHash" to keyHash)

// Screen readers say the "x" in a corner name as a letter. Shown text keeps the stored title.
fun spokenCornerTitle(title: String) = title.replace(" x ", " and ")
