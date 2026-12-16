package com.stephensookra.sorrywave

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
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

    @Test fun judgeReviewShowsOnlyKeptWordsAndWaitsForConsent() {
        val review = Preview(Room("r", "judge", "here", "device"), "At 8:42 I turned", "I turned", "typed")
        val saves = mutableListOf<Boolean>()
        compose.setContent {
            ReviewSheet(emptyList(), review, { _, share, _ ->
                saves.add(share)
                Saved("a", "here-e", Turn.RIGHT, 0.0, "FIRST_HERE", "neighbours", false)
            }, {}) { _, _ -> }
        }
        compose.onNodeWithText("I turned").assertIsDisplayed()
        compose.onNodeWithText("8:42", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Share in the judge room only").assertIsDisplayed()
        compose.onNode(isToggleable()).assertIsOff().performClick()
        compose.runOnIdle { assertTrue(saves.isEmpty()) }
        compose.onNodeWithText("Save these words").performClick()
        compose.runOnIdle { assertEquals(listOf(true), saves) }
    }
}
