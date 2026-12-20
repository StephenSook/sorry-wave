# App Store release decisions

What the iPhone app declares to Apple and why. The privacy page on the site (`/privacy`) is the source for every data type below.

## 2026-12-20: version 1.0 is iPhone only

Decision: `TARGETED_DEVICE_FAMILY` is `1` on every target in `ios/project.yml`. iPads can still run the app in iPhone mode.

Why: an app that claims iPad support is reviewed on an iPad and needs its own set of iPad screenshots. The iPad layout was never tested on a device. What would change the answer: a tested iPad layout and iPad screenshots taken from the same build.

## Export compliance

`ITSAppUsesNonExemptEncryption` is `false` in `ios/project.yml`. The app's only encryption is the HTTPS and secure WebSocket support built into iOS. Apple's export rules exempt that from documentation everywhere except France, so France is left out of the app's availability in App Store Connect. Before each submission, the exported archive is checked for a bundled OpenSSL or BoringSSL library.

## Privacy manifest

`ios/SorryWave/PrivacyInfo.xcprivacy` declares no tracking and these collected data types, all for app functionality:

| Data type             | Where it comes from                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| Other user content    | The words of a story, sent to our backend on Review and on Save                                   |
| Audio data            | The voice of a spoken story, streamed to AssemblyAI to become words                               |
| Device ID             | The random install id that Sentry adds to an error report                                         |
| Crash data            | Sentry error reports                                                                              |
| Other diagnostic data | The phone model, system version and language in a Sentry error report                             |
| Coarse location       | The country, and sometimes the city, that Sentry works out from the connection of an error report |

Every type is declared as linked to the device, which is the cautious answer. The App Store privacy answers in App Store Connect match this table.

## Release

Version 1.0 is set to manual release: Apple's approval publishes nothing until the release is pressed by hand.
