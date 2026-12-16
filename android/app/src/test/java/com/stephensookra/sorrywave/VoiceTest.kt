package com.stephensookra.sorrywave

import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class VoiceTest {
    @Test fun pcmIsLittleEndianAndRetainsTheTailAcrossReads() {
        val pcm = PcmFrames(16000)
        val block = ShortArray(1601) { 0x1234 }
        assertTrue(pcm.push(block, 800).isEmpty())
        val bytes = pcm.push(block, 801).single()
        assertEquals(3200, bytes.size)
        assertArrayEquals(byteArrayOf(0x34, 0x12), bytes.take(2).toByteArray())
        val tail = pcm.finish()!!
        assertEquals(1600, tail.size)
        assertEquals(0x34, tail[0].toInt())
        assertEquals(0, tail[2].toInt())
        assertNull(pcm.finish())
    }

    @Test fun sampleCountsDoNotDriftAtFallbackRates() {
        for (rate in listOf(44100, 48000, 8000)) {
            val pcm = PcmFrames(rate)
            val input = ShortArray(rate) { 100 }
            val frames = input.asList().chunked(773).flatMap { pcm.push(it.toShortArray(), it.size) }
            assertEquals(10, frames.size)
            assertTrue(frames.all { it.size == 3200 && it.first().toInt() == 100 })
            assertNull(pcm.finish())
        }
    }

    @Test fun partialUpdatesReplaceOneTurnAndOnlyFinalsReachReview() {
        val turns = Turns()
        fun turn(i: Int, text: String, final: Boolean) =
            turns.update("""{"type":"Turn","turn_order":$i,"transcript":"$text","end_of_turn":$final}""")
        turn(1, "turn", false)
        turn(1, "turned left", true)
        turn(1, "late partial", false)
        turn(0, "a truck", true)
        turn(2, "on", false)
        assertEquals("a truck turned left on", turns.live)
        assertEquals("a truck turned left", turns.final)
    }

    @Test fun mintRefusalNeedsNoToken() {
        val refused = Json.decodeFromString<Mint>("""{"ok":false,"reason":"BUSY","retryAfterMs":3000}""")
        assertFalse(refused.ok)
        assertNull(refused.token)
    }
}
