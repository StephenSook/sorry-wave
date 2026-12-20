import Combine
@preconcurrency import ConvexMobile
import Foundation

struct Room {
    let roomId, keyHash: String
    let kind: RoomKind
}

struct Draft: Identifiable {
    let id = UUID()
    let room: Room
    let text, kept: String
    let engine: Engine
}

struct Consent: Codable, ConvexEncodable {
    let publicCorner: Bool
    let storeWords: Bool
    let trainingDisclosed: Bool

    init(publish: Bool) {
        publicCorner = publish
        storeWords = true
        trainingDisclosed = false
    }
}

@MainActor
final class ConvexStore {
    let client: ConvexClient
    let saves = Saves()

    init(url: String = Deployment.url) {
        client = ConvexClient(deploymentUrl: url)
    }

    func list() -> AnyPublisher<[CornerSummary], ClientError> {
        client.subscribe(to: "corners:list")
    }

    func corner(_ slug: String) -> AnyPublisher<(Pile?, Live?), ClientError> {
        let pile = client.subscribe(to: "corners:pile", with: ["slug": slug], yielding: Pile?.self)
        let live = client.subscribe(to: "corners:live", with: ["slug": slug], yielding: Live?.self)
        return pile.combineLatest(live).eraseToAnyPublisher()
    }

    func matches(slug: String, receipt: Receipt, kind: RoomKind) -> AnyPublisher<[Story]?, ClientError> {
        client.subscribe(to: "accounts:matches", with: [
            "cornerSlug": slug, "fromLeg": receipt.fromLeg,
            "movement": receipt.movement.rawValue, "pile": kind.rawValue
        ])
    }

    /// What the server reads in the words at this corner. A query: it stores nothing.
    func reading(slug: String, text: String) async throws -> Reading {
        let read = client.subscribe(to: "accounts:reading", with: [
            "cornerSlug": slug, "text": text
        ], yielding: Reading.self)
        .timeout(.seconds(10), scheduler: DispatchQueue.main,
                 customError: { .InternalError(msg: "Reading timed out") })
        for try await value in read.first().values { return value }
        throw Refusal(code: "NO_WORDS")
    }

    func add(_ draft: Draft, fromLeg: String, movement: Turn, publish: Bool) async throws -> Receipt {
        try await client.mutation("accounts:add", with: Self.addArgs(
            draft, fromLeg: fromLeg, movement: movement, publish: publish))
    }

    /// A save the person confirmed: the leg and turn of the reading they tapped, and
    /// clientVersion 1, so the server refuses a save without them. The server reads the words
    /// again, and its reading wins (READING_CHANGED). Omitting words asks accounts.add to
    /// perform exactly the same single scrub as rooms.pushPartial. Passing the preview as an
    /// edit would scrub it a second time.
    nonisolated static func addArgs(
        _ draft: Draft, fromLeg: String, movement: Turn, publish: Bool
    ) -> [String: ConvexEncodable?] {
        [
            "roomId": draft.room.roomId, "keyHash": draft.room.keyHash,
            "text": draft.text, "engine": draft.engine.rawValue, "consent": Consent(publish: publish),
            "fromLeg": fromLeg, "movement": movement.rawValue, "clientVersion": Double(1)
        ]
    }

    /// accounts:removeMine proves ownership with the device key hash alone.
    nonisolated static func takeBackArgs(accountId: String, keyHash: String) -> [String: String] {
        ["accountId": accountId, "keyHash": keyHash]
    }

    func takeBack(_ receipt: Receipt) async throws -> Bool {
        var args: [String: ConvexEncodable?] = [:]
        for (key, value) in Self.takeBackArgs(accountId: receipt.accountId, keyHash: Device.keyHash) {
            args[key] = value
        }
        let result: Removed = try await client.mutation("accounts:removeMine", with: args)
        return result.removed
    }
}

struct Removed: Decodable { let removed: Bool }
