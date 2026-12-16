import XCTest
@testable import SorryWave

final class BundleTests: XCTestCase {
    func testRoadFilesAndDeployment() throws {
        let app = Bundle.main
        XCTAssertEqual(app.bundleIdentifier, "com.stephensookra.sorrywave")
        XCTAssertTrue(Deployment.url.hasPrefix("https://"))
        for slug in ["ga-chastain-frey", "ga-frey-skipspann", "chi-halsted-roosevelt", "nyc-atlantic-flatbush"] {
            XCTAssertNotNil(app.url(forResource: slug, withExtension: "json"), slug)
        }
    }
}
