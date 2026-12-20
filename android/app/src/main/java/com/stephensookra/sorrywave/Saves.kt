package com.stephensookra.sorrywave

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

data class Place(val slug: String, val kind: String)

data class SavedStory(val saved: Saved, val published: Boolean)

/** What the sheet that tapped Save has to do. Quiet: nothing was sent, another save is open. */
internal sealed interface SaveOutcome {
    data class Landed(val saved: Saved) : SaveOutcome
    data class Failed(val error: Exception) : SaveOutcome
    data object Quiet : SaveOutcome
}

/**
 * The one save that can be open, and the stories saved at each corner since the app opened.
 *
 * The Convex client keeps a save it could not deliver and sends it again after a reconnect, so a
 * save can land long after the sheet stopped waiting, or closed. The server would store a second
 * tap as a second story. So this belongs to the app, not to the sheet: no new save starts until
 * the open one is answered, and a late story still shows, with Take it back.
 *
 * Everything here runs on the main thread, as `scope` does.
 */
class Saves(private val scope: CoroutineScope = MainScope(), private val wait: Long = 15_000) {
    enum class Phase { IDLE, WAITING, LATE }

    var phase by mutableStateOf(Phase.IDLE)
        private set
    private val stories = mutableStateMapOf<Place, List<SavedStory>>()
    private val news = mutableStateMapOf<Place, String>()

    /** Newest first. Each one keeps its own Take it back. */
    fun at(place: Place): List<SavedStory> = stories[place].orEmpty()

    /**
     * What to say at a corner about a save that outlived its wait. An open save turns Save off
     * everywhere, so every corner says why. How it ended is news for its own corner only.
     */
    fun note(place: Place): String? =
        listOfNotNull(STILL_WAITING.takeIf { phase == Phase.LATE }, news[place])
            .joinToString("\n").ifEmpty { null }

    /**
     * Sends a story unless another save is still open. It goes on when the caller is cancelled.
     * An error stays as a line at its corner until the sheet has shown it and calls `clearNews`,
     * so a sheet that closes at any moment in between loses nothing.
     */
    internal suspend fun save(place: Place, published: Boolean, send: suspend () -> Saved): SaveOutcome {
        if (phase != Phase.IDLE) return SaveOutcome.Quiet
        phase = Phase.WAITING
        news.remove(place)
        val giveUp = scope.launch {
            delay(wait)
            phase = Phase.LATE
        }
        val sending = scope.async<SaveOutcome> {
            try {
                val saved = send()
                stories[place] = listOf(SavedStory(saved, published)) + at(place)
                if (phase == Phase.LATE) news[place] = SAVED_LATE
                SaveOutcome.Landed(saved)
            } catch (e: Exception) {
                news[place] = FAILED
                SaveOutcome.Failed(e)
            } finally {
                giveUp.cancel()
                phase = Phase.IDLE
            }
        }
        return sending.await()
    }

    /**
     * Takes one story back. The removal and the update of the list go on when the caller stops
     * waiting or is cancelled, so a story that is gone on the server never stays on the corner.
     */
    internal suspend fun takeBack(saved: Saved, place: Place, remove: suspend () -> Unit) {
        val removing = scope.async {
            try {
                remove()
                stories[place] = at(place).filter { it.saved.accountId != saved.accountId }
                if (news[place] == SAVED_LATE) news.remove(place)
                null
            } catch (e: Exception) {
                e
            }
        }
        removing.await()?.let { throw it }
    }

    /** How a save ended is old news once the person goes on. An open save keeps its line. */
    fun clearNews(place: Place) {
        news.remove(place)
    }

    companion object {
        const val STILL_WAITING =
            "Still waiting for the server. Keep the app open, and it sends your story when you're back online."
        const val FAILED = "Save failed. Try again."
        const val SAVED_LATE = "Your last story saved."
    }
}
