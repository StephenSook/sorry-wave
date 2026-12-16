import SwiftUI

enum Deployment {
    static let url = Bundle.main.object(forInfoDictionaryKey: "ConvexDeploymentURL") as? String
        ?? "https://moonlit-salmon-276.convex.cloud"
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
