import { mastraDocumentsTable, mastraWorkflowSnapshotsTable } from "@mastra/convex/schema";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { ALLOWED } from "../src/telemetry";
import { pointsFields, tallyFields } from "./tallies";

export const timingName = v.union(...ALLOWED.timings.map((name) => v.literal(name)));

// Shared validators. The corner functions reuse them for their argument and return types, so
// a shape changes in one place.

/** How a corner's crash records are drawn: arrows need vehicles placed on legs; dots do not. */
export const sourceKind = v.union(v.literal("arrows"), v.literal("dots"));

/** The open-data source of a crash record (data/README.md). */
export const crashSource = v.union(v.literal("nyc"), v.literal("chicago"), v.literal("gdot"));

/** Every maneuver a snapshot vehicle can carry (data/README.md, "Maneuvers"). */
export const maneuver = v.union(
  v.literal("STRAIGHT"),
  v.literal("LEFT"),
  v.literal("RIGHT"),
  v.literal("U_TURN"),
  v.literal("STOPPED"),
  v.literal("LANE_CHANGE"),
  v.literal("BACKING"),
  v.literal("PARKED"),
  v.literal("OTHER"),
);

/** The turn classes an arrow can draw; the same set as Maneuver in convex/parse/grammar.ts. */
export const turnClass = v.union(
  v.literal("STRAIGHT"),
  v.literal("LEFT"),
  v.literal("RIGHT"),
  v.literal("U_TURN"),
);

export const leg = v.object({ legId: v.string(), name: v.string(), bearingDeg: v.number() });

/** One vehicle of a crash record. `leg` is null when the vehicle could not be placed. */
export const vehicle = v.object({
  leg: v.union(v.string(), v.null()),
  maneuver,
  onRed: v.optional(v.boolean()),
});

export const engine = v.union(
  v.literal("voice"),
  v.literal("typed"),
  v.literal("tap"),
  v.literal("replay"),
  v.literal("thread"),
);

export const roomKind = v.union(v.literal("judge"), v.literal("public"));
export const pile = v.union(v.literal("public"), v.literal("judge"));
/** The same sets as Seat and PartyKind in convex/parse/grammar.ts. */
export const seat = v.union(v.literal("walker"), v.literal("cyclist"), v.literal("driver"));
export const partyKind = v.union(v.literal("vehicle"), v.literal("cyclist"), v.literal("walker"));
export const accountStatus = v.union(
  v.literal("pending"),
  v.literal("scrubbed"),
  v.literal("published"),
  v.literal("removed"),
  /** Saved over a shared flood cap (see convex/limits.ts): never published, never counted. */
  v.literal("held"),
);

/**
 * The key list a snapshot is bound to at seed:upsertCorner: its record count and the sha256 of
 * its sorted sourceKeys (keyListText in data/record-checks.mjs). seed:finishRecords refuses any
 * other key list, so a re-run that sends fewer keys cannot hide records. Optional only so that
 * corners stored before the binding existed still validate: finishRecords refuses a snapshot
 * without one, and the next full seed binds it.
 */
const snapshotKeyList = {
  rowCount: v.optional(v.number()),
  keysSha256: v.optional(v.string()),
};

export const cornerFields = {
  slug: v.string(),
  /** Street names, for example "Halsted St x Roosevelt Rd". */
  title: v.string(),
  city: v.string(),
  sourceKind,
  radiusM: v.number(),
  legs: v.array(leg),
  eraNotes: v.optional(v.string()),
  /** The sha256 in the snapshot manifest the records were seeded from. */
  snapshotSha256: v.string(),
  /** Older seeds kept this only while the snapshot was pending. */
  retrievedAt: v.optional(v.string()),
  windowStart: v.string(),
  windowEnd: v.string(),
  attribution: v.array(v.string()),
  /** True for the one corner the judge door opens on. */
  judgeDoor: v.boolean(),
  ...snapshotKeyList,
  /**
   * A newer snapshot being seeded. Its records arrive hidden, and seed:finishRecords moves
   * these fields into the ones above only after every batch is written.
   */
  pending: v.optional(
    v.object({
      city: v.string(),
      radiusM: v.number(),
      legs: v.array(leg),
      snapshotSha256: v.string(),
      windowStart: v.string(),
      windowEnd: v.string(),
      /** The manifest's retrieved_at, which dates the Georgia credit in `attribution`. */
      retrievedAt: v.string(),
      ...snapshotKeyList,
    }),
  ),
  /**
   * True from a corner's first seed:upsertCorner until its first seed:finishRecords. The public
   * queries (convex/corners.ts) treat such a corner as unknown, so a first seed that stops
   * partway never shows an empty corner. Only `true` hides a corner: corners stored before this
   * field existed lack it and stay shown.
   */
  staging: v.optional(v.literal(true)),
  /**
   * The daily refresh's state (docs/RECORDS-REFRESH.md). Bookkeeping, not part of the snapshot:
   * snapshotSha256, rowCount and keysSha256 stay the bake's, and fingerprint the file the seed
   * read, not the live table. The shown count is rowCount + added.
   */
  refresh: v.optional(
    v.object({
      /** Records the refresh inserted since the corner's last seed. */
      added: v.number(),
      /** The last run that read the corner's source in full and finished with no error. */
      checkedAt: v.optional(v.string()),
      /**
       * The last time the shown records changed: a run that inserted some, or a seed that
       * discarded or replaced some. Written in the same transaction, so a count that changed is
       * dated even when the run stopped before checkedAt.
       */
      changedAt: v.optional(v.string()),
      /** The last failed run after checkedAt. `reason` only for an error class the job knows. */
      failure: v.optional(v.object({ at: v.string(), reason: v.optional(v.string()) })),
    }),
  ),
  /**
   * The bake's date window, kept the first time the refresh widens windowStart or windowEnd to
   * a record it inserted, so a seed that discards those records puts the bake's window back.
   * Refresh bookkeeping: the page never reads it (convex/corners.ts).
   */
  bakeWindow: v.optional(v.object({ windowStart: v.string(), windowEnd: v.string() })),
};

/** The values a snapshot sets on a crash record. */
export const recordValueFields = {
  /** Crash time in milliseconds since the epoch (UTC). */
  occurredAt: v.number(),
  /** Drawing coordinates in local metres from the corner centre. */
  x: v.number(),
  y: v.number(),
  collisionType: v.union(v.string(), v.null()),
  vehicles: v.array(vehicle),
  /**
   * `${leg}:${maneuver}` of the first placed vehicle that turned or went straight: the movement
   * the record is drawn under. It counts under every way its vehicles moved, read from `vehicles`.
   */
  movementKey: v.optional(v.string()),
  /** Null when the source does not say (Georgia). */
  pedBike: v.union(v.boolean(), v.null()),
};

export const recordFields = {
  cornerId: v.id("corners"),
  source: crashSource,
  /** The source's own key for the crash, as written in the snapshot. */
  sourceKey: v.string(),
  ...recordValueFields,
  /** Soft delete: true once a later snapshot no longer has the record. */
  removed: v.boolean(),
  /**
   * The record as a snapshot being seeded has it, tagged with that snapshot's sha256. Written by
   * seed:upsertRecords; seed:finishRecords copies it into the fields above and clears it. The
   * page never reads it, so a seed that stops partway shows nothing of the new snapshot.
   */
  staged: v.optional(v.object({ snapshotSha256: v.string(), ...recordValueFields })),
  /**
   * When the daily refresh (convex/recordsRefresh.ts) inserted the record, as an ISO time.
   * Seeded records lack it, and seed:finishRecords drops it when a bake takes the record over.
   */
  addedAt: v.optional(v.string()),
  /**
   * True on a record seed:upsertRecords inserted hidden that has never shown. When the snapshot
   * that staged it is replaced or finished without it, the record is deleted, so a key the
   * public never saw cannot stop the refresh from inserting it (seed:refreshOnFile).
   * seed:finishRecords drops it when the record shows.
   */
  unpublished: v.optional(v.literal(true)),
};

/** What an account's arrow landed on: crashes (or neighbours) that moved the same way, or none. */
export const stamp = v.union(v.literal("MATCH"), v.literal("FIRST_HERE"));
/**
 * What a match count counts: crash records on file (a corner drawn with arrows), or earlier
 * accounts in the same pile (a corner drawn with dots, whose records carry no movement).
 */
export const matchBasis = v.union(v.literal("records"), v.literal("neighbours"));

export const roomLive = v.object({
  words: v.string(),
  fromLeg: v.optional(v.string()),
  movement: v.optional(turnClass),
  progress: v.number(),
  engine,
  updatedAt: v.number(),
  /**
   * A counter, raised each time pushPartial arms rooms.clearQuietWords (words going from none
   * to some) and kept by every other write. A clear job holding an older value ends at once, so
   * a room has one clear chain however often its sessions stop and start. Never public.
   */
  clearGen: v.optional(v.number()),
  /** Set by accounts.add when an account lands, for every screen on the room. Words are "". */
  landed: v.optional(
    v.object({
      accountId: v.id("accounts"),
      matchCount: v.number(),
      stamp,
      basis: matchBasis,
      /** Saved but not counted yet: a shared flood cap was full (see convex/limits.ts). */
      held: v.boolean(),
    }),
  ),
  /** Set by rooms.watchdog when a voice session closed with no final turn. Words are "". */
  /**
   * Why the session stopped, words cleared: NO_FINAL_TURN (rooms.watchdog), or STOPPED or
   * CANCELLED (the person, through rooms.stop).
   */
  ended: v.optional(
    v.union(v.literal("NO_FINAL_TURN"), v.literal("STOPPED"), v.literal("CANCELLED")),
  ),
});

export const clerkAction = v.union(
  v.literal("story.scrubbed"),
  v.literal("story.published"),
  v.literal("story.publish_refused"),
  v.literal("story.taken_down"),
);
export const clerkOutcome = v.union(
  v.literal("sent"),
  v.literal("pending"),
  v.literal("bypass"),
  v.literal("superseded"),
);

export default defineSchema({
  clerkEvents: defineTable({
    accountId: v.union(v.id("accounts"), v.null()),
    action: clerkAction,
    idempotencyKey: v.string(),
    at: v.number(),
    outcome: clerkOutcome,
  }).index("by_account", ["accountId"]),
  timings: defineTable({ name: timingName, samples: v.array(v.number()) }).index("by_name", [
    "name",
  ]),
  healthChecks: defineTable({
    checkedAt: v.number(),
    source: v.string(),
  }).index("by_checkedAt", ["checkedAt"]),

  corners: defineTable(cornerFields).index("by_slug", ["slug"]),
  // One per corner, written by seed:finishRecords: the counts corners.live and proof.summary
  // read instead of every record, and on the judge door the points the kernel runs on
  // (convex/tallies.ts).
  cornerTallies: defineTable(tallyFields).index("by_corner", ["cornerId"]),
  cornerPoints: defineTable(pointsFields).index("by_corner", ["cornerId"]),

  records: defineTable(recordFields)
    .index("by_corner_date", ["cornerId", "occurredAt"])
    .index("by_corner_movement", ["cornerId", "movementKey"])
    .index("by_source_key", ["source", "sourceKey"]),

  rooms: defineTable({
    cornerId: v.id("corners"),
    kind: roomKind,
    keyHash: v.string(),
    expiresAt: v.number(),
    live: v.optional(roomLive),
  })
    .index("by_expiresAt", ["expiresAt"])
    .index("by_keyHash", ["keyHash"]),

  accounts: defineTable({
    cornerId: v.id("corners"),
    roomId: v.id("rooms"),
    pile,
    seat,
    fromLeg: v.string(),
    movement: turnClass,
    otherParty: v.optional(partyKind),
    movementKey: v.string(),
    /** "YYYY-MM": the month only, never the day or time. */
    monthBucket: v.string(),
    engine,
    status: accountStatus,
    clerkScrubbed: v.optional(v.boolean()),
    // How many times the sweep retried this story. A count, not a time: accounts keep the month.
    clerkSweeps: v.optional(v.number()),
    wordsKept: v.optional(v.string()),
    parseVersion: v.number(),
    kernelHash: v.string(),
    /**
     * Set only when the leg or turn the client claimed (sent with accounts.add, or else on
     * the room by rooms.pushPartial) differs from the server's own reading of the text,
     * which is what the account stores. Never returned.
     */
    claimMismatch: v.optional(
      v.object({ fromLeg: v.optional(v.string()), movement: v.optional(turnClass) }),
    ),
  })
    .index("by_corner_pile_leg_movement", ["cornerId", "pile", "fromLeg", "movement"])
    // Counts and lists read published rows only, so held and removed rows are never read.
    .index("by_corner_pile_status_leg_movement", [
      "cornerId",
      "pile",
      "status",
      "fromLeg",
      "movement",
    ])
    // The stories page: a corner's published stories, newest first (convex/stories.ts).
    .index("by_corner_pile_status", ["cornerId", "pile", "status"])
    .index("by_status", ["status"])
    .index("by_status_sweeps", ["status", "clerkSweeps"])
    /** The text line's saves, counted on /proof (convex/photon.ts proof). */
    .index("by_engine_status", ["engine", "status"])
    .index("by_room", ["roomId"])
    .index("by_corner_room", ["cornerId", "roomId"]),

  consents: defineTable({
    accountId: v.id("accounts"),
    publicCorner: v.boolean(),
    storeWords: v.boolean(),
    trainingDisclosed: v.boolean(),
    version: v.number(),
  }).index("by_account", ["accountId"]),

  // Text it instead (convex/photon*.ts). No row holds a phone number, an email or a Photon
  // handle: a person is known only by handleKey, an HMAC of their handle with a server secret.

  /** One shared iMessage line seat per person who asked for one on the site. */
  photonSeats: defineTable({
    /** "" while the Photon assignment is being created. */
    assignmentId: v.string(),
    handleKey: v.string(),
    room: roomKind,
    /** releasing: STOP or expiry asked Photon to release it; the sweep retries until it does. */
    state: v.union(
      v.literal("creating"),
      v.literal("pending"),
      v.literal("active"),
      v.literal("releasing"),
      v.literal("released"),
    ),
    createdAt: v.number(),
    /** Set by the first message from this seat. */
    spaceId: v.optional(v.string()),
    releasedAt: v.optional(v.number()),
  })
    .index("by_handleKey", ["handleKey"])
    .index("by_state_createdAt", ["state", "createdAt"])
    .index("by_room_state", ["room", "state"])
    .index("by_space", ["spaceId"])
    .index("by_assignmentId", ["assignmentId"]),

  /**
   * One row per received message, kept to dedupe redeliveries and to count. `words` is the
   * scrubbed text, held only until its turn reads it, STOP, or `wordsExpireAt`.
   */
  photonMessages: defineTable({
    messageId: v.string(),
    spaceId: v.string(),
    kind: v.union(v.literal("text"), v.literal("voice"), v.literal("attachment")),
    words: v.optional(v.string()),
    /** Set while `words` is held, removed with it: the sweep reads only rows still holding words. */
    wordsExpireAt: v.optional(v.number()),
    voiceAttachmentId: v.optional(v.string()),
    /**
     * When Photon received the voice note (its createdAt, never later than our receipt). The
     * consent check uses it, so a webhook that reached us late cannot make an early note count.
     */
    voiceSentAt: v.optional(v.number()),
    /**
     * When the person sent it, by Photon's clock, never later than it arrived here. A YES
     * confirms only replies sent before this (photonData.takeDraft). Photon's docs do not mark
     * createdAt required; without it, the arrival time stands in. Missing on older rows.
     */
    sentAt: v.optional(v.number()),
    /**
     * Which clock gave `sentAt`: "photon" (its createdAt), "arrival" (no createdAt came), or
     * "ahead" (createdAt was later than the arrival, so the arrival stands in). No words.
     */
    clock: v.optional(v.union(v.literal("photon"), v.literal("arrival"), v.literal("ahead"))),
    /** Heard after a newer message came in: its YES was said before that message and counts for nothing. */
    voiceLate: v.optional(v.boolean()),
    /**
     * A voice note's hearing (convex/photonVoice.ts). waiting and working hold the message back
     * from its turn; every other state has been queued for one.
     */
    voiceState: v.optional(
      v.union(
        v.literal("waiting"),
        v.literal("working"),
        v.literal("heard"),
        v.literal("early"),
        v.literal("busy"),
        v.literal("failed"),
        v.literal("stopped"),
      ),
    ),
    /**
     * While a voice note is heard: what its turn is queued with afterwards. `message` is the
     * sanitized copy (ids and content types, no handle, no words).
     */
    held: v.optional(
      v.object({
        platform: v.string(),
        message: v.any(),
        senderId: v.string(),
        kind: v.optional(v.string()),
      }),
    ),
    receivedAt: v.number(),
    /** The thread revision this message raised. A turn writes only while it is the newest. */
    rev: v.optional(v.number()),
  })
    .index("by_messageId", ["messageId"])
    .index("by_space_receivedAt", ["spaceId", "receivedAt"])
    .index("by_wordsExpireAt", ["wordsExpireAt"])
    .index("by_voiceState_receivedAt", ["voiceState", "receivedAt"]),

  /**
   * AssemblyAI transcripts of voice notes not yet deleted. A row is removed once AssemblyAI
   * confirms the delete, which also deletes the uploaded audio; the sweep retries the rest.
   */
  photonVoiceJobs: defineTable({
    transcriptId: v.string(),
    createdAt: v.number(),
  })
    .index("by_transcriptId", ["transcriptId"])
    .index("by_createdAt", ["createdAt"]),

  /** Where each thread stands. `draft.words` is scrubbed and held at most a day. */
  photonThreads: defineTable({
    spaceId: v.string(),
    room: roomKind,
    consentSent: v.boolean(),
    /**
     * The outbox key of the consent line now in use. Unset until that line goes out, so a
     * thread sent an older line is sent this one. A voice note is heard only after Photon
     * delivered it, and only if the note came in later.
     */
    consentKey: v.optional(v.string()),
    /** Rises with every message received and every STOP: a turn that read an older value stops. */
    rev: v.number(),
    /** Set by STOP: later texts are not read until the person texts START. */
    stopped: v.optional(v.boolean()),
    /** When STOP last came. START does not clear it: a save from before it sends no line. */
    stoppedAt: v.optional(v.number()),
    draft: v.optional(
      v.object({
        words: v.string(),
        step: v.union(v.literal("corner"), v.literal("leg"), v.literal("yes")),
        cornerSlug: v.optional(v.string()),
        fromLeg: v.optional(v.string()),
        legOptions: v.optional(v.array(v.string())),
        /** The turn the reply stated; a YES saves only while the words still read it. */
        movement: v.optional(turnClass),
        /** The reply that asked for YES on this reading; a YES counts only after it was sent. */
        statedKey: v.optional(v.string()),
        heldSince: v.number(),
      }),
    ),
    /**
     * A save in flight: set when a YES takes the draft, cleared when the save is recorded or
     * the draft is put back. Holds no words. `rev` is the revision of the turn saving.
     */
    saving: v.optional(
      v.object({
        rev: v.number(),
        at: v.number(),
      }),
    ),
    /**
     * A held story ended unsaved because its hold ran out (PHOTON_HOLD_MS): when, the outbox
     * key of the line telling the person to text it again once a turn queued it, and how many
     * times Photon refused that line. Holds no words. Ends once Photon has sent the line, once
     * it has refused it LOST_LINE_REFUSALS times, when a new draft starts, and on STOP.
     */
    lost: v.optional(
      v.object({ at: v.number(), key: v.optional(v.string()), refused: v.optional(v.number()) }),
    ),
    /** Accounts saved after a YES. */
    saved: v.number(),
    /**
     * Lines that say a story saved, until Photon has sent them. A newer message can cancel a
     * turn's unsent replies, so each turn that is not STOP sends the lines still owed; `key` is
     * the outbox key of the send in flight. STOP clears them (photonData.savedOwed).
     */
    savedLines: v.optional(
      v.array(
        v.object({
          text: v.string(),
          at: v.number(),
          key: v.optional(v.string()),
          /** The story the line says saved: TAKE BACK drops the line with it. */
          accountId: v.optional(v.id("accounts")),
          /** The revision of the turn whose save recorded the line: a YES waiting on that save. */
          rev: v.optional(v.number()),
        }),
      ),
    ),
  })
    .index("by_space", ["spaceId"])
    .index("by_draft_heldSince", ["draft.heldSince"]),

  /**
   * Mastra's workflow store (convex/mastraStorage.ts), written only through an internal
   * mutation: each scoring run's state, and Mastra's own records in the generic documents table.
   */
  mastra_workflow_snapshots: mastraWorkflowSnapshotsTable,
  mastra_documents: mastraDocumentsTable,

  /**
   * One row per Mastra scoring run over the generated-speech fixtures (convex/mastraEvalRun.ts):
   * its Mastra run id, how many rows it scored, each scorer's tally, and up to 20 missed rows.
   */
  mastraEvalRuns: defineTable({
    runId: v.string(),
    at: v.number(),
    fixtures: v.number(),
    scores: v.object({
      legMatch: v.object({ right: v.number(), n: v.number() }),
      movementMatch: v.object({ right: v.number(), n: v.number() }),
      streetResolved: v.object({ right: v.number(), n: v.number() }),
    }),
    misses: v.array(v.object({ id: v.string(), scorer: v.string() })),
  }),
});
