import AVFAudio
import Foundation

enum VoiceError: Error { case microphone, unavailable, interrupted }

// Owned by one audio tap. AVAudioEngine delivers the tap's buffers serially.
// Only copied PCM bytes cross from the tap to the async sender.
final class PCMConverter: @unchecked Sendable {
    private let converter: AVAudioConverter
    private let output: AVAudioFormat

    init(input: AVAudioFormat) throws {
        guard input.sampleRate > 0, input.channelCount > 0,
              let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000,
                                         channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: input, to: format)
        else { throw VoiceError.microphone }
        output = format
        self.converter = converter
    }

    // convert(to:error:...) can request input more than once per output buffer.
    // The synchronous input callback consumes this one buffer at most once.
    private final class Input: @unchecked Sendable {
        var next: AVAudioPCMBuffer?
        init(_ buffer: AVAudioPCMBuffer?) { next = buffer }
    }

    func convert(_ buffer: AVAudioPCMBuffer?) throws -> Data {
        let draining = buffer == nil
        let capacity = AVAudioFrameCount(ceil(Double(buffer?.frameLength ?? 0) * 16000 / converter.inputFormat.sampleRate)) + 4096
        guard let pcm = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: capacity) else {
            throw VoiceError.microphone
        }
        let input = Input(buffer)
        var error: NSError?
        let status = converter.convert(to: pcm, error: &error) { _, state in
            guard let next = input.next else {
                state.pointee = draining ? .endOfStream : .noDataNow
                return nil
            }
            state.pointee = .haveData
            input.next = nil
            return next
        }
        guard status != .error, let samples = pcm.int16ChannelData?[0] else { throw VoiceError.microphone }
        return Data(bytes: samples, count: Int(pcm.frameLength) * 2)
    }

    func tap(_ sink: AsyncThrowingStream<Data, Error>.Continuation) -> AVAudioNodeTapBlock {
        { [self] buffer, _ in
            do {
                if case .dropped = sink.yield(try convert(buffer)) {
                    sink.finish(throwing: VoiceError.interrupted)
                }
            } catch { sink.finish(throwing: error) }
        }
    }
}

struct Packets {
    private var pending = Data()

    // 100 ms per packet, with the final packet padded to at least 50 ms.
    mutating func append(_ data: Data) -> [Data] {
        pending.append(data)
        var packets = [Data]()
        while pending.count >= 3200 {
            packets.append(pending.prefix(3200))
            pending.removeFirst(3200)
        }
        return packets
    }

    mutating func tail() -> Data? {
        guard !pending.isEmpty else { return nil }
        defer { pending = Data() }
        return pending + Data(count: max(0, 1600 - pending.count))
    }
}

@MainActor
final class Microphone {
    private let engine = AVAudioEngine()
    private let session = AVAudioSession.sharedInstance()
    private var resampler: PCMConverter?
    private var sink: AsyncThrowingStream<Data, Error>.Continuation?

    func capture() throws -> AsyncThrowingStream<Data, Error> {
        try session.setCategory(.record, mode: .measurement)
        try session.setActive(true)
        do {
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            let converter = try PCMConverter(input: format)
            let (stream, continuation) = AsyncThrowingStream<Data, Error>.makeStream(
                bufferingPolicy: .bufferingOldest(30))
            resampler = converter
            sink = continuation
            input.installTap(onBus: 0, bufferSize: 4096, format: format, block: converter.tap(continuation))
            try engine.start()
            return stream
        } catch {
            stop()
            throw error
        }
    }

    func stop() {
        if let sink {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            do {
                if let resampler, case .dropped = sink.yield(try resampler.convert(nil)) {
                    throw VoiceError.interrupted
                }
                sink.finish()
            } catch { sink.finish(throwing: error) }
            resampler = nil
            self.sink = nil
        }
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }
}
