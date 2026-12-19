pluginManagement {
    repositories {
        // Kotlin's plugin markers come from the Gradle portal, which serves them itself. Gradle
        // asks again for a marker's missing jar even with a warm cache, and Maven Central can
        // answer CI's shared runners with HTTP 429, which fails the build as "plugin not found".
        // Only the markers: the portal sends most other files on to Maven Central.
        gradlePluginPortal {
            content { includeGroupByRegex("org\\.jetbrains\\.kotlin\\.plugin\\..*") }
        }
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "SorryWave"
include(":app")
