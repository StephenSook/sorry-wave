package com.stephensookra.sorrywave

import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SentryConfigTest {
    private val meta get() = ApplicationProvider.getApplicationContext<android.app.Application>().let {
        it.packageManager.getApplicationInfo(it.packageName, PackageManager.GET_META_DATA).metaData
    }

    @Test fun sendsErrorsToTheAndroidProjectAndNothingElse() {
        assertTrue(meta.getString("io.sentry.dsn")!!.endsWith("/4512620619628544"))
        assertFalse(meta.getBoolean("io.sentry.send-default-pii", true))
        assertFalse(meta.getBoolean("io.sentry.attach-screenshot", true))
        assertFalse(meta.getBoolean("io.sentry.attach-view-hierarchy", true))
        assertEquals(0.0, meta.getFloat("io.sentry.traces.sample-rate", 1f).toDouble(), 0.0)
        // Story text and speech stay out of Sentry: no replay or log capture.
        assertFalse(meta.containsKey("io.sentry.session-replay.session-sample-rate"))
        assertFalse(meta.containsKey("io.sentry.logs.enabled"))
        assertFalse(meta.getBoolean("io.sentry.auto-session-tracking.enable", true))
        assertEquals(if (BuildConfig.DEBUG) "debug" else "release", meta.getString("io.sentry.environment"))
    }
}
