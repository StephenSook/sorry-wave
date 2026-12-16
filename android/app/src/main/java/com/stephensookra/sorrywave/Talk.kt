package com.stephensookra.sorrywave

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.*

@Composable
fun Talk(
    repo: ConvexRepository, corner: Corner, kind: String, enabled: Boolean,
    onRecording: (Boolean) -> Unit, onFinal: (Room, String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val focus = LocalFocusManager.current
    var session by remember { mutableStateOf<Job?>(null) }
    var stop by remember { mutableStateOf<CompletableDeferred<Unit>?>(null) }
    var message by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf(false) }

    fun start() {
        if (session != null || !enabled) return
        focus.clearFocus()
        onRecording(true)
        message = "Connecting..."
        val signal = CompletableDeferred<Unit>()
        session = scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                val room = withTimeout(10000) {
                    val hash = withContext(Dispatchers.IO) { deviceHash(context) }
                    repo.open(corner.slug, kind, hash)
                }
                val words = recordStory({ repo.mint(room) }, corner.legs.map { it.name }.distinct(), signal) {
                    if (!signal.isCompleted) {
                        stop = signal
                        message = it.ifBlank { "Listening..." }
                    }
                }
                message = when {
                    words.isBlank() -> "No final words. Try again or type."
                    words.length > 4000 -> "Story too long. Try a shorter recording."
                    else -> {
                        onFinal(room, words)
                        ""
                    }
                }
            } catch (e: Exception) {
                ensureActive()
                message = "Voice unavailable. You can type instead."
            } finally {
                session = null
                stop = null
                onRecording(false)
            }
        }
    }

    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (pending) {
            pending = false
            if (granted) start() else message = "Microphone off. You can type instead."
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        pending = false
        session?.cancel()
        message = ""
    }
    if (message.isNotEmpty() && (session != null || enabled)) Text(message, maxLines = 5)
    if (session != null) {
        OutlinedButton(onClick = {
            if (stop == null) {
                session?.cancel()
                message = ""
            } else {
                stop?.complete(Unit)
                message = "Finishing..."
            }
        }) { Text(if (stop == null) "Cancel" else "Stop") }
    } else if (enabled) {
        OutlinedButton(enabled = !pending, onClick = {
            if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                start()
            } else {
                pending = true
                permission.launch(Manifest.permission.RECORD_AUDIO)
            }
        }) { Text("Talk") }
        Text(VOICE_NOTICE, style = MaterialTheme.typography.bodySmall, color = Muted)
        wordsPageUrl(BuildConfig.CONVEX_URL)?.let { url ->
            val uriHandler = LocalUriHandler.current
            TextButton(onClick = { uriHandler.openUri(url) }) {
                Text("Where it goes", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
