import Foundation

enum VoiceNotice {
    static let line = "Your voice goes to AssemblyAI to become words."

    static func wordsPage(deployment: String) -> URL? {
        guard let match = deployment.wholeMatch(of: #/https://([a-z0-9-]+)\.convex\.cloud/?/#) else {
            return nil
        }
        return URL(string: "https://\(match.1).convex.site/about#words")
    }
}
