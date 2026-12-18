package com.stephensookra.sorrywave

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.LEGACY)
class SavedActionsTest {
    @get:Rule val compose = createComposeRule()

    @Test fun bothButtonsWaitWhileARemovalIsPending() {
        val busy = androidx.compose.runtime.mutableStateOf(true)
        val taps = mutableListOf<String>()
        compose.setContent {
            androidx.compose.foundation.layout.Column {
                SavedActions(busy.value, { taps += "another" }, { taps += "back" })
            }
        }
        compose.onNodeWithText("Tell another story").assertIsNotEnabled().performClick()
        compose.onNodeWithText("Take it back").assertIsNotEnabled()
        assertEquals(emptyList<String>(), taps)
        busy.value = false
        compose.waitForIdle()
        compose.onNodeWithText("Tell another story").assertIsEnabled().performClick()
        compose.onNodeWithText("Take it back").assertIsEnabled().performClick()
        assertEquals(listOf("another", "back"), taps)
    }
}
