import AVFAudio
import XCTest
@testable import SorryWave

final class VoiceTests: XCTestCase {
    func testConversionAndPacketSize() throws {
        let input = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2))
        let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: input, frameCapacity: 4800))
        buffer.frameLength = 4800
        for c in 0..<2 {
            for i in 0..<4800 { buffer.floatChannelData?[c][i] = 0.25 }
        }
        let pcm = try PCMConverter(input: input)
        var data = Data()
        for _ in 0..<10 { data.append(try pcm.convert(buffer)) }
        data.append(try pcm.convert(nil))
        XCTAssertEqual(data.count, 16000 * MemoryLayout<Int16>.size)
        XCTAssertTrue(data.contains { $0 != 0 })
        var packets = Packets()
        XCTAssertTrue(packets.append(Data(count: 3000)).isEmpty)
        XCTAssertEqual(packets.append(Data(count: 300)).map(\.count), [3200])
        XCTAssertEqual(packets.tail()?.count, 1600)
        XCTAssertNil(packets.tail())
    }

    func testTurnsReplacePartialAndRespectFinal() throws {
        var turns = Transcript()
        for event in [
            #"{"type":"Turn","turn_order":1,"transcript":"right","end_of_turn":false}"#,
            #"{"type":"Turn","turn_order":0,"transcript":"car","end_of_turn":true}"#,
            #"{"type":"Turn","turn_order":1,"transcript":"left","end_of_turn":true}"#,
            #"{"type":"Turn","turn_order":1,"transcript":"late","end_of_turn":false}"#
        ] {
            turns.accept(try JSONDecoder().decode(StreamEvent.self, from: Data(event.utf8)))
        }
        XCTAssertEqual(turns.words, "car left")
        XCTAssertEqual(turns.final, "car left")
    }

    func testTokenAndRefusal() throws {
        let mint = try JSONDecoder().decode(Mint.self, from: Data("""
        {"ok":true,"token":"test+only","model":"test-model","expiresInSeconds":60,"maxSessionSeconds":180}
        """.utf8))
        let url = try mint.endpoint(streets: ["Frey Road"])
        XCTAssertEqual(url.host, "streaming.assemblyai.com")
        XCTAssertEqual(url.path, "/v3/ws")
        XCTAssertTrue(url.absoluteString.contains("test%2Bonly"))
        XCTAssertTrue(url.absoluteString.contains("speech_model=test-model"))
        let refused = try JSONDecoder().decode(Mint.self, from: Data(#"{"ok":false,"reason":"PAUSED"}"#.utf8))
        XCTAssertThrowsError(try refused.endpoint(streets: []))
    }
}
