package com.stephensookra.sorrywave

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.dp
import dev.convex.android.ConvexError
import kotlinx.coroutines.*
import kotlinx.serialization.json.Json
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

private val errors = Json { ignoreUnknownKeys = true }

private fun refusal(e: Exception): Refusal? = if (e is ConvexError)
    runCatching { errors.decodeFromString<Refusal>(e.data) }.getOrNull() else null

private fun message(code: String?) = when (code) {
    "NO_MOVEMENT", "NO_EXIT", "SAY_WHICH_STREET", "BAD_LEG" ->
        "Name the street and say which way the car went."
    "BUSY", "SLOW_DOWN", "PAUSED" -> "Please wait before trying again."
    "NO_ROOM", "EXPIRED" -> "Room closed. Review the story again."
    else -> "Couldn't review these words. Check your connection or edit the story."
}

/** Other people's stories show as a count and the latest month. Nobody's words are public. */
internal fun othersLine(others: List<Story>): String? {
    if (others.isEmpty()) return null
    val latest = others.maxOf { it.monthBucket }
    val month = runCatching {
        YearMonth.parse(latest).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US))
    }.getOrDefault(latest)
    val noun = if (others.size == 1) "other story" else "other stories"
    return "${others.size} $noun told this way, latest in $month."
}

@Composable
fun Tell(
    repo: ConvexRepository, corner: Corner, kind: String, saved: Saved?,
    typing: Boolean = false, onSaved: (Saved?) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val focus = LocalFocusManager.current
    var draft by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<Preview?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val judge = kind == "judge"
    if (judge) Text("Judge room. Saving here adds 0 to the public count.", style = MaterialTheme.typography.bodyMedium)
    if (saved != null) {
        Text(notice.orEmpty(), color = Gold)
        val n = saved.matchCount.toInt()
        val noun = if (saved.basis == "records") {
            if (n == 1) "crash" else "crashes"
        } else if (n == 1) "earlier neighbor" else "earlier neighbors"
        Text("${saved.movement.name.replace('_', ' ')} · $n matching $noun")
        Subscription({ repo.matches(corner.slug, saved, kind) }) { stories ->
            othersLine(stories.orEmpty().filter { it.accountId != saved.accountId })?.let { Text(it) }
        }
        SavedActions(busy, onAnother = { notice = null; onSaved(null) }, onTakeBack = {
            busy = true
            scope.launch {
                try {
                    withTimeout(12000) {
                        repo.takeBack(saved, withContext(Dispatchers.IO) { deviceHash(context) })
                    }
                    notice = null
                    onSaved(null)
                } catch (e: Exception) {
                    ensureActive()
                    notice = "Could not take it back. Try again."
                } finally {
                    busy = false
                }
            }
        })
        return
    }

    var recording by remember { mutableStateOf(false) }
    var voiceRoom by remember { mutableStateOf<Room?>(null) }
    Talk(repo, corner, kind, enabled = draft.isBlank() && !busy, onRecording = {
        recording = it
        if (it) notice = null
    }) { room, words ->
        voiceRoom = room
        draft = words
    }
    val editor = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    OutlinedTextField(value = draft, onValueChange = {
        if (it.length <= 4000) {
            voiceRoom = null
            draft = it
            notice = null
        }
    }, label = { Text("What happened?") }, modifier = Modifier.fillMaxWidth().focusRequester(editor),
        enabled = !busy && !recording, minLines = 2, maxLines = 6)
    if (typing) LaunchedEffect(Unit) {
        editor.requestFocus()
        keyboard?.show()
    }
    notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    Button(enabled = draft.isNotBlank() && !busy && !recording, onClick = {
        if (busy) return@Button
        focus.clearFocus()
        busy = true
        notice = null
        val text = draft
        val source = voiceRoom
        voiceRoom = null
        scope.launch {
            try {
                preview = withTimeout(12000) {
                    val room = source ?: repo.open(corner.slug, kind,
                        withContext(Dispatchers.IO) { deviceHash(context) })
                    repo.preview(room, text, if (source == null) "typed" else "voice")
                }
            } catch (e: Exception) {
                ensureActive()
                notice = message(refusal(e)?.code)
            } finally {
                busy = false
            }
        }
    }) { Text(if (busy) "Checking..." else "Review") }
    preview?.let { review ->
        ReviewSheet(corner.legs, review, repo::add, onEdit = { preview = null }) { result, published ->
            notice = when {
                result.held -> "Saved. Not counted yet."
                !published -> "Saved without sharing."
                judge -> "Saved in the judge room."
                else -> "Shared on this corner."
            }
            draft = ""
            preview = null
            onSaved(result)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReviewSheet(
    legs: List<Leg>, review: Preview,
    save: suspend (Preview, Boolean, String?) -> Saved,
    onEdit: () -> Unit, onSave: (Saved, Boolean) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var publish by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var choices by remember { mutableStateOf<List<String>>(emptyList()) }
    var leg by remember { mutableStateOf<String?>(null) }
    var uncertain by remember { mutableStateOf(false) }
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true,
        confirmValueChange = { !saving || it != SheetValue.Hidden })
    ModalBottomSheet(onDismissRequest = { if (!saving) onEdit() }, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Words to save", style = MaterialTheme.typography.titleLarge)
            Text(review.kept)
            if (choices.isNotEmpty()) {
                Text("Where did it come from?")
                for (option in legs.filter { it.legId in choices }) {
                    FilterChip(selected = leg == option.legId, enabled = !saving,
                        onClick = { leg = option.legId },
                        label = { Text("${option.name} from ${option.legId.substringAfterLast('-').uppercase()}") })
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(publish, { publish = it }, enabled = !saving)
                Text(if (review.room.kind == "judge") "Share in the judge room only"
                    else "Show it on the public corner")
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TextButton(onClick = onEdit, enabled = !saving) { Text("Edit") }
                Button(enabled = !saving && !uncertain && (choices.isEmpty() || leg != null), onClick = {
                    if (saving) return@Button
                    saving = true
                    error = null
                    scope.launch {
                        try {
                            val result = withTimeout(15000) { save(review, publish, leg) }
                            onSave(result, publish)
                        } catch (e: Exception) {
                            ensureActive()
                            val failure = refusal(e)
                            when {
                                failure?.code == "PICK_A_LEG" && failure.options.isNotEmpty() -> {
                                    choices = failure.options
                                    leg = null
                                }
                                failure != null -> error = message(failure.code)
                                else -> {
                                    uncertain = true
                                    error = "Save unconfirmed. Check the corner before saving again."
                                }
                            }
                        } finally {
                            saving = false
                        }
                    }
                }) { Text(if (saving) "Saving..." else "Save these words") }
            }
        }
    }
}

// The receipt is the only way to retry a removal: starting another story while a removal is
// pending would drop it, so both buttons wait for the removal to finish.
@Composable
internal fun SavedActions(busy: Boolean, onAnother: () -> Unit, onTakeBack: () -> Unit) {
    OutlinedButton(enabled = !busy, onClick = onAnother) { Text("Tell another story") }
    OutlinedButton(enabled = !busy, onClick = onTakeBack) { Text("Take it back") }
}
