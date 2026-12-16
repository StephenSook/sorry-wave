import XCTest

final class JudgeFlowTests: XCTestCase {
    @MainActor
    func testTellAndReview() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-local-corner-tests"]
        app.launch()
        // Require the test-only marker before entering any test text.
        XCTAssertTrue(app.staticTexts["Local test"].waitForExistence(timeout: 12))
        let chicago = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Halsted'")).firstMatch
        XCTAssertTrue(chicago.waitForExistence(timeout: 8))
        chicago.tap()
        let tell = app.buttons["Tell in judge room"]
        XCTAssertTrue(tell.waitForExistence(timeout: 10))
        capture("Corner")
        tell.tap()
        let input = app.descendants(matching: .any)["Story input"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText("At 8:42 a car on Roosevelt turning left onto Halsted almost hit me.")
        app.buttons["Review words"].tap()
        XCTAssertTrue(app.staticTexts["Words to save"].waitForExistence(timeout: 10))
        let save = app.buttons["Save story"]
        XCTAssertFalse(save.isEnabled)
        capture("Consent")
        let consent = app.switches["I agree to save these words"]
        consent.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.5)).tap()
        save.tap()
        let approach = app.buttons.matching(NSPredicate(format: "label ENDSWITH '(W)'")).firstMatch
        XCTAssertTrue(approach.waitForExistence(timeout: 8))
        approach.tap()
        save.tap()
        XCTAssertTrue(app.staticTexts["Saved privately."].waitForExistence(timeout: 10))
        capture("Saved turn")
    }

    @MainActor
    private func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
