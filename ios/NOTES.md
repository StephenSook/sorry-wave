# iOS verification

## Checked

- XcodeGen 2.45.4 regenerated the project and Info.plist without changing their contents.
- XcodeBuildMCP built the Debug app with Xcode 27.2 for the arm64 simulator. The hosted corner list showed all four corners with Georgia first.
- On an iPhone 18 Pro simulator running iOS 27.2, **SorryWave** passed 14 tests. **SorryWaveLocal** passed 16, including those same 14. Neither run skipped a test. The local run preceded the final exclusion of x86_64 for generic simulator builds. The default tests passed again after that change.
- The local integration test checked the server preview, an ambiguous approach, a saved left turn, matching words in the judge pile and an unchanged public neighbor count. The UI test checked that consent gates saving and reached a private save. I inspected the corner, review and saved turn screenshots.
- Voice tests exercised audio conversion and transcript handling with test inputs. They did not contact the speech provider.

- On 2026-12-17 the simulator build ran on a Revyl cloud iOS device (iPhone 18 Pro Max, iOS 27.0). Chastain Rd & Frey Rd showed 226 crashes and Halsted St & Roosevelt Rd showed 384, both from the production deployment. Run: https://app.revyl.ai/sessions/report?sessionId=503fc7ee-781e-40c5-b908-8f32f923cb3d . Screenshots: research/build/native-2026-12-17/ios-01 to ios-03.
- A typed judge-room story with sharing off went through Review, the approach choice, consent and Save, then Take it back removed the story card. Sentry also received its test error from this build. Run: https://app.revyl.ai/sessions/report?sessionId=4280e36a-d8d6-48d6-bc30-fa2c337e0002 . Screenshots: ios-04 to ios-09.
- Sentry: two test events (one per launch) reached project sorry-wave-ios (issue SORRY-WAVE-IOS-1, events 145f2032df7646eb8d1bf12a039f06fa and 029aa9e41aad485499c5a3282e879550), then the issue was resolved. The test call was removed before commit.
- Unit tests: 23 passed on the iPhone 18 Pro simulator after the Sentry, Take it back, spoken-title and session-tracking changes.
- 2026-12-18, build 4 (confirm step): on an iPhone 18 Pro simulator running iOS 27.2 against a local anonymous backend with seeded corners, **SorryWaveLocal** passed 25 unit tests, the local integration test and 2 UI tests (`xcodebuild ... test`, exit 0). The new UI test "Save stays off until a reading is tapped" failed on the build 2 app first with "Consent alone must not enable Save". The integration test reads the two Roosevelt sentences from `accounts.reading`, gets `READING_CHANGED` for a right turn, and saves the left turn.
- 2026-12-18, build 4 on a physical iPhone 17 Pro (iOS 27.2.1) against the production deployment, reported by the tester: with the judge room on at Chastain Rd & Frey Rd, the typed story "A car turning right off Chastain almost hit me in the crosswalk" reached Review with 2 choices worded as the text line words them, "A car was turning right from the east on Chastain Rd." and one ending "from the southwest on Chastain Rd.". Save was off at first, stayed off with consent alone, and came on only after a choice was tapped. The tester backed out with Edit, then Cancel. Nothing was saved, and the judge-stories switch was not touched.

## NOT VERIFIED

- **Direct shell build and test**. Both `xcodebuild` commands exited 74. The sandbox denied Swift Package Manager access to its manifest cache and blocked CoreSimulator services. XcodeBuildMCP could reach these services. It reported build and test results without numeric process exit codes.
- **Device microphone and live speech**. The one physical iPhone run (build 4, above) used a typed story. No microphone or paid speech session was used on a phone. Test permission denial, real street names, interrupted audio, the final turn after Stop and the transition to review on a phone.
- **Latency**. No live recording was timed. Measure time to first words and time from Stop to final text on Wi-Fi and cellular.
- **Hosted writes and cross-device updates**. The save tests used a local backend. No test story was submitted to the hosted deployment. Inspect live updates on a second client before a public test.
- **Map parity**. The app draws a curve from the server's approach and movement. It does not run the web drawing kernel. Pixel agreement across all turns and screen sizes was not tested.
- **Revyl runs used a simulator build**, not a signed device build. The last two source edits after that run (removal of the test call, spoken corner titles) have unit tests but no new device run.
- **Release and App Store review**. No signed archive, physical cold launch, iOS 18 runtime check or iPad run. The icon, privacy manifest and export-compliance key are drafted (see IOS-UPLOAD-STEPS.md) but not checked by App Store Connect. Check signing, privacy disclosures, speech data handling, export answers, reviewer access and release screenshots before submission.
- **Full web end-to-end suite**. The local seed succeeded. The sandbox blocked Chromium startup at the macOS Mach port registration step. The retry reported 2 passed, 46 failed and 9 did not run.
