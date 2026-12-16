package com.stephensookra.sorrywave

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

// Keep the temporary token out of generated toString output.
@Serializable
class Mint(
    val ok: Boolean, val token: String? = null, val expiresInSeconds: Double? = null,
    val maxSessionSeconds: Double? = null, val model: String? = null,
    val reason: String? = null, val retryAfterMs: Double? = null,
)

@Serializable
private class Configuration(val model: String? = null)

@Serializable
private class Event(
    val type: String,
    @SerialName("turn_order") val order: Int? = null,
    @SerialName("end_of_turn") val ended: Boolean = false,
    val transcript: String? = null,
    val configuration: Configuration? = null,
)

class Turns {
    private val json = Json { ignoreUnknownKeys = true }
    private val events = sortedMapOf<Int, Event>()
    val live get() = text(false)
    val final get() = text(true)

    private fun text(finalOnly: Boolean) = events.values
        .filter { !finalOnly || it.ended }
        .mapNotNull { it.transcript?.trim()?.takeIf(String::isNotEmpty) }
        .joinToString(" ")

    fun update(message: String, model: String? = null): String {
        val event = json.decodeFromString<Event>(message)
        when (event.type) {
            "Begin" -> event.configuration?.model?.let { check(it == model) }
            "Turn" -> {
                val order = requireNotNull(event.order)
                if (events[order]?.ended != true) events[order] = event
            }
            "Error" -> error("Voice service error")
        }
        return event.type
    }
}

// Weighted average across input/output sample boundaries. One input sample spans
// 16000 ticks and one output spans inputRate ticks, so 44.1 kHz needs no rounding.
class PcmFrames(private val inputRate: Int) {
    init { require(inputRate > 0) }
    private var frame = ByteArray(3200)
    private var used = 0
    private var sum = 0L
    private var needed = inputRate

    fun push(samples: ShortArray, count: Int): List<ByteArray> = buildList {
        for (i in 0 until count) {
            var left = 16000
            while (left > 0) {
                val ticks = minOf(needed, left)
                sum += ticks.toLong() * samples[i]
                needed -= ticks
                left -= ticks
                if (needed == 0) {
                    val value = (sum / inputRate).toInt()
                    frame[used++] = value.toByte()
                    frame[used++] = (value shr 8).toByte()
                    needed = inputRate
                    sum = 0
                    if (used == frame.size) {
                        add(frame)
                        frame = ByteArray(3200)
                        used = 0
                    }
                }
            }
        }
    }

    fun finish(): ByteArray? {
        if (used == 0) return null
        val tail = frame.copyOf(maxOf(1600, used))
        used = 0
        return tail
    }
}
