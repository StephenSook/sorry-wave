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

@main
struct SorryWaveApp: App {
    var body: some Scene {
        WindowGroup {
            CornerList()
                .preferredColorScheme(.dark)
                .tint(.wave)
                .font(.bodyText)
        }
    }
}
