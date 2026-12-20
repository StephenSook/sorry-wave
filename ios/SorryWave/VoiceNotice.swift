import Foundation

enum VoiceNotice {
    static let line = "Your voice goes to AssemblyAI to become words."

    static func wordsPage(deployment: String) -> URL? {
        sitePage("about#words", deployment: deployment)
    }

    /// A page of the site that serves this deployment, such as "privacy" or "support".
    static func sitePage(_ path: String, deployment: String) -> URL? {
        guard let match = deployment.wholeMatch(of: #/https://([a-z0-9-]+)\.convex\.cloud/?/#) else {
            return nil
        }
        return URL(string: "https://\(match.1).convex.site/\(path)")
    }
}
