# iOS verification

## Checked

- XcodeGen 2.45.4 regenerated the project and Info.plist without changing their contents.
- XcodeBuildMCP built the Debug app with Xcode 27.2 for the arm64 simulator. The hosted corner list showed all four corners with Georgia first.
- On an iPhone 18 Pro simulator running iOS 27.2, **SorryWave** passed 14 tests. **SorryWaveLocal** passed 16, including those same 14. Neither run skipped a test. The local run preceded the final exclusion of x86_64 for generic simulator builds. The default tests passed again after that change.
- The local integration test checked the server preview, an ambiguous approach, a saved left turn, matching words in the judge pile and an unchanged public neighbor count. The UI test checked that consent gates saving and reached a private save. I inspected the corner, review and saved turn screenshots.
- Voice tests exercised audio conversion and transcript handling with test inputs. They did not contact the speech provider.

## NOT VERIFIED

- **Direct shell build and test**. Both `xcodebuild` commands exited 74. The sandbox denied Swift Package Manager access to its manifest cache and blocked CoreSimulator services. XcodeBuildMCP could reach these services. It reported build and test results without numeric process exit codes.
- **Device microphone and live speech**. No physical iPhone or paid speech session was used. Test permission denial, real street names, interrupted audio, the final turn after Stop and the transition to review on a phone.
- **Latency**. No live recording was timed. Measure time to first words and time from Stop to final text on Wi-Fi and cellular.
- **Hosted writes and cross-device updates**. The save tests used a local backend. No test story was submitted to the hosted deployment. Inspect live updates on a second client before a public test.
- **Map parity**. The app draws a curve from the server's approach and movement. It does not run the web drawing kernel. Pixel agreement across all turns and screen sizes was not tested.
- **Release and App Store review**. No signed archive, physical cold launch, iOS 18 runtime check or iPad run. The app still needs a distribution icon. Check signing, privacy disclosures, speech data handling, export answers, reviewer access and release screenshots before submission.
- **Full web end-to-end suite**. The local seed succeeded. The sandbox blocked Chromium startup at the macOS Mach port registration step. The retry reported 2 passed, 46 failed and 9 did not run.
