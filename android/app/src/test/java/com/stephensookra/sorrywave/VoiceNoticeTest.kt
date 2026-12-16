package com.stephensookra.sorrywave

import org.junit.Assert.*
import org.junit.Test

class VoiceNoticeTest {
    @Test fun mapsCloudDeploymentWithOrWithoutTrailingSlash() {
        val deployment = "https://moonlit-salmon-276.convex.cloud"
        val expected = "https://moonlit-salmon-276.convex.site/about#words"
        assertEquals(expected, wordsPageUrl(deployment))
        assertEquals(expected, wordsPageUrl("$deployment/"))
    }

    @Test fun rejectsOtherOriginsAndPaths() {
        assertNull(wordsPageUrl("http://127.0.0.1:3210"))
        assertNull(wordsPageUrl("https://example.com"))
        assertNull(wordsPageUrl("http://demo.convex.cloud"))
        assertNull(wordsPageUrl("https://Demo.convex.cloud"))
        assertNull(wordsPageUrl("https://demo.convex.cloud/about"))
        assertNull(wordsPageUrl("https://demo.convex.cloud.example.com"))
    }

    @Test fun matchesWebNotice() {
        assertEquals("Your voice goes to AssemblyAI to become words.", VOICE_NOTICE)
    }
}
