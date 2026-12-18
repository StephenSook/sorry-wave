import AVFAudio
import SwiftUI
import Combine

struct SavedStory {
    let receipt: Receipt
    let words: String
    let publish: Bool
}

struct TellSheet: View {
    let store: ConvexStore
    let corner: Corner
    let kind: RoomKind
    let session: TellSession
    let finish: (SavedStory) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    private var voice: Voice { session.voice }
    @State private var text = ""
    @State private var draft: Draft?
    @State private var publish = false
    @State private var consent = false
    @State private var choices = [String]()
    @State private var leg: String?
    @State private var busy = false
    @State private var message: String?
    @FocusState private var editing: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text(corner.title).font(.display(24)).accessibilityLabel(corner.title.spokenCornerTitle)
                    if kind == .judge {
                        Text("Judge room. Saving here adds 0 to the public count.")
                            .font(.subheadline).foregroundStyle(Color.wave)
                    }
                    if let draft {
                        Text("Words to save").font(.headline)
                        Text(verbatim: draft.kept)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding().background(Color.panel, in: RoundedRectangle(cornerRadius: 14))
                        if !choices.isEmpty {
                            Text("Which way did they come from?").font(.headline)
                            ForEach(corner.legs.filter { choices.contains($0.id) }) { option in
                                Button {
                                    leg = option.id
                                } label: {
                                    let direction = option.id.split(separator: "-").last?.uppercased() ?? ""
                                    Label("\(option.name) (\(direction))", systemImage: leg == option.id ? "checkmark.circle.fill" : "circle")
                                }
                            }
                        }
                        Toggle("I agree to save these words", isOn: $consent)
                        Toggle(kind == .judge ? "Show in judge stories" : "Show on the public corner", isOn: $publish)
                        primary("Save story") { save(draft) }
                            .disabled(!consent || (!choices.isEmpty && leg == nil))
                    } else {
                        if voice.phase != .idle {
                            Text(voice.words.isEmpty ? "Waiting for words..." : voice.words)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            switch voice.phase {
                            case .connecting: Button("Cancel connection") { voice.cancel() }
                            case .recording: primary("Stop recording") { voice.stop() }
                            case .finishing: ProgressView("Finishing...")
                            case .idle: EmptyView()
                            }
                        } else {
                            if text.isEmpty {
                                Button {
                                    editing = false
                                    message = nil
                                    voice.start(store: store, corner: corner, kind: kind)
                                } label: {
                                    Label("Talk", systemImage: "mic.fill")
                                }.buttonStyle(.bordered)
                                Text(VoiceNotice.line).font(.footnote).foregroundStyle(.secondary)
                                if let url = VoiceNotice.wordsPage(deployment: Deployment.url) {
                                    Link("Where it goes", destination: url).font(.footnote)
                                }
                            }
                            TextField("What happened? Include the street and turn.", text: $text, axis: .vertical)
                                .accessibilityIdentifier("Story input")
                                .lineLimit(5...10).focused($editing)
                                .padding().background(Color.panel, in: RoundedRectangle(cornerRadius: 14))
                            if text.utf16.count > 4000 { Text("Shorten your story to 4,000 characters.") }
                            primary("Review words") { review() }
                                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.utf16.count > 4000)
                        }
                    }
                    if busy { ProgressView() }
                    if let message { Text(message).foregroundStyle(Color.wave).accessibilityAddTraits(.isStaticText) }
                }
                .disabled(busy)
                .padding(22)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Color.night.ignoresSafeArea())
            .navigationTitle(draft == nil ? "Tell your story" : "Review")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(draft == nil ? "Cancel" : "Edit") {
                        if draft == nil { dismiss(); return }
                        draft = nil
                        consent = false
                        publish = false
                        choices = []
                        leg = nil
                        message = nil
                    }.disabled(busy)
                }
            }
        }
        .interactiveDismissDisabled(busy)
        .onAppear { editing = session.focusInput }
        .onDisappear { voice.cancel() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { voice.cancel() }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
            if voice.phase == .recording { voice.stop() }
        }
        .onChange(of: voice.phase) { _, phase in
            if phase == .idle {
                text = voice.words
                session.engine = text.isEmpty ? .typed : .voice
                message = voice.issue
            }
        }
        .onChange(of: text) { _, value in
            if value.isEmpty { session.engine = .typed }
        }
    }

    private func primary(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.display(19)).frame(maxWidth: .infinity).padding(.vertical, 4)
        }.buttonStyle(.borderedProminent).foregroundStyle(Color.night)
    }

    private func review() {
        guard !busy else { return }
        busy = true
        editing = false
        message = nil
        Task {
            defer { busy = false }
            do {
                let room: Room
                if session.engine == .voice, let opened = voice.takeRoom() {
                    room = opened
                } else {
                    room = try await store.open(slug: corner.slug, kind: kind)
                }
                draft = try await store.review(text, in: room, engine: session.engine)
            } catch {
                message = Refusal.read(error)?.message ?? "Could not load a preview. Try again."
            }
        }
    }

    private func save(_ draft: Draft) {
        guard consent, !busy else { return }
        busy = true
        message = nil
        Task {
            defer { busy = false }
            do {
                let receipt = try await store.add(draft, fromLeg: leg, publish: publish)
                finish(SavedStory(receipt: receipt, words: draft.kept, publish: publish))
            } catch {
                let refusal = Refusal.read(error)
                if let options = refusal?.options, !options.isEmpty {
                    choices = options
                    leg = nil
                } else {
                    message = refusal?.message ?? "Save not confirmed. Check the corner before retrying."
                }
            }
        }
    }
}

struct StoryResult: View {
    /// Other people's stories show as a count and the latest month. Nobody's words are public.
    static func othersLine(_ others: [Story]) -> String? {
        guard let latest = others.map(\.monthBucket).max() else { return nil }
        let parse = DateFormatter()
        parse.locale = Locale(identifier: "en_US_POSIX")
        parse.dateFormat = "yyyy-MM"
        let show = DateFormatter()
        show.locale = Locale(identifier: "en_US")
        show.dateFormat = "MMMM yyyy"
        let month = parse.date(from: latest).map(show.string(from:)) ?? latest
        let noun = others.count == 1 ? "other story" : "other stories"
        return "\(others.count) \(noun) told this way, latest in \(month)."
    }

    let store: ConvexStore
    let slug: String
    let kind: RoomKind
    let saved: SavedStory
    let takenBack: () -> Void
    @State private var others = [Story]()
    @State private var takingBack = false
    @State private var takeBackFailed = false
    @State private var unavailable = false

    var body: some View {
        let receipt = saved.receipt
        VStack(alignment: .leading, spacing: 9) {
            Label("Your story", systemImage: "arrow.turn.up.right")
                .font(.display(20)).foregroundStyle(Color.wave)
            Text(verbatim: saved.words)
            if receipt.held {
                Text("Saved. Not counted yet.")
            } else if !saved.publish {
                Text("Saved privately.")
            } else if kind == .judge {
                Text("Saved in judge stories only.")
            }
            if receipt.matchCount > 0 {
                let noun = receipt.basis == .records
                    ? (receipt.matchCount == 1 ? "crash on file" : "crashes on file")
                    : (receipt.matchCount == 1 ? "neighbor" : "neighbors")
                Text("Same way as \(receipt.matchCount) \(noun).").font(.headline)
            }
            if unavailable { Text("Other stories unavailable.") }
            Button("Take it back") {
                takingBack = true
                takeBackFailed = false
                Task {
                    defer { takingBack = false }
                    do {
                        _ = try await store.takeBack(receipt)
                        takenBack()
                    } catch { takeBackFailed = true }
                }
            }.buttonStyle(.bordered).disabled(takingBack)
            if takeBackFailed { Text("Could not take it back. Try again.").font(.footnote) }
            if let line = StoryResult.othersLine(others) {
                Divider()
                Text(line)
            }
        }
        .padding().frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.panel, in: RoundedRectangle(cornerRadius: 16))
        .task {
            do {
                for try await list in store.matches(slug: slug, receipt: receipt, kind: kind).values {
                    unavailable = list == nil
                    others = (list ?? []).filter { $0.accountId != receipt.accountId }
                }
            } catch { unavailable = true }
        }
    }
}
