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
        do {
            _ = try await store.add(draft, fromLeg: nil, publish: true)
            XCTFail("An ambiguous approach must be refused")
        } catch {
            let refusal = try XCTUnwrap(Refusal.read(error))
            XCTAssertEqual(refusal.code, "PICK_A_LEG")
            XCTAssertTrue(refusal.options?.contains("roosevelt-w") == true)
        }
        let receipt = try await store.add(draft, fromLeg: "roosevelt-w", publish: true)
        XCTAssertFalse(receipt.held)
        XCTAssertEqual(receipt.movement, .left)
        let after = try await count()
        XCTAssertEqual(before, after)
        let matches = store.matches(slug: slug, receipt: receipt, kind: .judge)
        for try await list in matches.first().values {
            let saved = try XCTUnwrap(list?.first { $0.accountId == receipt.accountId })
            // Nobody's words are public: the story comes back with its month, not its words.
            XCTAssertNotNil(saved.monthBucket.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression))
            return
        }
        XCTFail("Missing live story")
    }
}
