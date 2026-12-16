package com.stephensookra.sorrywave

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
@GraphicsMode(GraphicsMode.Mode.LEGACY)
class MapInteractionTest {
    @get:Rule val compose = createComposeRule()

    @Test fun tapReportsTheGroupedCount() {
        val corner = Corner("c", 0.0, "test", "Test", "Test", "dots", 40.0, emptyList(),
            snapshotSha256 = "test", windowStart = "2026-01-01", windowEnd = "2026-02-01",
            attribution = emptyList(), judgeDoor = false)
        val crashes = List(3) { Crash(it.toString(), "2026-01-01", 0.0, 0.0, null) }
        val road = Road("primary", "no", listOf(listOf(0.0, -40.0), listOf(0.0, 40.0)))
        compose.setContent {
            CornerMap(StreetMap("test", listOf(road)), Pile(corner, crashes, false), null)
        }
        compose.onNodeWithContentDescription("1 crash spot", substring = true)
            .performTouchInput { click(center) }
        compose.onNodeWithText("3 crashes here").assertIsDisplayed()
    }
}
