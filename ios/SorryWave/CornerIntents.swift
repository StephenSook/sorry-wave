import AppIntents
import Foundation
import Observation

enum ShortcutCorner: String, AppEnum {
    case chastainFrey = "ga-chastain-frey"
    case atlanticFlatbush = "nyc-atlantic-flatbush"
    case halstedRoosevelt = "chi-halsted-roosevelt"

    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Corner")
    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .chastainFrey: "Chastain Rd and Frey Rd",
        .atlanticFlatbush: "Atlantic Ave and Flatbush Ave",
        .halstedRoosevelt: "Halsted St and Roosevelt Rd"
    ]
}

@MainActor @Observable
final class TellSession: Identifiable {
    let focusInput: Bool
    let voice = Voice()
    var engine = Engine.typed
    /// A Shortcut can replace the sheet in the middle of a save. Then nobody sees its message.
    @ObservationIgnored var closed = false

    init(focusInput: Bool) {
        self.focusInput = focusInput
    }
}

@MainActor @Observable
final class CornerPage: NSObject {
    let slug: String
    var telling: TellSession?

    init(slug: String) {
        self.slug = slug
    }
}

// Keep the destination even if the intent runs before the first view appears.
@MainActor @Observable
final class CornerRouter {
    static let shared = CornerRouter(defaults: .standard)
    static let lastCornerKey = "lastCornerSlug"
    private let defaults: UserDefaults
    var page: CornerPage?

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    var defaultSlug: String {
        guard let slug = defaults.string(forKey: Self.lastCornerKey),
              ShortcutCorner(rawValue: slug) != nil || slug == "ga-frey-skipspann"
        else { return ShortcutCorner.chastainFrey.rawValue }
        return slug
    }

    func open(_ slug: String, startTelling: Bool = false) {
        if page?.slug != slug { page = CornerPage(slug: slug) }
        page?.telling = startTelling ? TellSession(focusInput: true) : nil
        defaults.set(slug, forKey: Self.lastCornerKey)
    }
}

struct StartTellingIntent: AppIntent {
    static let title: LocalizedStringResource = "Tell what happened"
    static let openAppWhenRun = true

    @Parameter(title: "Corner") var corner: ShortcutCorner?

    @MainActor
    func perform() async throws -> some IntentResult {
        let router = CornerRouter.shared
        router.open(corner?.rawValue ?? router.defaultSlug, startTelling: true)
        return .result()
    }
}

struct OpenCornerIntent: AppIntent {
    static let title: LocalizedStringResource = "Open a corner"
    static let openAppWhenRun = true

    @Parameter(title: "Corner") var corner: ShortcutCorner?

    @MainActor
    func perform() async throws -> some IntentResult {
        let router = CornerRouter.shared
        router.open(corner?.rawValue ?? router.defaultSlug)
        return .result()
    }
}

struct SorryWaveShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: StartTellingIntent(),
                    phrases: ["Tell \(.applicationName) what happened"],
                    shortTitle: "Tell what happened", systemImageName: "square.and.pencil")
        AppShortcut(intent: OpenCornerIntent(),
                    phrases: ["Open \(.applicationName)"],
                    shortTitle: "Open a corner", systemImageName: "map")
    }
}
