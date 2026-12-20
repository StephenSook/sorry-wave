import SwiftUI
import Combine

extension Color {
    static let night = Color(red: 7/255, green: 9/255, blue: 18/255)
    static let wave = Color(red: 1, green: 210/255, blue: 31/255)
    static let panel = Color(red: 16/255, green: 19/255, blue: 28/255)
}

extension Font {
    static let bodyText = Font.custom("NunitoSans-Regular", size: 17, relativeTo: .body)
    static func display(_ size: CGFloat) -> Font {
        .custom("Saira-ExtraBold", size: size, relativeTo: .title2)
    }
}

func month(_ iso: String) -> String {
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    guard let n = Int(iso.dropFirst(5).prefix(2)), (1...12).contains(n) else { return iso }
    return "\(months[n - 1]) \(iso.prefix(4))"
}

// The two lines about a corner's count, in the site's words and by its rules
// (src/components/count.ts and freshness.ts). data/native-contract/freshness.json holds both to them.

private func instant(_ iso: String?) -> Date? {
    guard let iso else { return nil }
    let whole = ISO8601DateFormatter(), fraction = ISO8601DateFormatter()
    fraction.formatOptions.insert(.withFractionalSeconds)
    return whole.date(from: iso) ?? fraction.date(from: iso)
}

/// The UTC calendar day, as 2026-12-16.
private func utcDay(_ date: Date) -> String {
    let format = ISO8601DateFormatter()
    format.formatOptions = .withFullDate
    return format.string(from: date)
}

extension Corner {
    /// When the count was on file: the latest of the bake, the last good check and the last change.
    private var asOf: Date? {
        [retrievedAt, refresh?.checkedAt, refresh?.changedAt].compactMap { instant($0) }.max()
    }

    func countLine(_ count: Int) -> String {
        var day = ""
        if let asOf {
            let iso = utcDay(asOf), name = month(iso).prefix(3)
            day = " as of \(name) \(Int(iso.suffix(2)) ?? 0), \(iso.prefix(4)),"
        }
        let noun = count == 1 ? "crash" : "crashes"
        return "\(count) \(noun) on file\(day) within \(Int(radiusM)) m, \(month(windowStart)) to \(month(windowEnd))."
    }

    /// Georgia is updated by hand and never stale. A city is fresh for 48 hours after a good check.
    func freshnessLine(now: Date) -> String {
        if slug.hasPrefix("ga-") {
            let downloaded = instant(retrievedAt).map { ", downloaded \(utcDay($0))" } ?? ""
            return "Georgia DOT crash data through \(windowEnd)\(downloaded). Updated by hand."
        }
        // Whole milliseconds, as the server writes them and the site compares them.
        if let checked = instant(refresh?.checkedAt),
           (now.timeIntervalSince(checked) * 1000).rounded() <= 48 * 3_600_000 {
            return "Crash records through \(windowEnd). Checked \(utcDay(checked))."
        }
        let stale = asOf.map { "Not updated since \(utcDay($0))." } ?? "Not updated yet."
        return [stale, refresh?.failure?.reason].compactMap { $0 }.joined(separator: " ")
    }
}

private struct Loading: View {
    let failed: Bool
    let retry: () -> Void
    @State private var late = false

    var body: some View {
        VStack(spacing: 14) {
            if failed || late {
                Text("Could not load corner data.")
                Button("Retry", action: retry)
            } else {
                ProgressView("Loading corners")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            try? await Task.sleep(for: .seconds(12))
            if !Task.isCancelled { late = true }
        }
    }
}

struct CornerList: View {
    @Bindable private var router = CornerRouter.shared
    @State private var store = ConvexStore()
    @State private var judge = RoomKind.initial == .judge
    @State private var corners: [CornerSummary]?
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Label("SORRY WAVE", systemImage: "waveform")
                        .font(.display(20)).foregroundStyle(Color.wave)
                    #if DEBUG
                    if Deployment.url == "http://127.0.0.1:3210" { Text("Local test") }
                    #endif
                    Text("Pick a corner").font(.display(38))
                    if let corners, !corners.isEmpty {
                        ForEach(corners) { corner in
                            Button {
                                router.open(corner.slug)
                            } label: {
                                HStack(spacing: 14) {
                                    if let map = RoadMap.load(corner.slug) {
                                        CornerMap(map: map, thumbnail: true)
                                            .frame(width: 82, height: 82).accessibilityHidden(true)
                                    }
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(corner.city).font(.subheadline).foregroundStyle(Color.wave)
                                        Text(corner.title.replacingOccurrences(of: " x ", with: " & ")).accessibilityLabel(corner.title.spokenCornerTitle)
                                            .font(.display(20)).fixedSize(horizontal: false, vertical: true)
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: "chevron.right").foregroundStyle(.secondary)
                                }
                                .padding(12)
                                .background(Color.panel, in: RoundedRectangle(cornerRadius: 18))
                            }
                            .buttonStyle(.plain)
                        }
                        Toggle("Judge room", isOn: $judge)
                        Text("© OpenStreetMap contributors, ODbL").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Loading(failed: failed || corners != nil) { attempt += 1 }.id(attempt)
                    }
                    // Shown even when the corners cannot load, so privacy and support are always one tap away.
                    HStack(spacing: 20) {
                        if let privacy = VoiceNotice.sitePage("privacy", deployment: Deployment.url) {
                            Link("Privacy", destination: privacy)
                        }
                        if let support = VoiceNotice.sitePage("support", deployment: Deployment.url) {
                            Link("Support", destination: support)
                        }
                    }
                    .font(.footnote)
                }
                .frame(maxWidth: 580, alignment: .leading)
                .padding(20)
            }
            .background(Color.night.ignoresSafeArea())
            .navigationDestination(item: $router.page) { page in
                CornerScreen(store: store, page: page, kind: judge ? .judge : .public)
                    .id(page.slug)
            }
            .task(id: attempt) {
                failed = false
                do {
                    for try await list in store.list().values {
                        corners = list.sorted {
                            ($0.slug.hasPrefix("ga-") ? 0 : 1, $0.slug) < ($1.slug.hasPrefix("ga-") ? 0 : 1, $1.slug)
                        }
                    }
                } catch {
                    guard !Task.isCancelled else { return }
                    corners = nil
                    failed = true
                }
            }
        }
    }
}

struct CornerScreen: View {
    let store: ConvexStore
    @Bindable var page: CornerPage
    let kind: RoomKind
    @State private var data: (Pile, Live)?
    @State private var failed = false
    @State private var attempt = 0
    private var place: Saves.Place { .init(slug: page.slug, kind: kind) }
    private var stories: [SavedStory] { store.saves.stories[place] ?? [] }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let (pile, live) = data {
                    let corner = pile.corner
                    Text(corner.title.replacingOccurrences(of: " x ", with: " & ")).accessibilityLabel(corner.title.spokenCornerTitle)
                        .font(.display(29)).fixedSize(horizontal: false, vertical: true)
                    Text(corner.countLine(live.recordsTotal))
                    Text(corner.freshnessLine(now: .now)).font(.footnote).foregroundStyle(.secondary)
                    Label("\(live.neighboursPublic) \(live.neighboursPublic == 1 ? "neighbor" : "neighbors")",
                          systemImage: "person.2.fill")
                        .foregroundStyle(Color.wave).font(.display(18))
                        .accessibilityAddTraits(.updatesFrequently)
                    if let map = RoadMap.load(page.slug) {
                        CornerMap(map: map, records: pile.rowsHidden ? [] : pile.records,
                                  receipt: stories.first?.receipt)
                    } else {
                        Text("Street map unavailable.")
                    }
                    Text(pile.rowsHidden ? "Counted, not drawn on this map." : "Each mark is a spot. The number is crashes on file there.")
                        .font(.footnote)
                } else {
                    Loading(failed: failed) { attempt += 1 }.id(attempt)
                }
                // Outside the corner data: a story can be taken back even when the corner cannot load.
                if let note = store.saves.note(at: place) { Text(note).foregroundStyle(Color.wave) }
                ForEach(stories, id: \.receipt.accountId) { saved in
                    StoryResult(store: store, slug: page.slug, kind: kind, saved: saved) {
                        store.saves.takenBack(saved.receipt, at: place)
                    }
                }
                if let corner = data?.0.corner {
                    let osm = "© OpenStreetMap contributors, ODbL"
                    let lines = corner.attribution + (corner.attribution.contains(osm) ? [] : [osm])
                    ForEach(lines.indices, id: \.self) { index in
                        Text(verbatim: lines[index]).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .frame(maxWidth: 580, alignment: .leading)
            .padding(.horizontal, 20).padding(.bottom)
        }
        .background(Color.night.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) {
            if let (pile, _) = data {
                Button { page.telling = TellSession(focusInput: false) } label: {
                    Label(kind == .judge ? "Tell in judge room" : "Tell your story", systemImage: "plus.bubble.fill")
                        .frame(maxWidth: 540).padding(.vertical, 5)
                }
                .buttonStyle(.borderedProminent).foregroundStyle(Color.night).font(.display(18))
                .padding().background(.ultraThinMaterial)
                .sheet(item: $page.telling) { session in
                    TellSheet(store: store, corner: pile.corner, kind: kind, session: session) {
                        if page.telling === session { page.telling = nil }
                    }
                }
            }
        }
        .navigationTitle(data?.0.corner.city ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: attempt) {
            failed = false
            do {
                for try await (pile, live) in store.corner(page.slug).values {
                    if let pile, let live {
                        data = (pile, live)
                    } else {
                        data = nil
                        failed = true
                    }
                }
            } catch {
                guard !Task.isCancelled else { return }
                data = nil
                failed = true
            }
        }
    }
}
