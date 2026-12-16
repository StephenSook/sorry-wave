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
}
