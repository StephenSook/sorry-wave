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

/// A server that answers only when the test says so, like one behind a lost connection.
@MainActor
private final class SlowServer {
    private(set) var sent = [ConfirmedStory]()
    private var replies = [CheckedContinuation<Receipt, any Error>]()

    func add(_ story: ConfirmedStory) async throws -> Receipt {
        sent.append(story)
        return try await withCheckedThrowingContinuation { replies.append($0) }
    }

    func answer(_ result: Result<Receipt, any Error>) {
        replies.removeFirst().resume(with: result)
    }
}

@MainActor
final class SavesTests: XCTestCase {
    private struct Offline: Error {}
    private let place = Saves.Place(slug: "ga-chastain-frey", kind: .judge)

    private func story(_ words: String, publish: Bool = false) -> ConfirmedStory {
        ConfirmedStory(
            slug: place.slug,
            draft: Draft(room: Room(roomId: "r", keyHash: "k", kind: place.kind), text: words, kept: words, engine: .typed),
            fromLeg: "chastain-e", movement: .left, publish: publish)
    }

    private func receipt(_ id: String) throws -> Receipt {
        try JSONDecoder().decode(Receipt.self, from: Data("""
        {"accountId":"\(id)","fromLeg":"chastain-e","movement":"LEFT","matchCount":0,"stamp":"FIRST_HERE",
        "basis":"neighbours","held":false}
        """.utf8))
    }

    private func until(_ what: String, _ done: () -> Bool) async throws {
        for _ in 0..<500 where !done() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(done(), what)
    }

    func testASecondSaveCannotStartWhileALateOneIsOpenAndTheLateStoryStillShows() async throws {
        let saves = Saves(), server = SlowServer()
        let first = Task { await saves.save(story("first", publish: true), wait: .milliseconds(20), send: server.add) }
        try await until("the save outlives its wait") { saves.phase == .late }
        XCTAssertEqual(saves.note, Saves.stillWaiting)

        // Two give-ups in a row once stored two stories. The second tap must send nothing.
        var refused = false
        Task {
            _ = await saves.save(story("second"), wait: .milliseconds(20), send: server.add)
            refused = true
        }
        try await until("the second tap is refused or sent") { refused || server.sent.count == 2 }
        XCTAssertEqual(server.sent.map(\.draft.kept), ["first"])
        XCTAssertEqual(saves.phase, .late)

        server.answer(.success(try receipt("a1")))
        let error = await first.value
        XCTAssertNil(error)
        let shown = try XCTUnwrap(saves.stories[place])
        XCTAssertEqual(shown.receipt.accountId, "a1")
        XCTAssertEqual(shown.words, "first")
        XCTAssertEqual(shown.publish, server.sent.first?.publish)
        XCTAssertTrue(shown.publish)
        XCTAssertNil(saves.note)
        XCTAssertEqual(saves.phase, .idle)
    }

    func testALateErrorSaysSoAndOpensSaveAgain() async throws {
        let saves = Saves(), server = SlowServer()
        let first = Task { await saves.save(story("first"), wait: .milliseconds(20), send: server.add) }
        try await until("the save outlives its wait") { saves.phase == .late }
        saves.clearFailure()
        XCTAssertEqual(saves.note, Saves.stillWaiting, "an open save keeps its note")

        server.answer(.failure(Offline()))
        let error = await first.value
        XCTAssertNil(error, "the sheet may be gone, so the note says it")
        XCTAssertEqual(saves.note, Saves.failedLate)
        XCTAssertEqual(saves.phase, .idle)
        XCTAssertTrue(saves.stories.isEmpty)
        saves.clearFailure()
        XCTAssertNil(saves.note)

        let again = Task { await saves.save(story("again"), wait: .seconds(20), send: server.add) }
        try await until("the second save is sent") { server.sent.count == 2 }
        server.answer(.success(try receipt("a2")))
        _ = await again.value
        XCTAssertEqual(saves.stories[place]?.receipt.accountId, "a2")
    }

    func testAnErrorInTimeGoesToTheSheetAndLeavesNoNote() async throws {
        let saves = Saves(), server = SlowServer()
        let first = Task { await saves.save(story("first"), wait: .seconds(20), send: server.add) }
        try await until("the save is sent") { server.sent.count == 1 }
        XCTAssertEqual(saves.phase, .waiting)
        server.answer(.failure(Offline()))
        let error = await first.value
        XCTAssertTrue(error is Offline)
        XCTAssertNil(saves.note)
        XCTAssertEqual(saves.phase, .idle)
    }

    func testAFinishedSaveNeverMarksTheNextOneLate() async throws {
        let saves = Saves(), server = SlowServer()
        let first = Task { await saves.save(story("first"), wait: .milliseconds(200), send: server.add) }
        try await until("the save is sent") { server.sent.count == 1 }
        server.answer(.success(try receipt("a1")))
        _ = await first.value
        let second = Task { await saves.save(story("second"), wait: .seconds(20), send: server.add) }
        try await until("the second save is sent") { server.sent.count == 2 }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(saves.phase, .waiting)
        server.answer(.success(try receipt("a2")))
        _ = await second.value
    }

    func testTakingAStoryBackNeverClearsANewerOne() async throws {
        let saves = Saves()
        let old = try receipt("a1"), new = try receipt("a2")
        _ = await saves.save(story("first")) { _ in old }
        _ = await saves.save(story("second")) { _ in new }
        saves.takenBack(old, at: place)
        XCTAssertEqual(saves.stories[place]?.receipt.accountId, "a2")
        saves.takenBack(new, at: place)
        XCTAssertNil(saves.stories[place])
    }

    func testSiteLinksOnTheCornerList() {
        let deployment = "https://moonlit-salmon-276.convex.cloud"
        XCTAssertEqual(VoiceNotice.sitePage("privacy", deployment: deployment)?.absoluteString,
                       "https://moonlit-salmon-276.convex.site/privacy")
        XCTAssertEqual(VoiceNotice.sitePage("support", deployment: deployment)?.absoluteString,
                       "https://moonlit-salmon-276.convex.site/support")
    }
}
