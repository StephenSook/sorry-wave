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

    func add(_ draft: Draft, fromLeg: String?, publish: Bool) async throws -> Receipt {
        // Omitting words asks accounts.add to perform exactly the same single scrub as
        // rooms.pushPartial. Passing the preview as an edit would scrub it a second time.
        var args: [String: ConvexEncodable?] = [
            "roomId": draft.room.roomId, "keyHash": draft.room.keyHash,
            "text": draft.text, "engine": draft.engine.rawValue, "consent": Consent(publish: publish)
        ]
        if let fromLeg { args["fromLeg"] = fromLeg }
        return try await client.mutation("accounts:add", with: args)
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
