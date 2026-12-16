import AVFAudio
@preconcurrency import ConvexMobile
import Foundation
import Observation

struct Mint: Decodable {
    let ok: Bool
    let token, model, reason: String?
    let expiresInSeconds, maxSessionSeconds, retryAfterMs: Int?

    func endpoint(streets: [String]) throws -> URL {
        guard ok, let token, !token.isEmpty, let model, !model.isEmpty,
              var url = URLComponents(string: "wss://streaming.assemblyai.com/v3/ws")
        else { throw VoiceError.unavailable }
        url.queryItems = [
            URLQueryItem(name: "token", value: token),
            URLQueryItem(name: "speech_model", value: model),
            URLQueryItem(name: "sample_rate", value: "16000"),
            URLQueryItem(name: "encoding", value: "pcm_s16le"),
            URLQueryItem(name: "keyterms_prompt", value: String(decoding: try JSONEncoder().encode(streets), as: UTF8.self))
        ]
        url.percentEncodedQuery = url.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let endpoint = url.url else { throw VoiceError.unavailable }
        return endpoint
    }
}

struct StreamEvent: Decodable {
    struct Configuration: Decodable { let model: String? }
    let type: String
    let configuration: Configuration?
    let turn_order: Int?
    let transcript: String?
    let end_of_turn: Bool?
}

struct Transcript {
    private var turns: [Int: StreamEvent] = [:]

    mutating func accept(_ event: StreamEvent) {
        guard event.type == "Turn", let order = event.turn_order,
              event.transcript != nil, turns[order]?.end_of_turn != true else { return }
        turns[order] = event
    }

    private func text(finalOnly: Bool) -> String {
        turns.keys.sorted().compactMap { key in
            guard let turn = turns[key], !finalOnly || turn.end_of_turn == true else { return nil }
            return turn.transcript
        }.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var words: String { text(finalOnly: false) }
    var final: String { text(finalOnly: true) }
}

@MainActor
@Observable
final class Voice {
    enum Phase { case idle, connecting, recording, finishing }
    private(set) var phase = Phase.idle
    private(set) var words = ""
    private(set) var issue: String?
    private var microphone: Microphone?
    private var socket: URLSessionWebSocketTask?
    private var sender: Task<Void, Never>?
    private var receiver: Task<Void, Never>?
    private var timer: Task<Void, Never>?
    private var room: Room?
    private let session = URLSession(configuration: .ephemeral)

    func start(store: ConvexStore, corner: Corner, kind: RoomKind) {
        guard phase == .idle else { return }
        phase = .connecting
        words = ""
        issue = nil
        receiver = Task {
            do {
                let allowed = await AVAudioApplication.requestRecordPermission()
                try Task.checkCancellation()
                guard allowed else { throw VoiceError.microphone }
                timeout(12)
                let opened = try await store.open(slug: corner.slug, kind: kind)
                try Task.checkCancellation()
                room = opened
                let mint: Mint = try await store.client.action("speech:mintToken", with: [
                    "keyHash": opened.keyHash, "roomId": opened.roomId
                ])
                try Task.checkCancellation()
                let terms = Array(Set(corner.legs.map(\.name))).sorted()
                let connection = session.webSocketTask(with: try mint.endpoint(streets: terms))
                socket = connection
                connection.resume()
                try await receive(connection, mint: mint)
            } catch {
                guard !Task.isCancelled else { return }
                fail(error)
            }
        }
    }

    private func receive(_ connection: URLSessionWebSocketTask, mint: Mint) async throws {
        var transcript = Transcript()
        while !Task.isCancelled {
            let packet = try await connection.receive()
            try Task.checkCancellation()
            let bytes: Data
            switch packet {
            case .data(let data): bytes = data
            case .string(let text): bytes = Data(text.utf8)
            @unknown default: throw VoiceError.interrupted
            }
            let event = try JSONDecoder().decode(StreamEvent.self, from: bytes)
            switch event.type {
            case "Begin":
                guard phase == .connecting else { throw VoiceError.interrupted }
                if let model = event.configuration?.model, model != mint.model { throw VoiceError.unavailable }
                let mic = Microphone()
                microphone = mic
                let audio = try mic.capture()
                phase = .recording
                timeout(max(1, (mint.maxSessionSeconds ?? 180) - 5))
                sender = Task {
                    do {
                        var packets = Packets()
                        for try await samples in audio {
                            for packet in packets.append(samples) {
                                try Task.checkCancellation()
                                try await connection.send(.data(packet))
                            }
                        }
                        try Task.checkCancellation()
                        if let tail = packets.tail() { try await connection.send(.data(tail)) }
                        try await connection.send(.string(#"{"type":"Terminate"}"#))
                    } catch {
                        if !Task.isCancelled { fail(error) }
                    }
                }
            case "Turn":
                transcript.accept(event)
                words = transcript.words
            case "Termination":
                words = transcript.final
                if words.isEmpty { issue = "No final words. Try again or type." }
                cancel()
                return
            case "Error": throw VoiceError.unavailable
            default: break
            }
        }
    }

    func stop() {
        guard phase == .recording else { return }
        phase = .finishing
        microphone?.stop()
        microphone = nil
        // Drain queued PCM and keep receiving until the server confirms Termination.
        timeout(5)
    }

    private func timeout(_ seconds: Int) {
        timer?.cancel()
        timer = Task {
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            if phase == .recording { stop() } else { fail(VoiceError.interrupted) }
        }
    }

    private func fail(_ error: Error) {
        issue = error as? VoiceError == .microphone
            ? "Microphone unavailable. Type your story instead."
            : "Voice stopped. Check the words or type your story."
        cancel()
    }

    func cancel() {
        receiver?.cancel()
        sender?.cancel()
        timer?.cancel()
        microphone?.stop()
        socket?.cancel(with: .goingAway, reason: nil)
        receiver = nil
        sender = nil
        timer = nil
        microphone = nil
        socket = nil
        phase = .idle
    }

    func takeRoom() -> Room? {
        defer { room = nil }
        return room
    }
}
