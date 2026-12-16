package com.stephensookra.sorrywave

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ConfigurationTest {
    @Test fun debugBuildUsesAnHttpsOrigin() {
        assertEquals("com.stephensookra.sorrywave", BuildConfig.APPLICATION_ID)
        assertTrue(BuildConfig.CONVEX_URL.startsWith("https://"))
    }
}
