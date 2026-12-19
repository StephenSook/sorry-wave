import Sentry
import XCTest
@testable import SorryWave

final class TellTests: XCTestCase {
    func testDeviceAndConsent() throws {
        let hash = Device.keyHash
        XCTAssertEqual(Device.keyHash, hash)
        XCTAssertEqual(hash.count, 64)
        XCTAssertTrue(hash.allSatisfy { "0123456789abcdef".contains($0) })
        let bytes = Data(try Consent(publish: false).convexEncode().utf8)
        XCTAssertEqual(try JSONDecoder().decode([String: Bool].self, from: bytes),
                       ["publicCorner": false, "storeWords": true, "trainingDisclosed": false])
        #if DEBUG
        XCTAssertEqual(RoomKind.initial, .judge)
        #else
        XCTAssertEqual(RoomKind.initial, .public)
        #endif
    }

    func testRoomPreviewIsBoundToRoomAndKind() throws {
        let current = try JSONDecoder().decode(CurrentRoom.self, from: Data("""
        {"_id":"a","cornerSlug":"ga-chastain-frey","kind":"judge","expiresAt":3000,"expired":false,
        "live":{"words":"Turned left","engine":"typed","progress":1,"updatedAt":123,"clearGen":1}}
        """.utf8))
        let room = Room(roomId: "a", keyHash: "", kind: .judge)
        XCTAssertEqual(current.preview(for: room, engine: .typed), "Turned left")
        XCTAssertNil(current.preview(for: room, engine: .voice))
        XCTAssertNil(current.preview(for: Room(roomId: "a", keyHash: "", kind: .public), engine: .typed))
    }

    func testStoryUsesTheServerApproach() throws {
        let map = try XCTUnwrap(RoadMap.load("ga-chastain-frey"))
        let arrow = try XCTUnwrap(StoryArrow(legs: map.legs, from: "chastain-e", turn: .right))
        XCTAssertEqual(arrow.exit.legId, "frey-nw")
        XCTAssertNil(StoryArrow(legs: map.legs, from: "unknown", turn: .right))
        let chi = try XCTUnwrap(RoadMap.load("chi-halsted-roosevelt"))
        XCTAssertEqual(StoryArrow(legs: chi.legs, from: "roosevelt-w", turn: .left)?.exit.legId, "halsted-n")
    }

    func testTakeBackSendsOnlyTheAccountAndTheDeviceHash() throws {
        let args = ConvexStore.takeBackArgs(accountId: "acct1", keyHash: "device")
        XCTAssertEqual(Set(args.keys), ["accountId", "keyHash"])
        XCTAssertEqual(args["accountId"] as? String, "acct1")
        XCTAssertEqual(args["keyHash"] as? String, "device")
        XCTAssertTrue(try JSONDecoder().decode(Removed.self, from: Data(#"{"removed":true}"#.utf8)).removed)
    }

    func testAConfirmedSaveSendsTheTappedReadingAndTheClientVersion() throws {
        let draft = Draft(room: Room(roomId: "r", keyHash: "k", kind: .judge),
                          text: "said", kept: "said", engine: .typed)
        let args = ConvexStore.addArgs(draft, fromLeg: "roosevelt-w", movement: .left, publish: false)
        XCTAssertEqual(Set(args.keys), ["roomId", "keyHash", "text", "engine", "consent",
                                        "fromLeg", "movement", "clientVersion"])
        XCTAssertEqual(args["fromLeg"] as? String, "roosevelt-w")
        XCTAssertEqual(args["movement"] as? String, "LEFT")
        XCTAssertEqual(args["clientVersion"] as? Double, 1)
        let west = "A car was turning left from the west on Roosevelt Rd."
        let read = try JSONDecoder().decode(Reading.self, from: Data("""
        {"kind":"read","movement":"LEFT","choices":[{"fromLeg":"roosevelt-w","line":"\(west)"}]}
        """.utf8))
        XCTAssertEqual(read.movement, .left)
        XCTAssertEqual(read.choices, [Reading.Choice(fromLeg: "roosevelt-w", line: west)])
        let refused = try JSONDecoder().decode(Reading.self, from: Data(#"{"kind":"refused","code":"NO_MOVEMENT"}"#.utf8))
        XCTAssertNil(refused.choices)
        XCTAssertEqual(refused.code, "NO_MOVEMENT")
        XCTAssertEqual(Refusal(code: "READING_CHANGED").message, "Tap what happened again.")
    }

    func testSpokenCornerTitleSaysAnd() {
        XCTAssertEqual("Chastain Rd x Frey Rd".spokenCornerTitle, "Chastain Rd and Frey Rd")
        XCTAssertEqual("Halsted St x Roosevelt Rd".spokenCornerTitle, "Halsted St and Roosevelt Rd")
        XCTAssertEqual("Xavier Ave".spokenCornerTitle, "Xavier Ave")
    }

    func testSentryOnlySendsErrorsAndNoSessions() {
        let options = Options()
        SentrySetup.configure(options)
        XCTAssertFalse(options.enableAutoSessionTracking)
        XCTAssertFalse(options.sendDefaultPii)
        XCTAssertFalse(options.attachScreenshot)
        XCTAssertEqual(options.tracesSampleRate?.doubleValue, 0)
        XCTAssertTrue(options.dsn?.hasSuffix("/4512620619694080") == true)
    }

    func testOthersShowAsACountAndTheLatestMonthNeverWords() throws {
        XCTAssertNil(StoryResult.othersLine([]))
        let decode = { (id: String, month: String) in
            try JSONDecoder().decode(Story.self, from: Data("""
            {"accountId":"\(id)","seat":"walker","monthBucket":"\(month)","engine":"typed",
            "wordsKept":"planted words"}
            """.utf8))
        }
        let older = try decode("a", "2026-11")
        XCTAssertEqual(StoryResult.othersLine([older]),
                       "1 other story told this way, latest in November 2026.")
        let line = StoryResult.othersLine([older, try decode("b", "2026-12")])
        XCTAssertEqual(line, "2 other stories told this way, latest in December 2026.")
        XCTAssertFalse(line?.contains("planted") ?? true)
    }
}
