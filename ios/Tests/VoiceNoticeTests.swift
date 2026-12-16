import XCTest
@testable import SorryWave

final class VoiceNoticeTests: XCTestCase {
    func testMapsCloudDeploymentWithOrWithoutTrailingSlash() {
        let deployment = "https://moonlit-salmon-276.convex.cloud"
        let expected = "https://moonlit-salmon-276.convex.site/about#words"
        XCTAssertEqual(VoiceNotice.wordsPage(deployment: deployment)?.absoluteString, expected)
        XCTAssertEqual(VoiceNotice.wordsPage(deployment: deployment + "/")?.absoluteString, expected)
    }

    func testRejectsOtherOriginsAndPaths() {
        XCTAssertNil(VoiceNotice.wordsPage(deployment: "http://127.0.0.1:3210"))
        XCTAssertNil(VoiceNotice.wordsPage(deployment: "https://example.com"))
        XCTAssertNil(VoiceNotice.wordsPage(deployment: "http://demo.convex.cloud"))
        XCTAssertNil(VoiceNotice.wordsPage(deployment: "https://Demo.convex.cloud"))
        XCTAssertNil(VoiceNotice.wordsPage(deployment: "https://demo.convex.cloud/about"))
        XCTAssertNil(VoiceNotice.wordsPage(deployment: "https://demo.convex.cloud.example.com"))
    }

    func testMatchesWebNotice() {
        XCTAssertEqual(VoiceNotice.line, "Your voice goes to AssemblyAI to become words.")
    }
}
