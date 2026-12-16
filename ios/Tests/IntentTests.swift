import AppIntents
import AVFAudio
import XCTest
@testable import SorryWave

final class IntentTests: XCTestCase {
    func testShortcutCornersMatchBundledMaps() throws {
        let expected: [ShortcutCorner: String] = [
            .chastainFrey: "ga-chastain-frey",
            .atlanticFlatbush: "nyc-atlantic-flatbush",
            .halstedRoosevelt: "chi-halsted-roosevelt"
        ]
        XCTAssertEqual(Set(ShortcutCorner.allCases), Set(expected.keys))
        for (corner, slug) in expected {
            XCTAssertEqual(corner.rawValue, slug)
            XCTAssertEqual(RoadMap.load(slug)?.slug, slug)
            XCTAssertNotNil(ShortcutCorner.caseDisplayRepresentations[corner])
        }
    }

    @MainActor
    func testDefaultCornerAcrossLaunches() throws {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let router = CornerRouter(defaults: defaults)
        XCTAssertEqual(router.defaultSlug, "ga-chastain-frey")
        router.open("nyc-atlantic-flatbush")
        XCTAssertEqual(CornerRouter(defaults: defaults).defaultSlug, "nyc-atlantic-flatbush")
        // The list has one more corner than the shortcut picker.
        router.open("ga-frey-skipspann")
        XCTAssertEqual(CornerRouter(defaults: defaults).defaultSlug, "ga-frey-skipspann")
        defaults.set("retired", forKey: CornerRouter.lastCornerKey)
        XCTAssertEqual(router.defaultSlug, "ga-chastain-frey")
    }

    @MainActor
    func testPerformOpensTypingWithoutStartingVoice() async throws {
        let router = CornerRouter.shared
        let previous = UserDefaults.standard.string(forKey: CornerRouter.lastCornerKey)
        defer {
            router.page = nil
            UserDefaults.standard.set(previous, forKey: CornerRouter.lastCornerKey)
        }
        let permission = AVAudioApplication.shared.recordPermission
        let intent = StartTellingIntent()
        intent.corner = .halstedRoosevelt
        _ = try await intent.perform()
        XCTAssertEqual(router.page?.slug, "chi-halsted-roosevelt")
        let session = try XCTUnwrap(router.page?.telling)
        XCTAssertTrue(session.focusInput)
        XCTAssertEqual(session.engine, .typed)
        XCTAssertEqual(session.voice.phase, .idle)
        XCTAssertEqual(AVAudioApplication.shared.recordPermission, permission)

        let open = OpenCornerIntent()
        open.corner = .atlanticFlatbush
        _ = try await open.perform()
        XCTAssertEqual(router.page?.slug, "nyc-atlantic-flatbush")
        XCTAssertNil(router.page?.telling)
        _ = try await StartTellingIntent().perform()
        XCTAssertEqual(router.page?.slug, "nyc-atlantic-flatbush")
        XCTAssertEqual(router.page?.telling?.engine, .typed)
        XCTAssertEqual(router.page?.telling?.voice.phase, .idle)
    }
}
