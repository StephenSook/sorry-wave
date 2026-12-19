package com.stephensookra.sorrywave

import android.content.Context
import java.security.MessageDigest
import java.security.SecureRandom
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

fun roomKind(judge: Boolean) = if (judge) "judge" else "public"

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

@Synchronized
fun deviceHash(context: Context): String {
    val prefs = context.getSharedPreferences("device", Context.MODE_PRIVATE)
    val key = prefs.getString("key", null) ?: ByteArray(32).also {
        SecureRandom().nextBytes(it)
    }.hex().also { check(prefs.edit().putString("key", it).commit()) }
    return MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).hex()
}

data class Room(val id: String, val kind: String, val slug: String, val keyHash: String) {
    val args get() = mapOf("roomId" to id, "keyHash" to keyHash)
}

@Serializable data class Opened(val roomId: String, val expiresAt: Double)
@Serializable data class Pushed(val written: Boolean)
@Serializable data class Refusal(val code: String, val options: List<String> = emptyList())

@Serializable
data class Current(
    @SerialName("_id") val id: String, val cornerSlug: String, val kind: String,
    val expiresAt: Double, val expired: Boolean, val live: Partial? = null,
) {
    fun wordsFor(room: Room, engine: String): String? {
        if (expired || room.id != id || room.slug != cornerSlug || room.kind != kind) return null
        return live?.takeIf { it.engine == engine && it.ended == null && it.progress == 1.0 }
            ?.words?.takeIf { it.isNotBlank() }
    }
}

@Serializable
data class Partial(
    val words: String, val engine: String, val progress: Double, val updatedAt: Double,
    val ended: String? = null, val clearGen: Double? = null,
    val fromLeg: String? = null, val movement: Turn? = null,
)

data class Preview(val room: Room, val original: String, val kept: String, val engine: String) {
    // Omit words. This asks add to scrub the original once, exactly like pushPartial.
    // fromLeg and movement are the reading the person tapped. clientVersion 1 makes the server
    // refuse a save without them; it reads the words again and its reading wins (READING_CHANGED).
    fun saveArgs(publish: Boolean, fromLeg: String, movement: Turn) = buildMap<String, Any> {
        putAll(room.args)
        put("text", original)
        put("engine", engine)
        put("fromLeg", fromLeg)
        put("movement", movement.name)
        put("clientVersion", 1.0)
        put("consent", mapOf("publicCorner" to publish, "storeWords" to true, "trainingDisclosed" to false))
    }
}
