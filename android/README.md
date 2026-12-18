# Sorry Wave for Android

Pick a corner to see its crash history. Type what happened, or tap Talk and wait for Listening. Tap Stop to move the final words into the text field. You can edit them before review.

## Shortcuts

Long-press the Sorry Wave icon. Tap **Tell what happened** to start typing at the last corner you opened. You can also drag this shortcut to your home screen. The microphone stays off until you tap **Talk**.

Tap **Open a corner** to see the last corner's page. Both shortcuts use Chastain Rd and Frey Rd if you haven't opened a corner yet.

## Build and test

Open this directory as a Gradle project inside the repository. Install Android SDK 36 and Build Tools 36.1.0. On a Mac with Android Studio, run these commands from the repository root.

```sh
cd android
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
./gradlew :app:assembleDebug :app:testDebugUnitTest
```

The first build needs network access for dependencies. Gradle copies the four maps from `../data/corners` into generated assets. The debug APK is at `app/build/outputs/apk/debug/app-debug.apk`. Install it on Android 8.0 or later with `./gradlew :app:installDebug`.

The default deployment is `https://moonlit-salmon-276.convex.cloud`. To change it, pass `-PconvexUrl=https://your-deployment.convex.cloud` when building. Only use a trusted deployment. The app sends story text there. No speech API key belongs in the app.

## Try a story

1. Leave Judge room on for tests. Debug starts with it on. Release starts with it off.
2. Choose a corner. White marks group nearby crash records. The count includes records the server hides from the map.
3. Include a street name and the direction of travel in your story.
4. Tap Review to send the text to Convex. The server removes identifying details it recognizes. Check what remains.
5. Sharing starts off. Check the box to share in the selected room. Tap Save these words. If more than one approach fits, pick one and save again.

Judge stories add nothing to public counts, even with sharing on. A judge room is for testing, not confidential information. Unshared stories still save the reviewed words on the server. Use Edit or close the sheet to leave without saving.

The yellow arrow shows the saved story. It never represents a Georgia crash record. The app subscribes to matching stories for that movement and room type. It shows up to five with shared words.

## Data and voice

- The preview uses `rooms:pushPartial` and `rooms:current`. Anyone with that room ID can briefly read the scrubbed words. The app sends `rooms:stop` after reading them. The server also clears quiet words after 15 seconds.
- Save sends the original input to `accounts:add` for the same server scrub. Editing the input requires a new preview.
- Talk requests microphone permission. Audio goes to AssemblyAI with a temporary token from `speech:mintToken`. Only final turns enter the draft. You can still type if voice fails.
- Saira and Nunito Sans come from the repo's Fontsource packages. The APK includes the SIL Open Font License files in `assets/licenses`.

**NOT VERIFIED** on physical hardware, including microphone rate and latency. See [verification notes](NOTES.md).
