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
}
