# Sorry Wave for iOS

Pick a corner to see crashes on file and the live neighbor count. Type what happened or tap the microphone. Review the words the server will keep before you save.

## Build

Use an Apple silicon Mac with Xcode, Swift 6 and an iOS 18 or newer simulator. ConvexMobile 0.9.0 ships an arm64 simulator library. Xcode resolves the pinned package on first build.

Open `ios/SorryWave.xcodeproj`, select **SorryWave**, choose a simulator and press Run. To regenerate and build from the repository root, run these commands.

```sh
(cd ios && /opt/homebrew/bin/xcodegen generate)
xcodebuild -project ios/SorryWave.xcodeproj -scheme SorryWave -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/build build
```

Edit `ios/project.yml` to change the project. Its `ConvexDeploymentURL` defaults to `https://moonlit-salmon-276.convex.cloud`. The four road maps come directly from `data/corners`. The app bundles Latin font subsets of Saira ExtraBold and Nunito Sans Regular. Their Open Font Licenses are in `SorryWave/Fonts`.

## Try a story

1. Keep **Judge room** on for testing. Debug starts in judge mode. Release starts in public mode.
2. Pick a corner. The two Georgia corners come first. Crash marks show locations and counts. A saved story can add a turn arrow even when the crash records have no direction.
3. Tell the story. Include the street and the way the vehicle moved. If the server needs a direction, choose the approach it lists.
4. Tap **Review words**. The app sends the draft to Convex in a temporary room. It reads the scrubbed words from that room and stops the preview before asking for consent.
5. Agree to save the words. Sharing is a separate choice and starts off. A shared judge story stays in the judge pile. It adds zero to the public count.

Voice input sends audio to AssemblyAI using a short-lived token from `speech:mintToken`. Live words appear on the phone. The final transcript uses the same review as typing. Keep the provider key on the server.

## Shortcuts and the Action Button

In Shortcuts, choose **Sorry Wave** > **Tell what happened**. Pick a corner or leave it blank to use the last corner you opened. The first time, it opens Chastain Rd and Frey Rd.

On iPhone 17 Pro, go to **Settings > Action Button > Shortcut**. Tap **Choose a Shortcut** and select **Tell what happened**. Press and hold the Action Button to start typing. The microphone stays off until you tap **Talk** in the app.

## Tests

Use an installed simulator name in place of `iPhone 18 Pro` if needed. The default scheme runs the unit tests without saving stories.

```sh
xcodebuild -project ios/SorryWave.xcodeproj -scheme SorryWave -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 18 Pro' -derivedDataPath ios/build -parallel-testing-enabled NO test
```

The **SorryWaveLocal** scheme also saves test stories to a local Convex backend. Use Node 22.14 or newer. From the repository root, start the anonymous backend in one terminal.

```sh
npm ci
npm run dev:backend
```

Leave it running. Seed the local corners and run the tests in a second terminal.

```sh
npx --no-install playwright test --project=seed
xcodebuild -project ios/SorryWave.xcodeproj -scheme SorryWaveLocal -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 18 Pro' -derivedDataPath ios/build -parallel-testing-enabled NO test
```

The integration test uses `http://127.0.0.1:3210`. The UI test requires the Debug-only **Local test** marker before it types anything. Stop the local backend with Control-C when done.

## NOT VERIFIED

Physical microphone capture, a live speech session, latency and App Store readiness still need checks. See [test results and limits](NOTES.md).
