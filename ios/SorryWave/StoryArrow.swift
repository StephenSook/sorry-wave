import SwiftUI

// The receipt supplies the approach and turn. Match the kernel's reciprocal
// straightest-neighbor rule in tenths of a degree before choosing a turn exit.
struct StoryArrow {
    let approach, exit: Leg

    init?(legs: [Leg], from: String, turn: Turn) {
        guard let start = legs.first(where: { $0.id == from }) else { return nil }
        approach = start
        if turn == .uTurn { exit = start; return }
        func delta(_ a: Leg, _ b: Leg) -> Int {
            let d = Int((b.bearingDeg * 10).rounded()) - Int((a.bearingDeg * 10).rounded())
            return (d + 7200) % 3600 - 1800
        }
        func straight(_ a: Leg) -> String? {
            let ranked = legs.filter { $0.id != a.id }.sorted { abs(delta(a, $0)) < abs(delta(a, $1)) }
            guard let first = ranked.first, abs(delta(a, first)) <= 450,
                  ranked.count == 1 || abs(delta(a, ranked[1])) > abs(delta(a, first)) else { return nil }
            return first.id
        }
        let options = legs.filter { end in
            guard start.id != end.id else { return false }
            let d = delta(start, end)
            if d == 0 || (straight(start) == end.id && straight(end) == start.id) { return turn == .straight }
            return d > 0 ? turn == .right : turn == .left
        }
        let target = turn == .straight ? 0 : (turn == .right ? 900 : -900)
        guard let end = options.min(by: { abs(delta(start, $0) - target) < abs(delta(start, $1) - target) })
        else { return nil }
        exit = end
    }

    func path(side: Double) -> Path {
        func lane(_ leg: Leg, _ offset: Double) -> CGPoint {
            let a = leg.bearingDeg * .pi / 180
            return MapPoint(x: 30 * sin(a) + offset * cos(a),
                            y: 30 * cos(a) - offset * sin(a)).project(side)
        }
        let end = lane(exit, 3)
        let control = CGPoint(x: side / 2, y: side / 2)
        var line = Path()
        line.move(to: lane(approach, -3))
        line.addQuadCurve(to: end, control: control)
        let angle = atan2(end.y - control.y, end.x - control.x)
        for a in [angle - 0.55, angle + 0.55] {
            line.move(to: end)
            line.addLine(to: CGPoint(x: end.x - 14 * cos(a), y: end.y - 14 * sin(a)))
        }
        return line
    }
}
