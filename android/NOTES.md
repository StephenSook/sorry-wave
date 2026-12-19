# Verification notes

## Checked here

- The debug build uses the Android Studio Java runtime, SDK 36 and Build Tools 36.1.0. The APK contains all four road files, byte for byte.
- JVM tests cover the Convex shapes, room checks, crash grouping, turn placement, PCM framing, sample conversion and final transcripts. Two Compose tests use Robolectric on API 33 with legacy graphics. They exercise review consent and tapping a crash mark without a device.
- Read-only HTTP queries to the public deployment returned all four corners. The record totals matched the visible rows at the time of the check.
- A separate HTTP check used an anonymous local Convex backend with test data. It verified that the preview removed a time, stopping cleared the room words, the saved judge story matched the preview and the public count stayed unchanged. No production stories were added.

- On 2026-12-17 the debug APK ran on a Revyl cloud emulator (Pixel 7, Android 14). The corner list, Chastain Rd x Frey Rd (226 crashes, map and counts drawn) and Halsted St x Roosevelt Rd (384 crashes) rendered from the production Convex deployment. Run: https://app.revyl.ai/sessions/report?sessionId=d5537832-ed38-4965-bfd1-cf8a2df44819 . Screenshots: research/build/native-2026-12-17/android-01 to android-08 (outside the repository).
- In the same kind of session a typed story in the judge room, with sharing off, went through Review (server scrub), the approach choice and Save. The new Take it back button then removed it and the screen returned to the empty form with no error. Run: https://app.revyl.ai/sessions/report?sessionId=b7a909f2-5135-4df3-bb23-4bc729a7366c . A first run on the build before that button saved one judge-room story that the app could not remove (https://app.revyl.ai/sessions/report?sessionId=d5537832-ed38-4965-bfd1-cf8a2df44819); it stays in the judge room until the room expires.
- After the review fixes (session tracking off, buttons disabled while removal is pending) the debug build was run again: judge room, sharing off, save, then Take it back reset the form. Run: https://app.revyl.ai/sessions/report?sessionId=27c97367-bf80-452c-b200-95d8ff238d56 . Screenshots android-16 to android-19.
- The signed release APK (upload key) cold-launched on a Revyl emulator and drew the Chastain corner in the public room. Run: https://app.revyl.ai/sessions/report?sessionId=82791f68-9edc-4ce0-84e8-ed7dbb04f6bf .
- Sentry: one test error from the debug build reached project sorry-wave-android (issue SORRY-WAVE-ANDROID-1, event d17c95a48d454056887ae733708019dc), then was resolved. Session: https://app.revyl.ai/sessions/report?sessionId=fc3e82ca-4973-40f7-ae41-2cec1c106a4f . The test call was removed before commit.
- 2026-12-18, versionCode 2 (confirm step): `:app:assembleDebug :app:testDebugUnitTest :app:lintDebug` passed locally on OpenJDK 24.0.2 (CI uses JDK 21), 33 tests and 0 failures. The new Compose test "Save stays off until a reading is tapped" failed on the versionCode 1 sheet first with "Failed to assert the following: (is not enabled)", and fails again when Save's tap check is removed. No device or emulator ran this build, and no Android test called a backend.
- 2026-12-19: versionCode 1 and 2 could not open a corner on production, because `corners.pile` had stopped sending `records[].collisionType` (seen on a physical Pixel 10). The server sends the key again, as null. `ContractTest` decodes the server's own replies with this build's models and with the released ones (`ShippedModels.kt`): red before the fix with the phone's MissingFieldException, green after, 36 tests and 0 failures.

## NOT VERIFIED

- Physical microphone permission, sample rate, audio quality and latency. The cloud emulator runs had no microphone input and Talk was not used.
- Live AssemblyAI token minting, streaming and termination. No paid audio session was started. Speech tests use local audio buffers and protocol messages.
- A physical phone. All device runs used a cloud emulator. The server-side removal after Take it back was seen only through the app (no error, form reset), not by reading the deployment. Release builds are not minified (R8 off).
- Pixel match with the web map. Android uses the same map scale and grouping rule, with a native curve for the confirmed turn. Tap any mark to inspect counts when labels overlap.
- Full AndroidX lifecycle lint coverage. Android lint reported an incompatible lifecycle check registry and skipped those checks.
- Full repository CI. In an isolated checkout Chromium could not register its macOS Mach port, so the browser tests failed to launch. The full-history secret scan flagged an existing test value at `convex/speech.test.ts` in `1d840d98`. The same line is in the documented `8a18f915` test fixture. The local rescan used an extra fingerprint for that duplicate. The repository ignore list was unchanged.
