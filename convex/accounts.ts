// Accounts: what a person said nearly happened at a corner, saved once they confirm it.
//
// accounts.add is the confirm. Nothing about an account is written before it runs, and when
// it runs the server does its own work on the text and trusts none of the client's:
// 1. It re-parses the text (convex/parse/grammar.ts) and places the movement with the
//    geometry kernel. The leg the person confirmed, sent with the save, only chooses between
//    approaches the words allow: a leg they do not allow is refused. The turn the person
//    confirmed, sent with the save, must be the server's own reading: when the words now
//    read another turn (a page or a text reply from before a grammar change), nothing is
//    saved, and READING_CHANGED carries the new reading for the person to confirm. A client
//    that sends no leg falls back to the room's live claim (rooms.pushPartial), which another
//    tab on the same room can change, so the sent leg always wins. When that claim's leg or
//    turn differs from the server's reading, the server's reading is stored and the
//    difference is recorded in `claimMismatch`.
// 2. It scrubs the text (convex/parse/scrub.ts) and keeps the scrubbed words only when the
//    consent says to store words. `words`, when sent, is the person's own edit of the scrubbed
//    text: it may only remove words, and it is scrubbed again before it is kept.
// 3. It counts what moved the same way: crash records on file, counted by the kernel, at a
//    corner drawn with arrows; earlier neighbours in the same pile at a corner drawn with dots,
//    whose records carry no movement.
// The text itself is never stored and never logged. Only the month is kept, never the day.
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { cornerBySlug } from "./corners";
import { getKernel } from "./kernel";
import { rateLimiter } from "./limits";
import { cornerLexicon } from "./parse/corners";
import { parseFinal } from "./parse/grammar";
import { scrub, scrubKept } from "./parse/scrub";
import { approachLabel, heardLine } from "./photonText";
import { MAX_TEXT_CHARS, ownedRoom, refuse, writableRoom } from "./rooms";
import { engine, matchBasis, partyKind, pile, seat, stamp, turnClass } from "./schema";
import { placeMovement, type PlacedMove } from "../src/kernel/place";
import { countSameMovements } from "../src/kernel/movements";
import { movementsShown } from "./tallies";

/** The grammar's output version. Raise it when parseFinal would read a sentence differently. */
export const PARSE_VERSION = 5;
/** The consent wording's version, stored with every consent. */
export const CONSENT_VERSION = 2;
/** Most accounts one matches call returns. */
const MATCHES_LIMIT = 50;

const consent = v.object({
  publicCorner: v.boolean(),
  storeWords: v.boolean(),
  trainingDisclosed: v.boolean(),
});

/**
 * Whitespace-separated tokens, exactly as written: same case, same characters, punctuation
 * kept. The person removes whole tokens, so any other difference is a change, not a removal.
 */
function wordsOf(text: string): string[] {
  return text.split(/\s+/u).filter((w) => w !== "");
}

const REMOVAL_LABEL = /\[(?:name|plate|phone|time|fault|vehicle_model)\]/gu;

/**
 * The words a scrubbed text keeps, with its removal labels and bare punctuation set aside:
 * scrubbing an edit can label more than the whole telling did ("after school" is a time,
 * "after leaving school" is not), and a label is never a word the person said.
 */
function saidWords(text: string): string {
  return wordsOf(text.replace(REMOVAL_LABEL, " "))
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .join(" ");
}

/** Whether `edit` is `from` with some tokens taken out and none added, changed or moved. */
function onlyRemoves(from: string, edit: string): boolean {
  const source = wordsOf(from);
  let at = 0;
  for (const word of wordsOf(edit)) {
    while (at < source.length && source[at] !== word) at++;
    if (at === source.length) return false;
    at++;
  }
  return true;
}

/** "YYYY-MM" in UTC. */
function monthBucket(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/**
 * The approach the words allow, chosen by the client's leg when the words allow more than one.
 * A leg the person confirmed (`strict`) must be one the words allow; a leg read from the room
 * only breaks a tie.
 */
function chooseMove(
  placement: ReturnType<typeof placeMovement>,
  claimedLeg: string | undefined,
  strict: boolean,
): PlacedMove {
  if (placement.status === "no_exit") refuse("NO_EXIT");
  const options = placement.status === "placed" ? [placement.move] : placement.options;
  const picked = options.find((o) => o.fromLeg === claimedLeg);
  if (picked !== undefined) return picked;
  if (placement.status === "placed" && !strict) return placement.move;
  refuse("PICK_A_LEG", { options: options.map((o) => o.fromLeg).sort() });
}

/** Crashes on file where a vehicle moved this way, whichever vehicle the record writes first. */
async function matchesOnFile(
  ctx: MutationCtx,
  corner: Doc<"corners">,
  movementKey: string,
  kernel: Awaited<ReturnType<typeof getKernel>>["kernel"],
): Promise<number> {
  const records = await ctx.db
    .query("records")
    .withIndex("by_corner_movement", (q) => q.eq("cornerId", corner._id))
    .collect();
  const shown = records
    .filter((r) => !r.removed)
    .map((r) => ({ x: r.x, y: r.y, ...movementsShown(r) }));
  const [count] = countSameMovements(kernel, corner.legs, shown, [movementKey]);
  return count;
}

/**
 * Takes one place in this pile's per-corner and daily caps when both have room, and reports
 * whether it did. When either is full it takes nothing, so a held account uses up no place.
 */
async function takeSharedCaps(ctx: MutationCtx, pileName: string, slug: string): Promise<boolean> {
  const here = { key: `${pileName}:${slug}` };
  const site = { key: pileName };
  if (!(await rateLimiter.check(ctx, "accountAddPerCorner", here)).ok) return false;
  if (!(await rateLimiter.check(ctx, "accountDaily", site)).ok) return false;
  await rateLimiter.limit(ctx, "accountAddPerCorner", { ...here, throws: true });
  await rateLimiter.limit(ctx, "accountDaily", { ...site, throws: true });
  return true;
}

const addArgs = {
  roomId: v.id("rooms"),
  keyHash: v.string(),
  /** What was said or typed, in full. Parsed and scrubbed here; never stored as it is. */
  text: v.string(),
  /** The person's edit of the scrubbed text, kept in its place when it only removes words. */
  words: v.optional(v.string()),
  /** The approach of the arrow the person confirmed. It must be one the words allow. */
  fromLeg: v.optional(v.string()),
  /**
   * The turn the person confirmed. Words that now read another turn save nothing: the call
   * is refused with READING_CHANGED and the server's reading.
   */
  movement: v.optional(turnClass),
  consent,
};

const addReturns = v.object({
  accountId: v.id("accounts"),
  fromLeg: v.string(),
  movement: turnClass,
  matchCount: v.number(),
  stamp,
  basis: matchBasis,
  /** True when it was saved but is not counted yet, because a shared flood cap was full. */
  held: v.boolean(),
});

/** The ways the site itself saves. A text thread saves only through addFromThread. */
const webEngine = v.union(
  v.literal("voice"),
  v.literal("typed"),
  v.literal("tap"),
  v.literal("replay"),
);

export const add = mutation({
  args: {
    ...addArgs,
    engine: webEngine,
    /**
     * 1 from a client that shows the server's reading first (accounts.reading) and sends what
     * the person tapped: the iOS app from build 4 and the Android app from versionCode 2. Such
     * a save must carry both fromLeg and movement. Older builds send no version and save as
     * before, with the server's own reading.
     */
    clientVersion: v.optional(v.number()),
  },
  returns: addReturns,
  handler: async (ctx, { clientVersion, ...args }) => {
    if (
      clientVersion !== undefined &&
      (!Number.isInteger(clientVersion) ||
        clientVersion < 1 ||
        args.fromLeg === undefined ||
        args.movement === undefined)
    ) {
      refuse("BAD_INPUT");
    }
    return await addAccount(ctx, args);
  },
});

const readingView = v.union(
  v.object({
    kind: v.literal("read"),
    movement: turnClass,
    /**
     * One per approach the words allow, sorted by leg, each in the sentence a text reply gives:
     * "A car was turning right from the east on Roosevelt Rd."
     */
    choices: v.array(v.object({ fromLeg: v.string(), line: v.string() })),
  }),
  v.object({ kind: v.literal("refused"), code: v.string() }),
);

/**
 * The server's reading of a telling at a corner, for an app that shows it and waits for a tap
 * before it saves. A query: it writes and logs nothing, and the words reach only the parser, as
 * a text's words do. accounts.add reads the words again on save, and its reading wins.
 */
export const reading = query({
  args: { cornerSlug: v.string(), text: v.string() },
  returns: readingView,
  handler: async (ctx, { cornerSlug, text }) => {
    const refused = (code: string) => ({ kind: "refused" as const, code });
    if (text.trim() === "" || text.length > MAX_TEXT_CHARS) return refused("BAD_INPUT");
    const corner = await cornerBySlug(ctx, cornerSlug);
    const lexicon = corner === null ? undefined : cornerLexicon(corner.slug);
    if (corner === null || lexicon === undefined) return refused("NO_CORNER");
    const parsed = parseFinal(text, lexicon);
    if (parsed.kind === "refusal") return refused(parsed.reason);
    const { kernel } = await getKernel();
    const placement = placeMovement(kernel, corner.legs, parsed);
    if (placement.status === "no_exit") return refused("NO_EXIT");
    const legs = (placement.status === "placed" ? [placement.move] : placement.options).map(
      (o) => o.fromLeg,
    );
    return {
      kind: "read" as const,
      movement: parsed.movement,
      choices: [...new Set(legs)].sort().map((fromLeg) => ({
        fromLeg,
        line: heardLine(parsed, text, corner.slug, approachLabel(corner.slug, fromLeg)),
      })),
    };
  },
});

/**
 * A text thread's save, after its YES (convex/photonTurn.ts). Internal, so no browser can
 * make a "thread" account: /proof counts those as saved after a YES.
 */
export const addFromThread = internalMutation({
  // A YES confirms the approach and turn its reply stated, so both always come with it.
  args: { ...addArgs, fromLeg: v.string(), movement: turnClass, engine: v.literal("thread") },
  returns: addReturns,
  handler: async (ctx, args) => await addAccount(ctx, args),
});

type AddArgs = Infer<ReturnType<typeof v.object<typeof addArgs>>> & {
  engine: Infer<typeof engine>;
};

async function addAccount(ctx: MutationCtx, args: AddArgs): Promise<Infer<typeof addReturns>> {
  const room = await writableRoom(ctx, args.roomId, args.keyHash);
  if (
    args.text.trim() === "" ||
    args.text.length > MAX_TEXT_CHARS ||
    (args.words !== undefined && args.words.length > MAX_TEXT_CHARS)
  ) {
    refuse("BAD_INPUT");
  }
  // This device's own limit refuses (see limits.ts). The shared caps never refuse: over
  // them an account is held instead (step 4 below).
  const pileName = room.kind === "judge" ? "judge" : "public";
  const mine = await rateLimiter.limit(ctx, "accountAddPerDevice", { key: args.keyHash });
  if (!mine.ok) refuse("SLOW_DOWN", { retryAfterMs: Math.ceil(mine.retryAfter) });

  const corner = await ctx.db.get("corners", room.cornerId);
  if (corner === null) refuse("NO_CORNER");
  const lexicon = cornerLexicon(corner.slug);
  if (lexicon === undefined) refuse("NO_CORNER");

  // 1. The server's own reading.
  const parsed = parseFinal(args.text, lexicon);
  if (parsed.kind === "refusal") refuse(parsed.reason);
  const sent = args.fromLeg !== undefined;
  if (sent && !corner.legs.some((l) => l.legId === args.fromLeg)) refuse("BAD_LEG");
  const live = room.live;
  // Without a sent leg, the client's reading of this session on the room: while it talks, or
  // after the person stopped it to save. Not after a landed account, a cancel, or a session
  // that closed on its own.
  const current =
    live !== undefined &&
    live.landed === undefined &&
    (live.ended === undefined || live.ended === "STOPPED");
  const claimed: { fromLeg?: string; movement?: Doc<"accounts">["movement"] } = sent
    ? { fromLeg: args.fromLeg, movement: args.movement }
    : current
      ? { fromLeg: live.fromLeg, movement: live.movement }
      : {};
  const { kernel, kernelHash } = await getKernel();
  const placement = placeMovement(kernel, corner.legs, parsed);
  const movement = parsed.movement;
  // The person saw and confirmed a turn. If the words now read another, saving the server's
  // reading would put an arrow on the corner that nobody confirmed. Checked before the
  // approach, which a new turn can change too: the refusal names the new reading's approach
  // when there is one (the confirmed one if the words still allow it), else the approaches
  // the words now allow.
  if (args.movement !== undefined && args.movement !== movement) {
    if (placement.status === "no_exit") refuse("NO_EXIT");
    const legs = (placement.status === "placed" ? [placement.move] : placement.options)
      .map((o) => o.fromLeg)
      .sort();
    const fromLeg =
      claimed.fromLeg !== undefined && legs.includes(claimed.fromLeg)
        ? claimed.fromLeg
        : legs.length === 1
          ? legs[0]
          : undefined;
    refuse("READING_CHANGED", fromLeg ? { fromLeg, movement } : { options: legs, movement });
  }
  const move = chooseMove(placement, claimed.fromLeg, sent);
  const mismatch = {
    ...(claimed.fromLeg !== undefined && claimed.fromLeg !== move.fromLeg
      ? { fromLeg: claimed.fromLeg }
      : {}),
    ...(claimed.movement !== undefined && claimed.movement !== movement
      ? { movement: claimed.movement }
      : {}),
  };

  // 2. The words to keep, if any.
  let wordsKept: string | undefined;
  if (args.consent.storeWords) {
    const scrubbed = scrub(args.text, { corner: lexicon }).kept;
    if (args.words !== undefined && !onlyRemoves(scrubbed, args.words)) {
      refuse("EDIT_NOT_A_REMOVAL");
    }
    // One pass above, as the page showed it; the stored words get every pass. An edit that
    // takes out the cue a later pass needs ("[time]-my" before "name is maria") must still
    // store no word the full scrub of the telling would remove.
    const kept = scrubKept(args.words ?? args.text, { corner: lexicon });
    const full = scrubKept(args.text, { corner: lexicon });
    if (args.words !== undefined && !onlyRemoves(saidWords(full), saidWords(kept))) {
      refuse("EDIT_NOT_A_REMOVAL");
    }
    wordsKept = kept.trim() === "" ? undefined : kept;
  }

  // 3. What moved the same way.
  const movementKey = `${move.fromLeg}:${movement}`;
  let matchCount: number;
  let basis: "records" | "neighbours";
  if (corner.sourceKind === "arrows") {
    matchCount = await matchesOnFile(ctx, corner, movementKey, kernel);
    basis = "records";
  } else {
    const same = await ctx.db
      .query("accounts")
      .withIndex("by_corner_pile_status_leg_movement", (q) =>
        q
          .eq("cornerId", corner._id)
          .eq("pile", pileName)
          .eq("status", "published")
          .eq("fromLeg", move.fromLeg)
          .eq("movement", movement),
      )
      .collect();
    matchCount = same.length;
    basis = "neighbours";
  }
  const result: "MATCH" | "FIRST_HERE" = matchCount > 0 ? "MATCH" : "FIRST_HERE";

  // 4. Reserve a place before scheduling the clerk. Only publication makes it count.
  const status: "pending" | "held" | "scrubbed" = !args.consent.publicCorner
    ? "scrubbed"
    : (await takeSharedCaps(ctx, pileName, corner.slug))
      ? "pending"
      : "held";
  const held = status === "held";
  if (status !== "pending") {
    // An uncounted account still costs a row: bounded per pile (see limits.ts).
    const uncounted = await rateLimiter.limit(ctx, "accountHeldDaily", { key: pileName });
    if (!uncounted.ok) refuse("BUSY", { retryAfterMs: Math.ceil(uncounted.retryAfter) });
  }

  const now = Date.now();
  const accountId = await ctx.db.insert("accounts", {
    cornerId: corner._id,
    roomId: room._id,
    pile: pileName,
    seat: parsed.seat,
    fromLeg: move.fromLeg,
    movement,
    ...(parsed.otherParty === undefined ? {} : { otherParty: parsed.otherParty.kind }),
    movementKey,
    monthBucket: monthBucket(now),
    engine: args.engine,
    status,
    ...(status === "pending" ? { clerkSweeps: 0 } : {}),
    ...(wordsKept === undefined ? {} : { wordsKept }),
    parseVersion: PARSE_VERSION,
    kernelHash,
    ...(Object.keys(mismatch).length === 0 ? {} : { claimMismatch: mismatch }),
  });
  await ctx.db.insert("consents", { accountId, ...args.consent, version: CONSENT_VERSION });
  if (status === "pending") await ctx.scheduler.runAfter(0, internal.clerk.process, { accountId });
  await ctx.db.patch("rooms", room._id, {
    live: {
      words: "",
      fromLeg: move.fromLeg,
      movement,
      progress: 1,
      engine: args.engine,
      updatedAt: now,
      ...(room.live?.clearGen === undefined ? {} : { clearGen: room.live.clearGen }),
      landed: { accountId, matchCount, stamp: result, basis, held },
    },
  });
  return { accountId, fromLeg: move.fromLeg, movement, matchCount, stamp: result, basis, held };
}

const matchView = v.object({
  accountId: v.id("accounts"),
  seat,
  otherParty: v.optional(partyKind),
  monthBucket: v.string(),
  engine,
});

/**
 * Published accounts at a corner that moved the same way, newest first: who moved, the month
 * and how it was told, never the words. Words are free text, and no scrub can promise to take
 * out every name or time a person might say, so nobody's words are public; only the person who
 * told them reads them back. No field finer than the month is returned. Null for an unknown
 * corner. convex/publicWords.test.ts fails if a public function returns words.
 */
export const matches = query({
  args: { cornerSlug: v.string(), fromLeg: v.string(), movement: turnClass, pile },
  returns: v.union(v.null(), v.array(matchView)),
  handler: async (ctx, args) => {
    const corner = await ctx.db
      .query("corners")
      .withIndex("by_slug", (q) => q.eq("slug", args.cornerSlug))
      .unique();
    if (corner === null) return null;
    const published = await ctx.db
      .query("accounts")
      .withIndex("by_corner_pile_status_leg_movement", (q) =>
        q
          .eq("cornerId", corner._id)
          .eq("pile", args.pile)
          .eq("status", "published")
          .eq("fromLeg", args.fromLeg)
          .eq("movement", args.movement),
      )
      .order("desc")
      .take(MATCHES_LIMIT);
    return published.map((a) => ({
      accountId: a._id,
      seat: a.seat,
      ...(a.otherParty === undefined ? {} : { otherParty: a.otherParty }),
      monthBucket: a.monthBucket,
      engine: a.engine,
    }));
  },
});

/**
 * Removes one of the device's own accounts: it stops counting and its kept words are
 * deleted. When the room still shows this account as landed, the room drops it too, so a big
 * screen stops showing a story that was taken back, even one the clerk already took down.
 * Works after the room has expired. False when it was already removed.
 */
export const removeMine = mutation({
  args: { accountId: v.id("accounts"), keyHash: v.string() },
  returns: v.object({ removed: v.boolean() }),
  handler: async (ctx, { accountId, keyHash }) => {
    const account = await ctx.db.get("accounts", accountId);
    if (account === null) refuse("NOT_FOUND");
    const room = await ownedRoom(ctx, account.roomId, keyHash);
    return { removed: await takeBackAccount(ctx, account, room) };
  },
});

/**
 * removeMine's work, once the owner is proved: the account stops counting, its kept words are
 * deleted, and a room still showing it as landed drops it. False when it was already removed.
 */
export async function takeBackAccount(
  ctx: MutationCtx,
  account: Doc<"accounts">,
  room: Doc<"rooms">,
): Promise<boolean> {
  const removed = account.status !== "removed";
  if (removed)
    await ctx.db.patch("accounts", account._id, { status: "removed", wordsKept: undefined });
  const live = room.live;
  if (live?.landed?.accountId === account._id) {
    await ctx.db.patch("rooms", room._id, {
      live: {
        words: "",
        progress: live.progress,
        engine: live.engine,
        updatedAt: Date.now(),
        ...(live.clearGen === undefined ? {} : { clearGen: live.clearGen }),
        ended: "CANCELLED",
      },
    });
  }
  return removed;
}

/**
 * Every account saved from any room of `keyHash`, each with its room. Rooms that hold an
 * account outlive their expiry (rooms.expire), so this reaches every story the key saved,
 * and only those.
 */
export async function savedUnder(ctx: QueryCtx, keyHash: string) {
  const rooms = await ctx.db
    .query("rooms")
    .withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash))
    .collect();
  const saved: { account: Doc<"accounts">; room: Doc<"rooms"> }[] = [];
  for (const room of rooms) {
    const accounts = await ctx.db
      .query("accounts")
      .withIndex("by_room", (q) => q.eq("roomId", room._id))
      .collect();
    for (const account of accounts) saved.push({ account, room });
  }
  return saved;
}

/**
 * Whether any story saved under `keyHash` is on the corner or waiting to be checked for it:
 * not removed, and not held (a held story never shows). Any, not the newest: taking back the
 * newest leaves an older one up, and STOP's reply must still say so.
 */
export const storyUp = internalQuery({
  args: { keyHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { keyHash }) =>
    (await savedUnder(ctx, keyHash)).some(({ account: { status } }) =>
      ["pending", "scrubbed", "published"].includes(status),
    ),
});
