package com.stephensookra.sorrywave

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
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
import androidx.compose.ui.semantics.Role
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
    "PICK_A_LEG", "READING_CHANGED" -> "Tap what happened again."
    else -> "Couldn't review these words. Check your connection or edit the story."
}

/** The most rows the `matches` query returns (MATCHES_LIMIT in convex/accounts.ts). */
internal const val MATCHES_LIMIT = 50

/**
 * Other people's stories show as a count and the latest month. Nobody's words are public.
 * `capped` means the server stopped at MATCHES_LIMIT, so there may be more: the count says "At least".
 */
internal fun othersLine(others: List<Story>, capped: Boolean = false): String? {
    if (others.isEmpty()) return null
    val latest = others.maxOf { it.monthBucket }
    val month = runCatching {
        YearMonth.parse(latest).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US))
    }.getOrDefault(latest)
    val noun = if (others.size == 1) "other story" else "other stories"
    val count = if (capped) "At least ${others.size}" else "${others.size}"
    return "$count $noun told this way, latest in $month."
}

/** The line for what `matches` returned: the reader's own story left out, capped by the full list. */
internal fun othersLineFor(stories: List<Story>?, ownAccountId: String): String? {
    val all = stories.orEmpty()
    return othersLine(all.filter { it.accountId != ownAccountId }, capped = all.size >= MATCHES_LIMIT)
}

/** One saved story with its Take it back. `onAnother` is null while the editor is open. */
@Composable
private fun StoryCard(
    repo: ConvexRepository, corner: Corner, kind: String, story: SavedStory, onAnother: (() -> Unit)?,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val saved = story.saved
    Text(when {
        failed -> "Could not take it back. Try again."
        saved.held -> "Saved. Not counted yet."
        !story.published -> "Saved without sharing."
        kind == "judge" -> "Saved in the judge room."
        // The clerk publishes a shared story later, so it is sent, not yet shared.
        else -> "Sent to be shared."
    }, color = Gold)
    val n = saved.matchCount.toInt()
    val noun = if (saved.basis == "records") {
        if (n == 1) "crash" else "crashes"
    } else if (n == 1) "earlier near-miss report" else "earlier near-miss reports"
    Text("${saved.movement.name.replace('_', ' ')} · $n matching $noun")
    Subscription({ repo.matches(corner.slug, saved, kind) }) { stories ->
        othersLineFor(stories, saved.accountId)?.let { Text(it) }
    }
    SavedActions(busy, onAnother, onTakeBack = {
        busy = true
        failed = false
        scope.launch {
            try {
                withTimeout(12000) {
                    repo.saves.takeBack(saved, Place(corner.slug, kind)) {
                        repo.takeBack(saved, withContext(Dispatchers.IO) { deviceHash(context) })
                    }
                }
            } catch (e: Exception) {
                ensureActive()
                failed = true
            } finally {
                busy = false
            }
        }
    })
}

@Composable
fun Tell(repo: ConvexRepository, corner: Corner, kind: String, typing: Boolean = false) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val focus = LocalFocusManager.current
    var draft by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<Preview?>(null) }
    var reading by remember { mutableStateOf<Reading?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    // The story this screen saved. The editor waits for "Tell another story" after it. A story
    // that lands late never hides the editor: the person may be typing or speaking new words.
    var justSaved by remember { mutableStateOf<String?>(null) }
    val place = Place(corner.slug, kind)
    val stories = repo.saves.at(place)
    val done = stories.any { it.saved.accountId == justSaved }
    val judge = kind == "judge"
    if (judge) Text("Judge room. Saving here adds 0 to the public count.", style = MaterialTheme.typography.bodyMedium)
    repo.saves.note(place)?.let { Text(it, color = Gold) }
    for (story in stories) key(story.saved.accountId) {
        StoryCard(repo, corner, kind, story,
            onAnother = if (story.saved.accountId == justSaved) ({ justSaved = null }) else null)
    }
    if (done) return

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
        repo.saves.clearNews(place)
        val text = draft
        val source = voiceRoom
        voiceRoom = null
        scope.launch {
            try {
                val (shown, read) = withTimeout(12000) {
                    val room = source ?: repo.open(corner.slug, kind,
                        withContext(Dispatchers.IO) { deviceHash(context) })
                    repo.preview(room, text, if (source == null) "typed" else "voice") to
                        repo.reading(corner.slug, text)
                }
                if (read.usable) {
                    reading = read
                    preview = shown
                } else {
                    notice = message(read.code ?: "NO_MOVEMENT")
                }
            } catch (e: Exception) {
                ensureActive()
                notice = message(refusal(e)?.code)
            } finally {
                busy = false
            }
        }
    }) { Text(if (busy) "Checking..." else "Review") }
    val review = preview
    val read = reading
    if (review != null && read != null) {
        ReviewSheet(review, read, repo.saves, repo::add, reread = { repo.reading(corner.slug, review.original) },
            onEdit = { preview = null }) { saved ->
            notice = null
            draft = ""
            preview = null
            justSaved = saved.accountId
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReviewSheet(
    review: Preview, firstReading: Reading, saves: Saves,
    save: suspend (Preview, Boolean, String, Turn) -> Saved,
    reread: suspend () -> Reading,
    onEdit: () -> Unit, onSave: (Saved) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var publish by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    var uncertain by remember { mutableStateOf(false) }
    val place = Place(review.room.slug, review.room.kind)
    // A save that outlived its wait frees the sheet. Save itself stays off until it is answered.
    val saving = sent && saves.phase != Saves.Phase.LATE
    var error by remember { mutableStateOf<String?>(null) }
    // What the server read, and the reading the person tapped. Save waits for a tap.
    var reading by remember { mutableStateOf<Reading?>(firstReading) }
    var chosen by remember { mutableStateOf<Choice?>(null) }
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true,
        confirmValueChange = { !saving || it != SheetValue.Hidden })
    ModalBottomSheet(onDismissRequest = { if (!saving) onEdit() }, sheetState = sheet) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Words to save", style = MaterialTheme.typography.titleLarge)
            Text(review.kept)
            Text("Tap what happened", style = MaterialTheme.typography.titleMedium)
            // The text line's own sentences, one per approach the words allow.
            Column(Modifier.selectableGroup()) {
                for (choice in reading?.choices.orEmpty()) {
                    Row(Modifier.fillMaxWidth().selectable(selected = chosen == choice, enabled = !saving,
                        role = Role.RadioButton, onClick = { chosen = choice }).padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = chosen == choice, onClick = null, enabled = !saving)
                        Text(choice.line, Modifier.padding(start = 12.dp))
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(publish, { publish = it }, enabled = !saving)
                Text(if (review.room.kind == "judge") "Share in the judge room only"
                    else "Show it on the public corner")
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            saves.note(place)?.let { Text(it, color = Gold) }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TextButton(onClick = onEdit, enabled = !saving) { Text("Edit") }
                Button(enabled = !sent && !uncertain && saves.phase == Saves.Phase.IDLE &&
                    chosen != null && reading?.movement != null, onClick = {
                    // Read the tap and the reading when Save is pressed, not when it was drawn.
                    val shown = reading
                    val pick = chosen?.takeIf { shown?.choices.orEmpty().contains(it) }
                    val movement = shown?.movement
                    if (sent || pick == null || movement == null) return@Button
                    sent = true
                    error = null
                    val share = publish
                    scope.launch {
                        try {
                            val outcome = saves.save(place, share) {
                                save(review, share, pick.fromLeg, movement)
                            }
                            if (outcome is SaveOutcome.Landed) onSave(outcome.saved)
                            if (outcome !is SaveOutcome.Failed) return@launch
                            val failure = refusal(outcome.error)
                            when (failure?.code) {
                                // The server read the words again and its reading wins:
                                // show it and wait for a new tap.
                                "READING_CHANGED", "PICK_A_LEG" -> {
                                    chosen = null
                                    val again = runCatching { withTimeout(12000) { reread() } }.getOrNull()
                                    ensureActive()
                                    reading = again?.takeIf { it.usable }
                                    error = message(if (reading != null) failure.code else "NO_MOVEMENT")
                                }
                                null -> {
                                    uncertain = true
                                    error = "Save unconfirmed. Check the corner before saving again."
                                }
                                else -> error = message(failure.code)
                            }
                            saves.clearNews(place) // This sheet says it now.
                        } finally {
                            sent = false
                        }
                    }
                }) { Text(if (saving) "Saving..." else "Save these words") }
            }
        }
    }
}

// Both buttons wait while a removal is open. Without `onAnother` the editor is already there.
@Composable
internal fun SavedActions(busy: Boolean, onAnother: (() -> Unit)?, onTakeBack: () -> Unit) {
    if (onAnother != null) OutlinedButton(enabled = !busy, onClick = onAnother) { Text("Tell another story") }
    OutlinedButton(enabled = !busy, onClick = onTakeBack) { Text("Take it back") }
}
