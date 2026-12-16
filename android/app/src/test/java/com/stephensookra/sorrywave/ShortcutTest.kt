package com.stephensookra.sorrywave

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.xmlpull.v1.XmlPullParser

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ShortcutTest {
    private val context = RuntimeEnvironment.getApplication()
    private val main = ComponentName(context, MainActivity::class.java)

    private fun route(action: String) = context.shortcutRoute(Intent().putExtra("action", action))

    @Test fun tellAndCornerUseTheLastKnownCorner() {
        context.saveLastCorner("chi-halsted-roosevelt")
        val tell = checkNotNull(route("tell"))
        assertEquals("chi-halsted-roosevelt", tell.slug)
        assertTrue(tell.typing)
        context.saveLastCorner("nyc-atlantic-flatbush")
        val corner = checkNotNull(route("corner"))
        assertEquals("nyc-atlantic-flatbush", corner.slug)
        assertFalse(corner.typing)
    }

    @Test fun missingAndUnknownCornersFallBackToChastain() {
        assertEquals("ga-chastain-frey", route("tell")?.slug)
        context.saveLastCorner("retired-corner")
        assertEquals("ga-chastain-frey", route("corner")?.slug)
    }

    @Test fun ordinaryLaunchAndUnknownActionsHaveNoRoute() {
        assertNull(context.shortcutRoute(Intent(Intent.ACTION_MAIN)))
        assertNull(route("talk"))
    }

    @Test fun activityHandlesColdAndRepeatedWarmLaunchesAndIgnoresUnknownActions() {
        fun launch(action: String) = Intent().setComponent(main).putExtra("action", action)
        // Deliver intents before attaching the Compose view, without connecting to Convex.
        val controller = Robolectric.buildActivity(MainActivity::class.java, launch("corner")).create()
        val activity = controller.get()
        try {
            assertFalse(checkNotNull(activity.shortcut).typing)
            context.saveLastCorner("ga-frey-skipspann")
            controller.newIntent(launch("tell"))
            val tell = checkNotNull(activity.shortcut)
            assertEquals("ga-frey-skipspann", tell.slug)
            assertTrue(tell.typing)
            controller.newIntent(launch("talk"))
            assertSame(tell, activity.shortcut)
            controller.newIntent(launch("tell"))
            assertNotSame(tell, activity.shortcut)
        } finally {
            controller.destroy()
        }
    }

    @Test fun launcherDeclaresBothExplicitShortcuts() {
        val manager = context.packageManager
        val activity = manager.getActivityInfo(main, PackageManager.GET_META_DATA)
        val xml = checkNotNull(activity.loadXmlMetaData(manager, "android.app.shortcuts"))
        val actions = mutableListOf<String?>()
        xml.use {
            while (xml.next() != XmlPullParser.END_DOCUMENT) {
                if (xml.eventType == XmlPullParser.START_TAG && xml.name == "intent") {
                    val intent = Intent.parseIntent(context.resources, xml, xml)
                    assertEquals(main, intent.component)
                    actions.add(intent.getStringExtra("action"))
                }
            }
        }
        assertEquals(listOf("tell", "corner"), actions)
    }
}
