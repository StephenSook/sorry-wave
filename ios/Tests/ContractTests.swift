import XCTest
@testable import SorryWave

final class ContractTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    func testSummaryAndMissingCorner() throws {
        let list = try decode([CornerSummary].self, """
        [{"slug":"ga-chastain-frey","title":"Chastain Rd x Frey Rd","city":"Kennesaw, GA",
          "sourceKind":"dots","judgeDoor":false,"windowStart":"2023-12-18","windowEnd":"2026-11-17"}]
        """)
        XCTAssertEqual(list.first?.sourceKind, .dots)
        XCTAssertNil(try decode(Pile?.self, "null"))
        XCTAssertNil(try decode(Live?.self, "null"))
    }

    func testRecordVariants() throws {
        let dots = try decode(Pile.self, """
        {"corner":{"_id":"corner","_creationTime":1.5,"slug":"ga-chastain-frey","city":"Kennesaw, GA",
        "title":"Chastain Rd x Frey Rd","sourceKind":"dots","radiusM":40,"judgeDoor":false,
        "legs":[{"legId":"chastain-e","bearingDeg":68.2,"name":"Chastain Road"}],
        "snapshotSha256":"test","windowStart":"2023-12-18","windowEnd":"2026-11-17",
        "attribution":["credit"]},"rowsHidden":false,
        "records":[{"_id":"dot","date":"2025-03-01","x":1.2,"y":-4,"collisionType":null}]}
        """)
        XCTAssertNil(dots.records.first?.vehicles)
        XCTAssertEqual(dots.corner.attribution, ["credit"])
        let record = try decode(Crash.self, """
        {"_id":"record","date":"2025-03-01","x":0,"y":-3,"collisionType":"TURNING",
         "vehicles":[{"leg":null,"maneuver":"PARKED"},{"leg":"roosevelt-w","maneuver":"LEFT","onRed":false}],
         "movementKey":"roosevelt-w:LEFT","pedBike":null}
        """)
        XCTAssertEqual(record.vehicles?.last?.onRed, false)
        XCTAssertNil(record.vehicles?.first?.leg)
    }

    func testLiveAndSave() throws {
        let live = try decode(Live.self, """
        {"neighboursPublic":2,"recordsTotal":17,"byMovement":{"roosevelt-w:LEFT":3}}
        """)
        XCTAssertEqual(live.neighboursPublic, 2)
        XCTAssertEqual(live.byMovement["roosevelt-w:LEFT"], 3)
        let saved = try decode(Receipt.self, """
        {"accountId":"a","fromLeg":"roosevelt-w","movement":"LEFT","matchCount":3,
         "basis":"records","stamp":"MATCH","held":false}
        """)
        XCTAssertEqual(saved.movement, .left)
        XCTAssertFalse(saved.held)
    }

    /// The server's own replies (data/native-contract/replies.json, written by
    /// convex/nativeContract.test.ts), read from the repo through this file's path.
    private func serverReplies() throws -> Data {
        let repo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try Data(contentsOf: repo.appendingPathComponent("data/native-contract/replies.json"))
    }

    func testThisBuildDecodesEveryServerReply() throws {
        let sent = try JSONDecoder().decode(Replies.self, from: serverReplies())
        XCTAssertEqual(sent.pileChicago.records.count, 3)
        XCTAssertEqual(sent.pileGeorgia.corner.slug, "ga-chastain-frey")
        XCTAssertEqual(sent.reading.choices?.isEmpty, false)
        XCTAssertNotNil(sent.currentLanded.live?.landed)
        XCTAssertEqual(sent.matches.count, 1)
        XCTAssertTrue(sent.mint.ok && !sent.mintRefused.ok)
        XCTAssertEqual(sent.refusedPickALeg.options, ["roosevelt-e", "roosevelt-w"])
        XCTAssertEqual(sent.refusedReadingChanged.code, "READING_CHANGED")
        XCTAssertNotNil(sent.mintRefused.retryAfterMs)
    }

    func testTheReleasedAppDecodesEveryServerReply() throws {
        let sent = try JSONDecoder().decode(Shipped.Replies.self, from: serverReplies())
        XCTAssertEqual(sent.pileChicago.records.count, 3)
        XCTAssertEqual(sent.pileGeorgia.records.count, 1)
        XCTAssertEqual(sent.reading.choices?.isEmpty, false)
        XCTAssertNotNil(sent.currentLanded.live?.landed)
        XCTAssertEqual(sent.matches.count, 1)
        XCTAssertTrue(sent.mint.ok && !sent.mintRefused.ok)
        XCTAssertEqual(sent.refusedPickALeg.options, ["roosevelt-e", "roosevelt-w"])
        XCTAssertEqual(sent.refusedReadingChanged.code, "READING_CHANGED")
        XCTAssertNotNil(sent.mintRefused.retryAfterMs)
    }
}

private struct Replies: Decodable {
    let list: [CornerSummary]
    let pileChicago: Pile
    let pileGeorgia: Pile
    let pileUnknown: Pile?
    let live: Live
    let liveUnknown: Live?
    let mint: Mint
    let mintRefused: Mint
    let opened: OpenRoom
    let pushed: PartialResult
    let currentEmpty: CurrentRoom
    let currentUnknown: CurrentRoom?
    let currentWords: CurrentRoom
    let currentLanded: CurrentRoom
    let reading: Reading
    let readingRefused: Reading
    let refusedPickALeg, refusedReadingChanged: Refusal
    let saved: Receipt
    let matches: [Story]
    let matchesUnknown: [Story]?
    let removed: Removed
}

/// Frozen: the reply models of the released app, build 4, copied from Models.swift, Room.swift,
/// ConvexStore.swift and Voice.swift at commit 5bb16fd (methods left out). An installed app keeps
/// these. Never edit them to make a test pass: change the server's reply instead. Delete them only
/// when no build this old can still be installed.
private enum Shipped {
    struct Replies: Decodable {
        let list: [CornerSummary]
        let pileChicago: Pile
        let pileGeorgia: Pile
        let pileUnknown: Pile?
        let live: Live
        let liveUnknown: Live?
        let mint: Mint
        let mintRefused: Mint
        let opened: OpenRoom
        let pushed: PartialResult
        let currentEmpty: CurrentRoom
        let currentUnknown: CurrentRoom?
        let currentWords: CurrentRoom
        let currentLanded: CurrentRoom
        let reading: Reading
        let readingRefused: Reading
        let refusedPickALeg, refusedReadingChanged: Refusal
        let saved: Receipt
        let matches: [Story]
        let matchesUnknown: [Story]?
        let removed: Removed
    }

    enum SourceKind: String, Codable { case dots, arrows }
    enum RoomKind: String, Codable { case judge, `public` }
    enum Engine: String, Codable { case voice, typed, tap, replay, thread }
    enum Turn: String, Codable {
        case straight = "STRAIGHT", left = "LEFT", right = "RIGHT", uTurn = "U_TURN"
    }
    enum Maneuver: String, Codable {
        case straight = "STRAIGHT", left = "LEFT", right = "RIGHT", uTurn = "U_TURN"
        case stopped = "STOPPED", laneChange = "LANE_CHANGE", backing = "BACKING"
        case parked = "PARKED", other = "OTHER"
    }
    enum Basis: String, Codable { case records, neighbours }
    enum Stamp: String, Codable { case match = "MATCH", first = "FIRST_HERE" }

    struct CornerSummary: Codable, Identifiable {
        var id: String { slug }
        let slug, title, city: String
        let sourceKind: SourceKind
        let judgeDoor: Bool
        let windowStart, windowEnd: String
    }

    struct Leg: Codable, Identifiable {
        var id: String { legId }
        let legId, name: String
        let bearingDeg: Double
    }

    struct Corner: Codable {
        let _id: String
        let _creationTime: Double
        let slug, title, city: String
        let sourceKind: SourceKind
        let radiusM: Double
        let legs: [Leg]
        let eraNotes: String?
        let snapshotSha256: String
        let retrievedAt: String?
        let windowStart, windowEnd: String
        let attribution: [String]
        let judgeDoor: Bool
    }

    struct Crash: Codable {
        struct Vehicle: Codable {
            let leg: String?
            let maneuver: Maneuver
            let onRed: Bool?
        }

        let _id, date: String
        let x, y: Double
        let collisionType: String?
        // Dots omit all three fields. An arrows row can have a null pedBike flag.
        let vehicles: [Vehicle]?
        let movementKey: String?
        let pedBike: Bool?
    }

    struct Pile: Codable {
        let corner: Corner
        let records: [Crash]
        let rowsHidden: Bool
    }

    struct Live: Codable {
        // The slug-only subscription never requests the optional room block.
        let recordsTotal, neighboursPublic: Int
        let byMovement: [String: Int]
    }

    /// The server's reading before a save (accounts:reading): one sentence per approach the words
    /// allow, in the words a text reply uses, or the parser's refusal code.
    struct Reading: Decodable {
        struct Choice: Decodable, Hashable {
            let fromLeg, line: String
        }
        let kind: String
        let movement: Turn?
        let choices: [Choice]?
        let code: String?
    }

    struct Receipt: Codable {
        let accountId, fromLeg: String
        let movement: Turn
        let matchCount: Int
        let stamp: Stamp
        let basis: Basis
        let held: Bool
    }

    struct Story: Codable, Identifiable {
        enum Seat: String, Codable { case walker, cyclist, driver }
        enum Party: String, Codable { case walker, cyclist, vehicle }
        var id: String { accountId }
        let accountId: String
        let seat: Seat
        let otherParty: Party?
        let monthBucket: String
        let engine: Engine
    }

    struct OpenRoom: Codable {
        let roomId: String
        let expiresAt: Double
    }

    struct PartialResult: Codable { let written: Bool }

    struct CurrentRoom: Codable {
        struct Block: Codable {
            struct Landing: Codable {
                let accountId: String
                let matchCount: Int
                let stamp: Stamp
                let basis: Basis
                let held: Bool
            }
            let words: String
            let fromLeg: String?
            let movement: Turn?
            let progress: Double
            let engine: Engine
            let updatedAt: Double
            let clearGen: Int?
            let landed: Landing?
            let ended: String?
        }
        let _id, cornerSlug: String
        let kind: RoomKind
        let expiresAt: Double
        let expired: Bool
        let live: Block?
    }

    struct Mint: Decodable {
        let ok: Bool
        let token, model, reason: String?
        let expiresInSeconds, maxSessionSeconds, retryAfterMs: Int?
    }

    struct Removed: Decodable { let removed: Bool }

    struct Refusal: Decodable {
        let code: String
        var options: [String]?
    }
}
