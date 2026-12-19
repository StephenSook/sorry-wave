import Combine
import XCTest
@testable import SorryWave

// Only the separate local scheme writes test data. Never point it at a hosted deployment.
final class LocalTests: XCTestCase {
    @MainActor
    func testJudgePreviewAndPublishedWords() async throws {
        let store = ConvexStore(url: "http://127.0.0.1:3210")
        let slug = "chi-halsted-roosevelt"
        func count() async throws -> Int {
            for try await (_, live) in store.corner(slug).first().values {
                return try XCTUnwrap(live).neighboursPublic
            }
            throw Refusal(code: "NO_CORNER")
        }
        let before = try await count()
        let room = try await store.open(slug: slug, kind: .judge)
        let text = "At 8:42 a car on Roosevelt turning left onto Halsted almost hit me."
        let draft = try await store.review(text, in: room, engine: .typed)
        XCTAssertFalse(draft.kept.contains("8:42"))
        XCTAssertTrue(draft.kept.contains("Roosevelt"))
        let reading = try await store.reading(slug: slug, text: text)
        XCTAssertEqual(reading.movement, .left)
        XCTAssertEqual(reading.choices?.map(\.line), [
            "A car was turning left from the east on Roosevelt Rd.",
            "A car was turning left from the west on Roosevelt Rd."
        ])
        // The server reads the words again on save, and its reading wins.
        do {
            _ = try await store.add(draft, fromLeg: "roosevelt-w", movement: .right, publish: true)
            XCTFail("A turn the words do not read must be refused")
        } catch {
            XCTAssertEqual(try XCTUnwrap(Refusal.read(error)).code, "READING_CHANGED")
        }
        let receipt = try await store.add(draft, fromLeg: "roosevelt-w", movement: .left, publish: true)
        XCTAssertFalse(receipt.held)
        XCTAssertEqual(receipt.movement, .left)
        let after = try await count()
        XCTAssertEqual(before, after)
        // The scheduled clerk publishes the story a moment after the save: ask again for up to 10 s.
        for _ in 0..<20 {
            for try await list in store.matches(slug: slug, receipt: receipt, kind: .judge).first().values {
                guard let saved = list?.first(where: { $0.accountId == receipt.accountId }) else { break }
                // Nobody's words are public: the story comes back with its month, not its words.
                XCTAssertNotNil(saved.monthBucket.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression))
                return
            }
            try await Task.sleep(for: .milliseconds(500))
        }
        XCTFail("Missing live story")
    }
}
