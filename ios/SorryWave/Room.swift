import Combine
@preconcurrency import ConvexMobile
import CryptoKit
import Foundation
import Security

extension RoomKind {
    static var initial: Self {
        #if DEBUG
        .judge
        #else
        .public
        #endif
    }
}

enum Device {
    // A random installation identifier. Send only its SHA-256, as the web client does.
    static let keyHash: String = {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword, kSecAttrService: "com.stephensookra.sorrywave",
            kSecAttrAccount: "room-device"
        ]
        var result: CFTypeRef?
        var lookup = query
        lookup[kSecReturnData] = true
        let bytes: Data
        if SecItemCopyMatching(lookup as CFDictionary, &result) == errSecSuccess,
           let stored = result as? Data, stored.count == 32 {
            bytes = stored
        } else {
            bytes = Data((0..<32).map { _ in UInt8.random(in: .min ... .max) })
            var item = query
            item[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            item[kSecValueData] = bytes
            // A locked keychain leaves this identifier in memory for this run only.
            SecItemAdd(item as CFDictionary, nil)
        }
        let hex = bytes.map { String(format: "%02x", $0) }.joined()
        return SHA256.hash(data: Data(hex.utf8)).map { String(format: "%02x", $0) }.joined()
    }()
}

struct OpenRoom: Codable {
    let roomId: String
    let expiresAt: Double
}

struct PartialResult: Codable { let written: Bool }

struct CurrentRoom: Codable {
    struct Block: Codable {
        struct Landing: Codable {
            let accountId: String
            let matchCount: Int
            let stamp: Stamp
            let basis: Basis
            let held: Bool
        }
        let words: String
        let fromLeg: String?
        let movement: Turn?
        let progress: Double
        let engine: Engine
        let updatedAt: Double
        let clearGen: Int?
        let landed: Landing?
        let ended: String?
    }
    let _id, cornerSlug: String
    let kind: RoomKind
    let expiresAt: Double
    let expired: Bool
    let live: Block?

    func preview(for room: Room, engine: Engine) -> String? {
        guard _id == room.roomId, kind == room.kind, !expired, let live, live.ended == nil,
              live.landed == nil, live.engine == engine, live.progress == 1, !live.words.isEmpty
        else { return nil }
        return live.words
    }
}

struct Refusal: Decodable, Error {
    let code: String
    var options: [String]?

    static func read(_ error: Error) -> Self? {
        if let refusal = error as? Self { return refusal }
        guard case ClientError.ConvexError(let data) = error else { return nil }
        return try? JSONDecoder().decode(Self.self, from: Data(data.utf8))
    }

    var message: String {
        switch code {
        case "PICK_A_LEG", "READING_CHANGED": "Tap what happened again."
        case "NO_MOVEMENT", "SAY_WHICH_STREET", "NO_EXIT", "BAD_LEG":
            "Edit your story. Include the street and how the vehicle moved."
        case "SLOW_DOWN", "BUSY": "Please wait a few minutes and try again."
        case "PAUSED": "Saving is paused."
        case "EXPIRED", "NO_ROOM": "Review your story again to start a new room."
        default: "Could not confirm your story. Check your words and try again."
        }
    }
}

extension ConvexStore {
    func open(slug: String, kind: RoomKind) async throws -> Room {
        let hash = Device.keyHash
        let response: OpenRoom = try await client.mutation("rooms:open", with: [
            "cornerSlug": slug, "keyHash": hash, "kind": kind.rawValue
        ])
        return Room(roomId: response.roomId, keyHash: hash, kind: kind)
    }

    func stop(_ room: Room, cancel: Bool) async throws {
        try await client.mutation("rooms:stop", with: [
            "roomId": room.roomId, "keyHash": room.keyHash, "reason": cancel ? "CANCELLED" : "STOPPED"
        ])
    }

    // A fresh room per review prevents stale words from an earlier draft being approved.
    // No raw text goes into local persistence, and no account is written during preview.
    func review(_ text: String, in room: Room, engine: Engine) async throws -> Draft {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf16.count <= 4000 else { throw Refusal(code: "BAD_INPUT") }
        do {
            let push: PartialResult = try await client.mutation("rooms:pushPartial", with: [
                "roomId": room.roomId, "keyHash": room.keyHash, "words": text,
                "engine": engine.rawValue, "progress": Double(1)
            ])
            guard push.written else { throw Refusal(code: "BUSY") }
            let current = client.subscribe(to: "rooms:current", with: [
                "roomId": room.roomId, "keyHash": room.keyHash
            ], yielding: CurrentRoom?.self)
            .timeout(.seconds(10), scheduler: DispatchQueue.main,
                     customError: { .InternalError(msg: "Preview timed out") })
            for try await state in current.first().values {
                guard let kept = state?.preview(for: room, engine: engine) else { break }
                try await stop(room, cancel: false)
                return Draft(room: room, text: text, kept: kept, engine: engine)
            }
            throw Refusal(code: "NO_WORDS")
        } catch {
            try? await stop(room, cancel: true)
            throw error
        }
    }
}
