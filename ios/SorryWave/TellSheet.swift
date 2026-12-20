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
    /// What the server read in the words, and the reading the person tapped. Save waits for a tap.
    @State private var reading: Reading?
    @State private var chosen: Reading.Choice?
    @State private var busy = false
    /// Counts each Review and Save. A reply that arrives after its attempt gave up is ignored.
    @State private var attempt = 0
    @State private var message: String?
    @FocusState private var editing: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text(corner.title.replacingOccurrences(of: " x ", with: " & "))
                        .font(.display(24)).accessibilityLabel(corner.title.spokenCornerTitle)
                    if kind == .judge {
                        Text("Judge room. Saving here adds 0 to the public count.")
                            .font(.subheadline).foregroundStyle(Color.wave)
                    }
                    if let draft {
                        Text("Words to save").font(.headline)
                        Text(verbatim: draft.kept)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding().background(Color.panel, in: RoundedRectangle(cornerRadius: 14))
                        Text("Tap what happened").font(.headline)
                        // The text line's own sentences, one per approach the words allow.
                        ForEach(reading?.choices ?? [], id: \.self) { choice in
                            Button {
                                chosen = choice
                            } label: {
                                Label(choice.line, systemImage: chosen == choice ? "checkmark.circle.fill" : "circle")
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .accessibilityAddTraits(chosen == choice ? .isSelected : [])
                        }
                        Toggle("I agree to save these words", isOn: $consent)
                        Toggle(kind == .judge ? "Show in judge stories" : "Show on the public corner", isOn: $publish)
                        primary("Save story") { save(draft) }
                            .disabled(!consent || chosen == nil)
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
                        backToEditor()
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

    /// How long Review or Save waits for the server before it hands the screen back.
    static let serverWait: Duration = .seconds(20)

    /// Starts a new attempt and gives it up after `serverWait`, so no spinner outlives a lost
    /// connection. Returns the attempt's number.
    private func beginAttempt(onGiveUp: String) -> Int {
        attempt += 1
        let mine = attempt
        busy = true
        Task {
            try? await Task.sleep(for: Self.serverWait)
            guard busy, attempt == mine else { return }
            attempt += 1
            busy = false
            message = onGiveUp
        }
        return mine
    }

    private func review() {
        guard !busy else { return }
        editing = false
        message = nil
        let mine = beginAttempt(onGiveUp: "No answer from the server. Check your connection and try again.")
        Task {
            defer { if attempt == mine { busy = false } }
            do {
                let room: Room
                if session.engine == .voice, let opened = voice.takeRoom() {
                    room = opened
                } else {
                    room = try await store.open(slug: corner.slug, kind: kind)
                }
                let reviewed = try await store.review(text, in: room, engine: session.engine)
                let read = try await store.reading(slug: corner.slug, text: text)
                guard attempt == mine else { return }
                guard read.kind == "read", read.movement != nil, !(read.choices ?? []).isEmpty else {
                    message = Refusal(code: read.code ?? "NO_MOVEMENT").message
                    return
                }
                reading = read
                chosen = nil
                draft = reviewed
            } catch {
                guard attempt == mine else { return }
                message = Refusal.read(error)?.message ?? "Could not load a preview. Try again."
            }
        }
    }

    /// Every way back to the editor clears the review: consent and sharing are given again for
    /// the next words, never carried over.
    private func backToEditor() {
        draft = nil
        consent = false
        publish = false
        reading = nil
        chosen = nil
    }

    private func save(_ draft: Draft) {
        guard consent, !busy, let choice = chosen, let movement = reading?.movement else { return }
        message = nil
        let mine = beginAttempt(onGiveUp: "Save not confirmed. Check your connection and the corner before retrying.")
        Task {
            defer { if attempt == mine { busy = false } }
            do {
                let receipt = try await store.add(draft, fromLeg: choice.fromLeg, movement: movement, publish: publish)
                if attempt == mine || !busy {
                    // A saved story is never dropped, even when its attempt already gave up: showing
                    // it keeps Take it back within reach.
                    finish(SavedStory(receipt: receipt, words: draft.kept, publish: publish))
                } else {
                    // The person already moved on to a newer Review or Save of their words, so this
                    // late copy is not the one they mean to keep: take it back.
                    _ = try? await store.takeBack(receipt)
                }
            } catch {
                guard attempt == mine else { return }
                let refusal = Refusal.read(error)
                guard let code = refusal?.code, code == "READING_CHANGED" || code == "PICK_A_LEG" else {
                    message = refusal?.message ?? "Save not confirmed. Check the corner before retrying."
                    return
                }
                // The server read the words again and its reading wins: show it, wait for a new tap.
                chosen = nil
                if let read = try? await store.reading(slug: corner.slug, text: draft.text),
                   read.kind == "read", read.movement != nil, !(read.choices ?? []).isEmpty {
                    reading = read
                    message = refusal?.message
                } else {
                    backToEditor()
                    message = Refusal(code: "NO_MOVEMENT").message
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
