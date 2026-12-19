package com.stephensookra.sorrywave.shipped

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Frozen: the reply models of the released APK, versionCode 2, copied from Models.kt, Rooms.kt and
// Speech.kt at commit 5bb16fd (methods left out). An installed app keeps these, so ContractTest
// decodes the server's replies with them. versionCode 1 requires the same keys. Never edit this
// file to make a test pass: change the server's reply instead. Delete it only when no build this
// old can still be installed.

@Serializable
data class CornerSummary(
    val slug: String, val title: String, val city: String, val sourceKind: String,
    val judgeDoor: Boolean, val windowStart: String, val windowEnd: String,
)

@Serializable
data class Leg(val legId: String, val name: String, val bearingDeg: Double)

@Serializable
data class Corner(
    @SerialName("_id") val id: String,
    @SerialName("_creationTime") val creationTime: Double,
    val slug: String, val title: String, val city: String, val sourceKind: String,
    val radiusM: Double, val legs: List<Leg>, val eraNotes: String? = null,
    val snapshotSha256: String, val retrievedAt: String? = null,
    val windowStart: String, val windowEnd: String,
    val attribution: List<String>, val judgeDoor: Boolean,
)

@Serializable
data class Vehicle(val leg: String?, val maneuver: String, val onRed: Boolean? = null)

@Serializable
data class Crash(
    @SerialName("_id") val id: String,
    val date: String, val x: Double, val y: Double, val collisionType: String?,
    // The dots view omits all three fields.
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

@Serializable data class Opened(val roomId: String, val expiresAt: Double)
@Serializable data class Pushed(val written: Boolean)
@Serializable data class Refusal(val code: String, val options: List<String> = emptyList())

@Serializable
data class Current(
    @SerialName("_id") val id: String, val cornerSlug: String, val kind: String,
    val expiresAt: Double, val expired: Boolean, val live: Partial?,
)

@Serializable
data class Partial(
    val words: String, val engine: String, val progress: Double, val updatedAt: Double,
    val ended: String? = null, val clearGen: Double? = null,
    val fromLeg: String? = null, val movement: Turn? = null,
)

@Serializable
class Mint(
    val ok: Boolean, val token: String? = null, val expiresInSeconds: Double? = null,
    val maxSessionSeconds: Double? = null, val model: String? = null,
    val reason: String? = null, val retryAfterMs: Double? = null,
)
