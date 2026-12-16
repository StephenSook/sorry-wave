package com.stephensookra.sorrywave

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okio.ByteString.Companion.toByteString

private val http by lazy { OkHttpClient.Builder().followRedirects(false).build() }
private const val terminate = """{"type":"Terminate"}"""

// Talk is the only caller and checks RECORD_AUDIO immediately before launching.
@SuppressLint("MissingPermission")
private fun microphone(): AudioRecord {
    val mono = AudioFormat.CHANNEL_IN_MONO
    val pcm = AudioFormat.ENCODING_PCM_16BIT
    for (rate in listOf(16000, 48000, 44100)) {
        val min = AudioRecord.getMinBufferSize(rate, mono, pcm)
        if (min <= 0) continue
        val mic = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, mono, pcm, maxOf(min, rate / 2))
        } catch (_: IllegalArgumentException) {
            continue
        }
        if (mic.state == AudioRecord.STATE_INITIALIZED && mic.sampleRate > 0) return mic
        mic.release()
    }
    error("Microphone unavailable")
}

private class Messages : WebSocketListener() {
    val inbox = Channel<String>(128)
    override fun onMessage(webSocket: WebSocket, text: String) {
        if (inbox.trySend(text).isFailure) inbox.close()
    }
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(1000, null)
        inbox.close()
    }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        inbox.close()
    }
}

private fun connect(mint: Mint, streets: List<String>, messages: Messages): WebSocket {
    val url = "https://streaming.assemblyai.com/v3/ws".toHttpUrl().newBuilder()
        .addQueryParameter("token", requireNotNull(mint.token))
        .addQueryParameter("sample_rate", "16000")
        .addQueryParameter("encoding", "pcm_s16le")
        .addQueryParameter("speech_model", requireNotNull(mint.model))
        .addQueryParameter("keyterms_prompt", Json.encodeToString(streets))
        .build()
    return http.newWebSocket(Request.Builder().url(url).build(), messages)
}

private fun WebSocket.audio(data: ByteArray) {
    check(queueSize() < 96000 && send(data.toByteString()))
}

suspend fun recordStory(
    mintToken: suspend () -> Mint,
    streets: List<String>,
    stop: Deferred<Unit>,
    onLive: (String) -> Unit,
): String = withContext(Dispatchers.IO) {
    val mic = microphone()
    var socket: WebSocket? = null
    var terminationSent = false
    val messages = Messages()
    val turns = Turns()
    try {
        val mint = withTimeout(10000) { mintToken() }
        check(mint.ok)
        val ws = connect(mint, streets, messages)
        socket = ws
        withTimeout(10000) {
            check(turns.update(messages.inbox.receive(), mint.model) == "Begin")
        }

        val frames = PcmFrames(mic.sampleRate)
        val buffer = ShortArray(mic.sampleRate / 50)
        val deadline = SystemClock.elapsedRealtime() + (requireNotNull(mint.maxSessionSeconds) * 1000).toLong() - 3000
        ensureActive()
        mic.startRecording()
        check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        withContext(Dispatchers.Main) { onLive("") }
        suspend fun process(raw: String): Boolean {
            when (turns.update(raw, mint.model)) {
                "Turn" -> withContext(Dispatchers.Main) { onLive(turns.live) }
                "Termination" -> return false
            }
            return true
        }

        while (!stop.isCompleted && SystemClock.elapsedRealtime() < deadline) {
            ensureActive()
            val event = messages.inbox.tryReceive()
            check(!event.isClosed)
            if (event.isSuccess) check(process(event.getOrThrow()))
            val n = mic.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING)
            check(n >= 0)
            if (n == 0) delay(8) else frames.push(buffer, n).forEach { ws.audio(it) }
        }
        mic.stop()
        frames.finish()?.let { ws.audio(it) }
        terminationSent = ws.send(terminate)
        check(terminationSent)
        withTimeoutOrNull(3000) {
            for (raw in messages.inbox) if (!process(raw)) break
        }
        turns.final
    } finally {
        mic.release()
        messages.inbox.cancel()
        socket?.let {
            if (!terminationSent) it.send(terminate)
            it.close(1000, null)
        }
    }
}
