package com.stephensookra.sorrywave

const val VOICE_NOTICE = "Your voice goes to AssemblyAI to become words."

private val cloudDeployment = Regex("""https://([a-z0-9-]+)\.convex\.cloud/?""")

fun wordsPageUrl(convexUrl: String): String? {
    val match = cloudDeployment.matchEntire(convexUrl) ?: return null
    return "https://${match.groupValues[1]}.convex.site/about#words"
}
