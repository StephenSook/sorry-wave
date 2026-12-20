package com.stephensookra.sorrywave

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.LEGACY)
class ReviewSheetTest {
    @get:Rule val compose = createComposeRule()

    private val east = "A car was turning right from the east on Chastain Rd."
    private val west = "A car was turning right from the west on Chastain Rd."
    private val reading = Reading("read", Turn.RIGHT, listOf(Choice("here-e", east), Choice("here-w", west)))
    private val review = Preview(Room("r", "judge", "here", "device"), "At 8:42 I turned", "I turned", "typed")

    @Test fun judgeReviewShowsOnlyKeptWordsAndSendsTheTappedReading() {
        val saves = mutableListOf<Triple<Boolean, String, Turn>>()
        compose.setContent {
            ReviewSheet(review, reading, Saves(), { _, share, leg, turn ->
                saves.add(Triple(share, leg, turn))
                Saved("a", leg, turn, 0.0, "FIRST_HERE", "neighbours", false)
            }, reread = { reading }, onEdit = {}) {}
        }
        compose.onNodeWithText("I turned").assertIsDisplayed()
        compose.onNodeWithText("8:42", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Share in the judge room only").assertIsDisplayed()
        compose.onNode(isToggleable()).assertIsOff().performClick()
        compose.onNodeWithText(west).performClick()
        compose.runOnIdle { assertTrue(saves.isEmpty()) }
        compose.onNodeWithText("Save these words").performClick()
        compose.runOnIdle { assertEquals(listOf(Triple(true, "here-w", Turn.RIGHT)), saves) }
    }

    /** The sheet shows what the server read and saves nothing until the person taps one reading. */
    @Test fun saveStaysOffUntilAReadingIsTapped() {
        compose.setContent {
            ReviewSheet(review, reading, Saves(), { _, _, _, _ -> error("no save before a tap") },
                reread = { reading }, onEdit = {}) {}
        }
        compose.onNodeWithText(east).assertIsDisplayed()
        compose.onNodeWithText(west).assertIsDisplayed()
        compose.onNodeWithText("Save these words").assertIsNotEnabled()
        compose.onNodeWithText(east).performClick()
        compose.onNodeWithText("Save these words").assertIsEnabled()
    }

    /** No answer in time: the sheet says so, Edit works, Save stays off, and the late story still lands. */
    @Test fun aLateSaveKeepsSaveOffUntilItIsAnswered() {
        val answer = CompletableDeferred<Saved>()
        val saves = Saves(wait = 0)
        var sends = 0
        val landed = mutableListOf<String>()
        compose.setContent {
            ReviewSheet(review, reading, saves, { _, _, _, _ -> sends++; answer.await() },
                reread = { reading }, onEdit = {}) { landed += it.accountId }
        }
        compose.onNodeWithText(east).performClick()
        compose.onNodeWithText("Save these words").performClick()
        compose.onNodeWithText(Saves.STILL_WAITING).assertIsDisplayed()
        compose.onNodeWithText("Edit").assertIsEnabled()
        compose.onNodeWithText("Save these words").assertIsNotEnabled().performClick()
        compose.runOnIdle {
            assertEquals(1, sends)
            answer.complete(Saved("a", "here-e", Turn.RIGHT, 0.0, "FIRST_HERE", "neighbours", false))
        }
        compose.runOnIdle { assertEquals(listOf("a"), landed) }
    }

    /** The server's reading wins, also when its refusal comes late: the old tap is never sent again. */
    @Test fun aLateRefusalAsksForANewTap() {
        val answer = CompletableDeferred<Saved>()
        val saves = Saves(wait = 0)
        compose.setContent {
            ReviewSheet(review, reading, saves, { _, _, _, _ -> answer.await() },
                reread = { reading }, onEdit = {}) { error("nothing was saved") }
        }
        compose.onNodeWithText(east).performClick()
        compose.onNodeWithText("Save these words").performClick()
        compose.runOnIdle {
            answer.completeExceptionally(dev.convex.android.ConvexError("no", data = """{"code":"READING_CHANGED"}"""))
        }
        compose.onNodeWithText("Tap what happened again.").assertIsDisplayed()
        compose.onNodeWithText(Saves.FAILED).assertDoesNotExist()
        compose.onNodeWithText("Save these words").assertIsNotEnabled()
        compose.onNodeWithText(west).performClick()
        compose.onNodeWithText("Save these words").assertIsEnabled()
    }
}
