import UIKit
import XCTest
@testable import SorryWave

final class MapTests: XCTestCase {
    func testAllMapsAndNorthUp() throws {
        for slug in ["ga-chastain-frey", "ga-frey-skipspann", "chi-halsted-roosevelt", "nyc-atlantic-flatbush"] {
            let map = try XCTUnwrap(RoadMap.load(slug))
            XCTAssertFalse(map.roads.isEmpty)
            XCTAssertEqual(map.radius_m, 40)
        }
        XCTAssertEqual(MapPoint(x: 5, y: 20).project(360), CGPoint(x: 195, y: 120))
    }

    func testExtendOnlyUnjoinedRoadEnds() {
        let road = RoadMap.Road(highway: "secondary", oneway: "no", points: [[-40, 0], [40, 0]])
        let branch = RoadMap.Road(highway: "secondary", oneway: "no", points: [[40, 0], [40, 35]])
        let map = RoadMap(slug: "test", radius_m: 40, roads: [road, branch], legs: [])
        let path = map.extended(road)
        XCTAssertLessThan(path.first?.x ?? 0, -60)
        XCTAssertEqual(path.last?.x, 40)
    }

    func testOverlappingRingsKeepBusiestLocationAndAllCounts() {
        let a = MapPoint(x: 0, y: 0)
        let groups = Spot.group([a, MapPoint(x: 1, y: 0), a, MapPoint(x: 10, y: 0)], side: 360)
        XCTAssertEqual(groups.map(\.count), [3, 1])
        XCTAssertEqual(groups.first?.point, a)
        XCTAssertEqual(month("2023-12-18"), "Dec 2023")
    }

    private struct Said: Decodable {
        let name: String, corner: Corner, recordsTotal: Int, now, count, freshness: String
    }

    /// The site writes these cases with its own functions (convex/nativeFreshness.test.ts).
    func testCountAndFreshnessSayWhatTheSiteSays() throws {
        let repo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let file = repo.appendingPathComponent("data/native-contract/freshness.json")
        let cases = try JSONDecoder().decode([Said].self, from: Data(contentsOf: file))
        XCTAssertGreaterThanOrEqual(cases.count, 10)
        let whole = ISO8601DateFormatter(), fraction = ISO8601DateFormatter()
        fraction.formatOptions.insert(.withFractionalSeconds)
        for said in cases {
            let now = try XCTUnwrap(whole.date(from: said.now) ?? fraction.date(from: said.now), said.name)
            XCTAssertEqual(said.corner.countLine(said.recordsTotal), said.count, said.name)
            XCTAssertEqual(said.corner.freshnessLine(now: now), said.freshness, said.name)
        }
    }

    func testFontRegistration() {
        for name in ["Saira-ExtraBold", "NunitoSans-Regular"] {
            XCTAssertNotNil(UIFont(name: name, size: 17), name)
        }
    }
}
