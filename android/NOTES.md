# Verification notes

## Checked here

- The debug build uses the Android Studio Java runtime, SDK 36 and Build Tools 36.1.0. The APK contains all four road files, byte for byte.
- JVM tests cover the Convex shapes, room checks, crash grouping, turn placement, PCM framing, sample conversion and final transcripts. Two Compose tests use Robolectric on API 33 with legacy graphics. They exercise review consent and tapping a crash mark without a device.
- Read-only HTTP queries to the public deployment returned all four corners. The record totals matched the visible rows at the time of the check.
- A separate HTTP check used an anonymous local Convex backend with test data. It verified that the preview removed a time, stopping cleared the room words, the saved judge story matched the preview and the public count stayed unchanged. No production stories were added.

## NOT VERIFIED

- Physical microphone permission, sample rate, audio quality and latency. No Android device or running emulator was available.
- Live AssemblyAI token minting, streaming and termination. No paid audio session was started. Speech tests use local audio buffers and protocol messages.
- Native Convex connections, device layout, and the complete app flow on a phone. HTTP checks and Robolectric tests cover separate parts of the flow. No device instrumentation suite ran.
- Pixel match with the web map. Android uses the same map scale and grouping rule, with a native curve for the confirmed turn. Tap any mark to inspect counts when labels overlap.
- Full AndroidX lifecycle lint coverage. Android lint reported an incompatible lifecycle check registry and skipped those checks.
- Full repository CI. In an isolated checkout Chromium could not register its macOS Mach port, so the browser tests failed to launch. The full-history secret scan flagged an existing test value at `convex/speech.test.ts` in `1d840d98`. The same line is in the documented `8a18f915` test fixture. The local rescan used an extra fingerprint for that duplicate. The repository ignore list was unchanged.
