import Foundation

enum SourceKind: String, Codable { case dots, arrows }
enum RoomKind: String, Codable { case judge, `public` }
enum Engine: String, Codable { case voice, typed, tap, replay, thread }
enum Turn: String, Codable {
    case straight = "STRAIGHT", left = "LEFT", right = "RIGHT", uTurn = "U_TURN"
}
enum Maneuver: String, Codable {
    case straight = "STRAIGHT", left = "LEFT", right = "RIGHT", uTurn = "U_TURN"
    case stopped = "STOPPED", laneChange = "LANE_CHANGE", backing = "BACKING"
    case parked = "PARKED", other = "OTHER"
}
enum Basis: String, Codable { case records, neighbours }
enum Stamp: String, Codable { case match = "MATCH", first = "FIRST_HERE" }

struct CornerSummary: Codable, Identifiable {
    var id: String { slug }
    let slug, title, city: String
    let sourceKind: SourceKind
    let judgeDoor: Bool
    let windowStart, windowEnd: String
}

struct Leg: Codable, Identifiable {
    var id: String { legId }
    let legId, name: String
    let bearingDeg: Double
}

/// The daily refresh's dates on a corner; none on one it never reads (Georgia).
struct Refresh: Codable {
    struct Failure: Codable { let reason: String? }
    let checkedAt, changedAt: String?
    let failure: Failure?
}

struct Corner: Codable {
    let _id: String
    let _creationTime: Double
    let slug, title, city: String
    let sourceKind: SourceKind
    let radiusM: Double
    let legs: [Leg]
    let eraNotes: String?
    let snapshotSha256: String
    let retrievedAt: String?
    let refresh: Refresh?
    let windowStart, windowEnd: String
    let attribution: [String]
    let judgeDoor: Bool
}

struct Crash: Codable {
    struct Vehicle: Codable {
        let leg: String?
        let maneuver: Maneuver
        let onRed: Bool?
    }

    let _id, date: String
    let x, y: Double
    let collisionType: String?
    // Dots omit all three fields. An arrows row can have a null pedBike flag.
    let vehicles: [Vehicle]?
    let movementKey: String?
    let pedBike: Bool?
}

struct Pile: Codable {
    let corner: Corner
    let records: [Crash]
    let rowsHidden: Bool
}

struct Live: Codable {
    // The slug-only subscription never requests the optional room block.
    let recordsTotal, neighboursPublic: Int
    let byMovement: [String: Int]
}

/// The server's reading before a save (accounts:reading): one sentence per approach the words
/// allow, in the words a text reply uses, or the parser's refusal code.
struct Reading: Decodable {
    struct Choice: Decodable, Hashable {
        let fromLeg, line: String
    }
    let kind: String
    let movement: Turn?
    let choices: [Choice]?
    let code: String?
}

struct Receipt: Codable {
    let accountId, fromLeg: String
    let movement: Turn
    let matchCount: Int
    let stamp: Stamp
    let basis: Basis
    let held: Bool
}

struct Story: Codable, Identifiable {
    enum Seat: String, Codable { case walker, cyclist, driver }
    enum Party: String, Codable { case walker, cyclist, vehicle }
    var id: String { accountId }
    let accountId: String
    let seat: Seat
    let otherParty: Party?
    let monthBucket: String
    let engine: Engine
}

extension String {
    /// Screen readers say the "x" in a corner name as a letter. Shown text keeps the stored title.
    var spokenCornerTitle: String { replacingOccurrences(of: " x ", with: " and ") }
}
