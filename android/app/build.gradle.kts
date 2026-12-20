plugins {
    id("com.android.application") version "9.5.1"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
    id("org.jetbrains.kotlin.plugin.serialization") version "2.2.10"
}

val deployment = providers.gradleProperty("convexUrl")
    .orElse("https://moonlit-salmon-276.convex.cloud").get()
require(deployment.matches(Regex("https://[a-zA-Z0-9.-]+"))) { "Expected an HTTPS Convex origin" }

android {
    namespace = "com.stephensookra.sorrywave"
    compileSdk = 36
    buildToolsVersion = "36.1.0"

    defaultConfig {
        applicationId = "com.stephensookra.sorrywave"
        minSdk = 26
        targetSdk = 36
        versionCode = 3
        versionName = "1.0"
        buildConfigField("String", "CONVEX_URL", "\"$deployment\"")
        manifestPlaceholders["sentryEnvironment"] = "release"
    }
    // Release signing reads the upload keystore from the environment at build time. The key
    // file lives outside the repository. Without these variables the release APK is unsigned.
    val keystorePath = System.getenv("SORRYWAVE_KEYSTORE")
    signingConfigs {
        if (keystorePath != null) create("release") {
            storeFile = file(keystorePath)
            storePassword = System.getenv("SORRYWAVE_KEYSTORE_PASS")
            keyAlias = "sorrywave-upload"
            keyPassword = System.getenv("SORRYWAVE_KEYSTORE_PASS")
        }
    }
    buildTypes {
        debug { manifestPlaceholders["sentryEnvironment"] = "debug" }
        release { if (keystorePath != null) signingConfig = signingConfigs.getByName("release") }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions.unitTests {
        isIncludeAndroidResources = true
        all {
            it.systemProperty("maven.repo.local", gradle.gradleUserHomeDir.resolve("robolectric"))
            // Google's mirror of Maven Central: Robolectric fetches its Android jar (156 MB) during
            // the tests, outside Gradle's cache, and Maven Central answers some CI runners with 429.
            it.systemProperty(
                "robolectric.dependency.repo.url",
                "https://maven-central.storage-download.googleapis.com/maven2",
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("dev.convex:android-convexmobile:0.9.0@aar") { isTransitive = true }
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("io.sentry:sentry-android:8.69.0")
    testImplementation("org.robolectric:robolectric:4.18")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    testImplementation("junit:junit:4.13.2")
}

// ContractTest reads this file from the repo, so a change to it must run the tests again.
tasks.withType<Test>().configureEach {
    inputs.dir(rootProject.layout.projectDirectory.dir("../data/native-contract"))
}

abstract class CopyRoads : DefaultTask() {
    @get:InputDirectory abstract val roads: DirectoryProperty
    @get:OutputDirectory abstract val output: DirectoryProperty
    @get:Inject abstract val files: FileSystemOperations

    @TaskAction fun copyRoads() {
        val sources = roads.asFileTree.matching { include("*.json") }
        check(sources.files.size == 4) { "Expected four corner maps" }
        files.sync {
            from(sources)
            into(output.dir("corners"))
        }
    }
}

androidComponents.onVariants { variant ->
    val copy = tasks.register<CopyRoads>("copy${variant.name.replaceFirstChar { it.uppercase() }}Roads") {
        roads.set(rootProject.layout.projectDirectory.dir("../data/corners"))
    }
    variant.sources.assets?.addGeneratedSourceDirectory(copy, CopyRoads::output)
}
