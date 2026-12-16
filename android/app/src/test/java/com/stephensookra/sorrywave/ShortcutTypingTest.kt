package com.stephensookra.sorrywave

import android.Manifest.permission.RECORD_AUDIO
import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.LEGACY)
class ShortcutTypingTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun openTell() {
        val activity = compose.activity
        val route = checkNotNull(activity.shortcutRoute(Intent().putExtra("action", "tell")))
        val corner = Corner("c", 0.0, route.slug, "Chastain Rd x Frey Rd", "Kennesaw", "dots",
            40.0, emptyList(), snapshotSha256 = "test", windowStart = "2023-12-18",
            windowEnd = "2026-11-17", attribution = emptyList(), judgeDoor = false)
        val repo = ConvexRepository { throw AssertionError("Unexpected room or voice call") }
        compose.setContent {
            Column { Tell(repo, corner, "judge", null, route.typing) {} }
        }
        compose.onNode(hasSetTextAction()).assertIsEnabled().assertIsFocused()
        compose.onNodeWithText("Talk").assertIsEnabled()
        assertNull(shadowOf(activity).lastRequestedPermission)
    }

    @Test fun permissionIsRequestedOnlyAfterTappingTalk() {
        shadowOf(compose.activity.application).denyPermissions(RECORD_AUDIO)
        openTell()
        compose.onNodeWithText("Talk").performClick()
        compose.runOnIdle {
            assertArrayEquals(arrayOf(RECORD_AUDIO), shadowOf(compose.activity).lastRequestedPermission.requestedPermissions)
        }
    }

    @Test fun existingPermissionStillOpensTypingWithoutStartingVoice() {
        shadowOf(compose.activity.application).grantPermissions(RECORD_AUDIO)
        openTell()
        compose.onNode(hasSetTextAction()).performTextInput("I turned")
        compose.onNodeWithText("Review").assertIsEnabled()
    }
}
