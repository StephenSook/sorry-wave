package com.stephensookra.sorrywave

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The Convex client sends an undelivered save again after a reconnect, so a late save still lands. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SavesTest {
    private val here = Place("here", "judge")
    private val there = Place("there", "judge")
    private fun story(id: String) = Saved(id, "here-e", Turn.RIGHT, 0.0, "FIRST_HERE", "neighbours", false)
    private fun Saves.ids(place: Place) = at(place).map { it.saved.accountId }

    /** Bounded, so a broken lock fails the test and cannot hang it. */
    private suspend fun until(what: String, met: () -> Boolean) {
        repeat(10_000) { if (met()) return else yield() }
        fail("never happened: $what")
    }

    @Test fun noSecondSaveStartsWhileALateOneIsOpenAndTheLateStoryStillShows() = runBlocking {
        val saves = Saves(this, wait = 0)
        val answer = CompletableDeferred<Saved>()
        var sends = 0
        val sheet = launch { saves.save(here, false) { sends++; answer.await() } }
        until("late") { saves.phase == Saves.Phase.LATE }
        assertEquals(Saves.STILL_WAITING, saves.note(here))
        assertEquals(Saves.STILL_WAITING, saves.note(there))
        sheet.cancelAndJoin()
        assertEquals(SaveOutcome.Quiet, saves.save(here, false) { sends++; story("twice") })
        assertEquals(1, sends)
        answer.complete(story("a"))
        until("answered") { saves.phase == Saves.Phase.IDLE }
        assertEquals(listOf("a"), saves.ids(here))
        assertEquals(Saves.SAVED_LATE, saves.note(here))
        assertNull(saves.note(there))
    }

    @Test fun aSheetThatClosedEarlyStillGetsItsStoryOnTheCorner() = runBlocking {
        val saves = Saves(this)
        val answer = CompletableDeferred<Saved>()
        val sheet: Job = launch { saves.save(here, true) { answer.await() } }
        until("waiting") { saves.phase == Saves.Phase.WAITING }
        yield()
        sheet.cancelAndJoin()
        answer.complete(story("a"))
        until("answered") { saves.phase == Saves.Phase.IDLE }
        assertEquals(listOf(SavedStory(story("a"), true)), saves.at(here))
    }

    @Test fun anErrorStaysAtItsCornerUntilSomeoneHasShownIt() = runBlocking {
        val saves = Saves(this)
        val refused = IllegalStateException("no")
        assertEquals(SaveOutcome.Failed(refused), saves.save(here, false) { throw refused })
        assertEquals(Saves.FAILED, saves.note(here))
        saves.clearNews(here)
        assertNull(saves.note(here))

        // The sheet closed before the answer came.
        val answer = CompletableDeferred<Saved>()
        val sheet = launch { saves.save(here, false) { answer.await() } }
        until("waiting") { saves.phase == Saves.Phase.WAITING }
        yield()
        sheet.cancelAndJoin()
        answer.completeExceptionally(refused)
        until("answered") { saves.phase == Saves.Phase.IDLE }
        assertEquals(Saves.FAILED, saves.note(here))
        assertNull(saves.note(there))
        // A save at another corner does not hide it.
        assertEquals(SaveOutcome.Landed(story("b")), saves.save(there, false) { story("b") })
        assertEquals(Saves.FAILED, saves.note(here))
    }

    @Test fun anOpenSaveElsewhereDoesNotHideAFailure() = runBlocking {
        val saves = Saves(this, wait = 0)
        saves.save(here, false) { throw IllegalStateException("no") }
        val answer = CompletableDeferred<Saved>()
        val sheet = launch { saves.save(there, false) { answer.await() } }
        until("late") { saves.phase == Saves.Phase.LATE }
        assertEquals("${Saves.STILL_WAITING}\n${Saves.FAILED}", saves.note(here))
        assertEquals(Saves.STILL_WAITING, saves.note(there))
        answer.complete(story("a"))
        sheet.join()
    }

    @Test fun aLateErrorSaysSoAndSaveWorksAgain() = runBlocking {
        val saves = Saves(this, wait = 0)
        val answer = CompletableDeferred<Saved>()
        val sheet = async { saves.save(here, false) { answer.await() } }
        until("late") { saves.phase == Saves.Phase.LATE }
        answer.completeExceptionally(IllegalStateException("no"))
        // The sheet gets the error itself: a refusal needs a new reading, also when it is late.
        assertEquals("no", (sheet.await() as SaveOutcome.Failed).error.message)
        assertEquals(Saves.FAILED, saves.note(here))
        assertEquals(SaveOutcome.Landed(story("b")), saves.save(here, false) { story("b") })
        assertEquals(listOf("b"), saves.ids(here))
        // With no wait at all, this save was late too. Its line replaces the old failure.
        assertEquals(Saves.SAVED_LATE, saves.note(here))
    }

    @Test fun everyStoryKeepsItsOwnTakeItBack() = runBlocking {
        val saves = Saves(this)
        for (id in listOf("a", "b")) saves.save(here, false) { story(id) }
        saves.save(there, false) { story("c") }
        assertEquals(listOf("b", "a"), saves.ids(here))
        saves.takeBack(story("b"), here) {}
        assertEquals(listOf("a"), saves.ids(here))
        assertEquals(listOf("c"), saves.ids(there))
    }

    @Test fun aStoryTakenBackLeavesTheCornerAlsoWhenTheCardIsGone() = runBlocking {
        val saves = Saves(this)
        saves.save(here, false) { story("a") }
        val failure = runCatching { saves.takeBack(story("a"), here) { throw IllegalStateException("no") } }
        assertEquals("no", failure.exceptionOrNull()?.message)
        assertEquals(listOf("a"), saves.ids(here))

        val answer = CompletableDeferred<Unit>()
        val asked = CompletableDeferred<Unit>()
        val card = launch { saves.takeBack(story("a"), here) { asked.complete(Unit); answer.await() } }
        until("asked") { asked.isCompleted }
        card.cancelAndJoin()
        assertEquals(listOf("a"), saves.ids(here))
        answer.complete(Unit)
        until("gone") { saves.at(here).isEmpty() }
    }
}
