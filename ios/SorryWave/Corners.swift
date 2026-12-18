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
    @State private var saved: SavedStory?
    @State private var data: (Pile, Live)?
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let (pile, live) = data {
                    let corner = pile.corner
                    Text(corner.title.replacingOccurrences(of: " x ", with: " & ")).accessibilityLabel(corner.title.spokenCornerTitle)
                        .font(.display(29)).fixedSize(horizontal: false, vertical: true)
                    Text("\(live.recordsTotal) \(live.recordsTotal == 1 ? "crash" : "crashes") on file within \(Int(corner.radiusM)) m, \(month(corner.windowStart)) to \(month(corner.windowEnd)).")
                    Label("\(live.neighboursPublic) \(live.neighboursPublic == 1 ? "neighbor" : "neighbors")",
                          systemImage: "person.2.fill")
                        .foregroundStyle(Color.wave).font(.display(18))
                        .accessibilityAddTraits(.updatesFrequently)
                    if let map = RoadMap.load(page.slug) {
                        CornerMap(map: map, records: pile.rowsHidden ? [] : pile.records,
                                  receipt: saved?.receipt)
                    } else {
                        Text("Street map unavailable.")
                    }
                    Text(pile.rowsHidden ? "Counted, not drawn on this map." : "Each mark is a spot. The number is crashes on file there.")
                        .font(.footnote)
                    if let saved {
                        StoryResult(store: store, slug: page.slug, kind: kind, saved: saved) { self.saved = nil }
                            .id(saved.receipt.accountId)
                    }
                    let osm = "© OpenStreetMap contributors, ODbL"
                    let lines = corner.attribution + (corner.attribution.contains(osm) ? [] : [osm])
                    ForEach(lines.indices, id: \.self) { index in
                        Text(verbatim: lines[index]).font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    Loading(failed: failed) { attempt += 1 }.id(attempt)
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
                        saved = $0
                        page.telling = nil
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
