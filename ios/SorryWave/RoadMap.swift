import SwiftUI

struct MapPoint: Hashable {
    let x, y: Double

    // East and north in meters. The web stage extends 60 m each way.
    func project(_ side: Double) -> CGPoint {
        CGPoint(x: (60 + x) * side / 120, y: (60 - y) * side / 120)
    }
}

struct RoadMap: Decodable {
    struct Road: Decodable {
        let highway, oneway: String
        let points: [[Double]]

        var width: Double {
            let divided = oneway == "yes"
            switch highway {
            case "primary": return divided ? 11 : 20
            case "secondary": return divided ? 9 : 16
            case "tertiary": return divided ? 7 : 12
            default: return divided ? 5 : 9
            }
        }
    }

    let slug: String
    let radius_m: Double
    let roads: [Road]
    let legs: [Leg]

    // Continue only unjoined segments heading out of the map, as in extendLooseEnds.
    func extended(_ road: Road) -> [MapPoint] {
        let ends = roads.flatMap { [$0.points.first, $0.points.last].compactMap { $0 } }
        func beyond(_ end: MapPoint, _ before: MapPoint) -> MapPoint? {
            let dx = end.x - before.x, dy = end.y - before.y
            guard hypot(end.x, end.y) >= 30, dx * end.x + dy * end.y > 0,
                  ends.filter({ hypot($0[0] - end.x, $0[1] - end.y) <= 1 }).count == 1
            else { return nil }
            let reach = 120 / hypot(dx, dy)
            return MapPoint(x: end.x + dx * reach, y: end.y + dy * reach)
        }
        var points = road.points.map { MapPoint(x: $0[0], y: $0[1]) }
        guard points.count > 1 else { return points }
        if let tail = beyond(points[points.count - 1], points[points.count - 2]) { points.append(tail) }
        if let head = beyond(points[0], points[1]) { points.insert(head, at: 0) }
        return points
    }

    static func load(_ slug: String) -> Self? {
        guard let url = Bundle.main.url(forResource: slug, withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let map = try? JSONDecoder().decode(Self.self, from: data), map.slug == slug,
              map.radius_m > 0, !map.roads.isEmpty, !map.legs.isEmpty,
              map.roads.allSatisfy({ $0.points.count > 1 && $0.points.allSatisfy { $0.count == 2 } })
        else { return nil }
        return map
    }
}

struct Spot {
    let point: MapPoint
    var count: Int

    // Anchor overlapping marks on the busiest actual coordinate, never a midpoint.
    static func group(_ points: [MapPoint], side: Double) -> [Self] {
        let ordered = Dictionary(grouping: points, by: { $0 })
            .map { Spot(point: $0.key, count: $0.value.count) }
            .sorted { (-$0.count, $0.point.x, $0.point.y) < (-$1.count, $1.point.x, $1.point.y) }
        var spots = [Spot]()
        for spot in ordered {
            if let i = spots.firstIndex(where: {
                hypot($0.point.x - spot.point.x, $0.point.y - spot.point.y) * side / 120 < 7.65
            }) {
                spots[i].count += spot.count
            } else {
                spots.append(spot)
            }
        }
        return spots
    }
}

struct CornerMap: View {
    let map: RoadMap
    var records: [Crash] = []
    var thumbnail = false
    var receipt: Receipt?

    var body: some View {
        Canvas { context, size in
            let side = min(size.width, size.height)
            let scale = side / 120
            let center = CGPoint(x: side / 2, y: side / 2)
            let roads = map.roads.map { road in
                var path = Path()
                let points = map.extended(road).map { $0.project(side) }
                path.addLines(points)
                return (path, road.width * scale)
            }
            for (path, width) in roads {
                context.stroke(path, with: .color(.gray), lineWidth: width + 2)
            }
            for (path, width) in roads {
                context.stroke(path, with: .color(.night), lineWidth: width)
            }
            for (path, _) in roads {
                context.stroke(path, with: .color(.white.opacity(0.25)),
                               style: StrokeStyle(lineWidth: 1, dash: [4, 5]))
            }
            let radius = map.radius_m * scale
            let circle = CGRect(x: center.x - radius, y: center.y - radius,
                                width: 2 * radius, height: 2 * radius)
            context.stroke(Path(ellipseIn: circle), with: .color(.wave.opacity(0.85)),
                           style: StrokeStyle(lineWidth: 1, dash: thumbnail ? [] : [3, 4]))
            if thumbnail {
                context.fill(Path(ellipseIn: CGRect(x: center.x - 3, y: center.y - 3, width: 6, height: 6)),
                             with: .color(.wave))
                return
            }
            for leg in map.legs {
                var labelContext = context
                let label = leg.id.split(separator: "-").dropLast().joined(separator: " ").capitalized
                let a = leg.bearingDeg * .pi / 180
                let distance = min(48 * scale, side / 2 - CGFloat(label.count) * 3.1 - 5)
                labelContext.translateBy(x: center.x + sin(a) * distance, y: center.y - cos(a) * distance)
                let rotation = (leg.bearingDeg + 360).truncatingRemainder(dividingBy: 180) - 90
                labelContext.rotate(by: .degrees(rotation))
                let name = Text(label).font(.system(size: 10, weight: .medium)).foregroundColor(.white)
                labelContext.draw(name, at: .zero)
            }
            let spots = Spot.group(records.map { MapPoint(x: $0.x, y: $0.y) }, side: side)
            draw(spots, side: side, in: &context)
        }
        .aspectRatio(1, contentMode: .fit)
        .background(Color(red: 38/255, green: 43/255, blue: 56/255))
        .overlay {
            if let receipt, let arrow = StoryArrow(legs: map.legs, from: receipt.fromLeg, turn: receipt.movement) {
                Landing(arrow: arrow).id(receipt.accountId)
                    .accessibilityLabel("Story from \(arrow.approach.name) to \(arrow.exit.name)")
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: thumbnail ? 12 : 22))
        .accessibilityLabel("North-up map of \(map.slug), \(records.count) crashes drawn")
    }

    private func draw(_ spots: [Spot], side: Double, in context: inout GraphicsContext) {
        let centers = spots.map { $0.point.project(side) }
        var taken = centers.map { CGRect(x: $0.x - 4, y: $0.y - 4, width: 8, height: 8) }
        for box in taken {
            let mark = Path(ellipseIn: box.insetBy(dx: 0.8, dy: 0.8))
            context.fill(mark, with: .color(.night))
            context.stroke(mark, with: .color(.white), lineWidth: 1.25)
        }
        // Prefer the nearest free label position. A single ring means one crash.
        for (spot, point) in zip(spots, centers) where spot.count > 1 {
            let label = Text(String(spot.count)).font(.system(size: 11, weight: .bold)).foregroundColor(.white)
            let w = CGFloat(String(spot.count).count * 7 + 5)
            var box = CGRect.zero
            search: for ring in 0...14 {
                for direction in 0..<12 {
                    let angle = Double(direction) * .pi / 6
                    let x = point.x + cos(angle) * (w / 2 + 6 + Double(ring) * 4)
                    let y = point.y + sin(angle) * (13 + Double(ring) * 4)
                    let candidate = CGRect(x: x - w / 2, y: y - 7, width: w, height: 14)
                    if !taken.contains(where: { $0.intersects(candidate) }) {
                        box = candidate
                        break search
                    }
                }
            }
            if box.isEmpty { continue }
            taken.append(box)
            let target = CGPoint(x: box.midX, y: box.midY)
            if hypot(target.x - point.x, target.y - point.y) > 19 {
                var line = Path()
                line.move(to: point)
                line.addLine(to: target)
                context.stroke(line, with: .color(.white.opacity(0.7)), lineWidth: 0.8)
            }
            context.fill(Path(roundedRect: box, cornerRadius: 3), with: .color(.night))
            context.draw(label, at: target)
        }
    }
}

private struct Landing: View {
    let arrow: StoryArrow
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @State private var progress = 0.0

    var body: some View {
        GeometryReader { proxy in
            let path = arrow.path(side: proxy.size.width).trim(from: 0, to: progress)
            path.stroke(Color.night, style: StrokeStyle(lineWidth: 10, lineCap: .round))
            path.stroke(Color.wave, style: StrokeStyle(lineWidth: 5, lineCap: .round))
        }
        .onAppear { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.55)) { progress = 1 } }
    }
}
