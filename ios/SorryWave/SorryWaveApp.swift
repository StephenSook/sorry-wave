import Sentry
import SwiftUI

enum Deployment {
    static var url: String {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-local-corner-tests") {
            return "http://127.0.0.1:3210"
        }
        #endif
        return Bundle.main.object(forInfoDictionaryKey: "ConvexDeploymentURL") as? String
            ?? "https://moonlit-salmon-276.convex.cloud"
    }
}

enum SentrySetup {
    /// Errors and crashes only. The DSN is a public client key. No tracing, replay, screenshots
    /// or session tracking: story text and speech must never leave the app through Sentry, and
    /// a normal launch must not send an install id.
    static func configure(_ options: Options) {
        options.dsn = "https://ee84c599af43b34e44d5f68eaabb50a8@o4511860708474880.ingest.us.sentry.io/4512620619694080"
        options.sendDefaultPii = false
        options.attachScreenshot = false
        options.attachViewHierarchy = false
        options.tracesSampleRate = 0
        options.enableAutoSessionTracking = false
        #if DEBUG
        options.environment = "debug"
        #else
        options.environment = "release"
        #endif
    }
}

@main
struct SorryWaveApp: App {
    init() {
        SentrySDK.start { SentrySetup.configure($0) }
    }

    var body: some Scene {
        WindowGroup {
            CornerList()
                .preferredColorScheme(.dark)
                .tint(.wave)
                .font(.bodyText)
        }
    }
}
