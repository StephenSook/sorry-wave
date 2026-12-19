import XCTest

final class JudgeFlowTests: XCTestCase {
    /// The server's reading of the test sentence at Halsted and Roosevelt, in the text line's words.
    private let west = "A car was turning left from the west on Roosevelt Rd."

    @MainActor
    func testTellAndReview() throws {
        let app = try reviewTestStory()
        let save = app.buttons["Save story"]
        agree(in: app)
        let choice = app.buttons[west]
        XCTAssertTrue(choice.waitForExistence(timeout: 8))
        choice.tap()
        capture("Confirmed")
        save.tap()
        XCTAssertTrue(app.staticTexts["Saved privately."].waitForExistence(timeout: 10))
        capture("Saved turn")
    }

    /// The app shows what it read and saves nothing until the person taps one reading.
    @MainActor
    func testSaveStaysOffUntilAReadingIsTapped() throws {
        let app = try reviewTestStory()
        let save = app.buttons["Save story"]
        agree(in: app)
        XCTAssertFalse(save.isEnabled, "Consent alone must not enable Save")
        let choice = app.buttons[west]
        XCTAssertTrue(choice.waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["A car was turning left from the east on Roosevelt Rd."].exists)
        XCTAssertFalse(save.isEnabled, "Showing the reading must not enable Save")
        choice.tap()
        XCTAssertTrue(save.isEnabled)
    }

    /// Opens the Chicago corner, types the TEST DATA sentence and reviews it.
    @MainActor
    private func reviewTestStory() throws -> XCUIApplication {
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
        XCTAssertFalse(app.buttons["Save story"].isEnabled)
        capture("Consent")
        return app
    }

    @MainActor
    private func agree(in app: XCUIApplication) {
        let consent = app.switches["I agree to save these words"]
        consent.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.5)).tap()
    }

    @MainActor
    private func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
