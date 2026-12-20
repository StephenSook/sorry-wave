import { convexTest } from "convex-test";
import { beforeAll, describe, expect, it } from "vitest";
import schema from "./schema";
import { modules } from "./test.setup";

// Nobody's words are public. A story, a room or a text keeps what a person said; only that
// person reads it back. This test walks the return validator of every public query, mutation
// and action, and fails when one can return a free-text field outside the owner paths below.
// It also fails when a public function has no return validator, or one that allows anything,
// since then nothing can be checked.

/** Field names that hold what a person said or typed. */
const FREE_TEXT = new Set([
  "words",
  "wordskept",
  "text",
  "transcript",
  "body",
  "message",
  "heard",
  "said",
  "utterance",
  "content",
  "note",
  "comment",
  "story",
  "reply",
]);

/**
 * The only public functions that may return words:
 * - rooms:current answers only with the room's own key hash, so only the device that opened
 *   the room sees its live words.
 * - corners:judgeWords answers only for a judge room, to a screen that holds the room's id:
 *   the judge room's own big screen. A judge room adds nothing to the public count.
 */
const OWNER_PATHS: Readonly<Record<string, readonly string[]>> = {
  "rooms:current": ["live.words"],
  "corners:judgeWords": ["words"],
};

/** Fewer public functions than this means the walk found nothing to check. */
const MIN_PUBLIC_FUNCTIONS = 25;

/**
 * Every public function, and every path at which it can return a string, each read by hand.
 * A new function, a missing one (a module the walk no longer loads) or a new string path
 * fails the test until it is read and listed here. Read on 2026-12-18: the only strings that
 * hold what a person said are the two OWNER_PATHS. The rest are ids, slugs, leg and street
 * names, dates and hashes from the seeded crash records, months, tokens for the caller, and
 * fixed server text.
 */
const REVIEWED_STRINGS: Readonly<Record<string, readonly string[]>> = {
  "accounts:add": ["fromLeg"],
  "accounts:matches": ["[].monthBucket"],
  // Each line is fixed text around a turn, a lexicon street name and the lexicon's own words
  // for a vehicle (photonText.heardLine), never the words sent; the code is the parser's refusal.
  "accounts:reading": ["choices[].fromLeg", "choices[].line", "code"],
  "accounts:removeMine": [],
  "clerk:demoRefusal": [
    "revoked.body.error",
    "revoked.validation",
    "scoped.body.error",
    "scoped.validation",
  ],
  "clerkData:recent": [],
  "clerkData:status": [],
  "corners:judgeWords": ["words"],
  "corners:list": ["[].city", "[].slug", "[].title", "[].windowEnd", "[].windowStart"],
  "corners:live": ["byMovement{key}", "latestMovement", "room.live.fromLeg"],
  "corners:pile": [
    "corner.attribution[]",
    "corner.city",
    "corner.eraNotes",
    "corner.legs[].legId",
    "corner.legs[].name",
    // The daily refresh's state (convex/recordsRefresh.ts): three ISO times and a reason that
    // is one of the job's own fixed sentences (REASONS). Never a person's words.
    "corner.refresh.changedAt",
    "corner.refresh.checkedAt",
    "corner.refresh.failure.at",
    "corner.refresh.failure.reason",
    "corner.retrievedAt",
    "corner.slug",
    "corner.snapshotSha256",
    "corner.title",
    "corner.windowEnd",
    "corner.windowStart",
    "records[].date",
    "records[].movementKey",
    "records[].otherMovements[]",
  ],
  "gateway:check": ["fromStreet"],
  "gateway:status": [],
  "geo:nearestCorner": ["slug", "title"],
  "health:status": [],
  "kernel:selfTest": ["buildSha256"],
  "mastraEvals:latest": ["runId"],
  "photon:proof": [],
  "photon:status": [],
  "photonSeats:optIn": ["line"],
  "presence:heartbeat": [],
  "presence:hereNow": [],
  "presence:leave": [],
  "proof:kernelParity": ["kernelHash", "keys[]", "slug"],
  "proof:summary": [
    "corners[].attribution[]",
    // The daily refresh's last good check and last insert times and, when the source said, why one failed:
    // one of three fixed sentences in convex/recordsRefresh.ts REASONS.
    "corners[].changedAt",
    "corners[].checkedAt",
    "corners[].city",
    "corners[].failureReason",
    "corners[].retrievedAt",
    "corners[].slug",
    "corners[].snapshotSha256",
    "corners[].title",
    "corners[].windowEnd",
    "corners[].windowStart",
    "kernelHash",
    "kernelParity.slug",
    "whatIsReal[].items[]",
  ],
  "rooms:current": ["cornerSlug", "live.fromLeg", "live.words"],
  "rooms:open": [],
  "rooms:pushPartial": [],
  "rooms:stop": [],
  "speech:mintToken": ["model", "token"],
  "speech:usage": [],
  // The month the server computed, the leg accounts.add picked from the corner's legs, and
  // Convex's opaque paging cursors (e2e/stories.spec.ts reads one: no id, no creation time).
  "stories:list": ["continueCursor", "page[].fromLeg", "page[].monthBucket", "splitCursor"],
  "timings:p50": [],
  "timings:record": [],
};

/**
 * Every HTTP route, each read for what it returns. A new route fails the test until it is
 * read and listed here.
 */
const REVIEWED_ROUTES: Readonly<Record<string, string>> = {
  "GET /health": "{ ok: true }",
  "GET /proof": "proof:summary, whose return validator the walk below checks",
  "GET /stats": "two counts from proof:summary",
  "GET /corners/*": "a corner's snapshot fields and record count from proof:summary",
  "GET /models/*": "AR model bytes",
  "POST /clerk/scrub": "{ ok: true } or { error }",
  "POST /clerk/publish": "{ ok: true } or { error }",
  "POST /clerk/takedown": "{ ok: true } or { error }",
  "POST /photon/webhook": "a status word to Photon; the texter's own words go back by text",
};

type Validator = { type: string; value?: unknown; keys?: unknown; values?: unknown };
type Registered = {
  isPublic?: boolean;
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  exportReturns?: () => string;
};

/** Every free-text field path a validator can return, and every "any" in it. */
function freeTextPaths(validator: Validator | null, path: string, out: string[]): void {
  if (validator === null) {
    out.push(`${path || "(returns)"}: no return validator`);
    return;
  }
  switch (validator.type) {
    case "any":
      out.push(`${path || "(returns)"}: any`);
      return;
    case "object": {
      const fields = validator.value as Record<string, { fieldType: Validator }>;
      for (const [name, field] of Object.entries(fields)) {
        const at = path ? `${path}.${name}` : name;
        if (FREE_TEXT.has(name.toLowerCase()) && containsString(field.fieldType)) out.push(at);
        freeTextPaths(field.fieldType, at, out);
      }
      return;
    }
    case "union":
      for (const member of validator.value as Validator[]) freeTextPaths(member, path, out);
      return;
    case "array":
      freeTextPaths(validator.value as Validator, `${path}[]`, out);
      return;
    case "record":
      freeTextPaths((validator.values as { fieldType: Validator }).fieldType, `${path}{}`, out);
      return;
    default:
      return;
  }
}

/**
 * Every path a validator can return a string at: a plain string, an "any", or a record's keys.
 * A literal is a fixed value and is left out.
 */
function stringPaths(validator: Validator | null, path: string, out: Set<string>): void {
  const at = path || "(returns)";
  if (validator === null) return void out.add(`${at}: no return validator`);
  switch (validator.type) {
    case "string":
      return void out.add(at);
    case "any":
      return void out.add(`${at}: any`);
    case "bytes":
      // Bytes can hold text or a voice recording: read like a string.
      return void out.add(`${at}: bytes`);
    case "object":
      for (const [name, field] of Object.entries(
        validator.value as Record<string, { fieldType: Validator }>,
      ))
        stringPaths(field.fieldType, path ? `${path}.${name}` : name, out);
      return;
    case "union":
      for (const member of validator.value as Validator[]) stringPaths(member, path, out);
      return;
    case "array":
      return stringPaths(validator.value as Validator, `${path}[]`, out);
    case "record":
      stringPaths(validator.keys as Validator, `${path}{key}`, out);
      return stringPaths(
        (validator.values as { fieldType: Validator }).fieldType,
        `${path}{}`,
        out,
      );
    default:
      return;
  }
}

/**
 * Whether a field's own value can be a string: directly, or in a list, a record or a union.
 * An object's fields are checked by their own names.
 */
function containsString(validator: Validator): boolean {
  switch (validator.type) {
    case "string":
    case "any":
    case "bytes":
      return true;
    case "union":
      return (validator.value as Validator[]).some(containsString);
    case "array":
      return containsString(validator.value as Validator);
    case "record":
      return containsString((validator.values as { fieldType: Validator }).fieldType);
    default:
      return false;
  }
}

async function publicFunctions(): Promise<Map<string, Registered>> {
  const found = new Map<string, Registered>();
  for (const [file, load] of Object.entries(modules)) {
    // convex.config.ts only runs inside the Convex runtime, and registers no function.
    if (file.includes("/_generated/") || file.endsWith(".d.ts") || file === "./convex.config.ts")
      continue;
    const module = (await load()) as Record<string, unknown>;
    const name = file.replace(/^\.\//, "").replace(/\.ts$/, "");
    for (const [exported, value] of Object.entries(module)) {
      const fn = value as Registered | null;
      if (typeof fn !== "function" && typeof fn !== "object") continue;
      if (fn?.isPublic !== true || !(fn.isQuery || fn.isMutation || fn.isAction)) continue;
      found.set(`${name}:${exported}`, fn);
    }
  }
  return found;
}

/** What each public function can return that is a person's words, outside the owner paths. */
async function exposed(): Promise<{ walked: number; leaks: string[] }> {
  const functions = await publicFunctions();
  const leaks: string[] = [];
  for (const [name, fn] of functions) {
    const returns = JSON.parse(fn.exportReturns?.() ?? "null") as Validator | null;
    const paths: string[] = [];
    freeTextPaths(returns, "", paths);
    const allowed = OWNER_PATHS[name] ?? [];
    for (const path of paths) if (!allowed.includes(path)) leaks.push(`${name} -> ${path}`);
  }
  return { walked: functions.size, leaks };
}

describe("no public function returns a person's words", () => {
  // Some modules (the geospatial client) load only where the Convex global exists, which
  // convexTest sets up.
  beforeAll(() => {
    convexTest(schema, modules);
  });

  it("walks every public function, and finds words only on the owner paths", async () => {
    const { walked, leaks } = await exposed();
    expect(walked).toBeGreaterThanOrEqual(MIN_PUBLIC_FUNCTIONS);
    expect(leaks).toEqual([]);
  });

  it("returns strings only where they were read, from exactly the functions read", async () => {
    const found: Record<string, string[]> = {};
    for (const [name, fn] of await publicFunctions()) {
      const paths = new Set<string>();
      stringPaths(JSON.parse(fn.exportReturns?.() ?? "null") as Validator | null, "", paths);
      found[name] = [...paths].sort();
    }
    expect(Object.keys(found).sort()).toEqual(Object.keys(REVIEWED_STRINGS).sort());
    for (const [name, paths] of Object.entries(found))
      expect(paths, name).toEqual([...REVIEWED_STRINGS[name]].sort());
  });

  it("loads every module in convex/, so none can hide from the walk", async () => {
    const { readdirSync } = await import("node:fs");
    const { sep } = await import("node:path");
    // Every code file Convex could bundle, dot folders included: each must be one the walk
    // loads. Tests, type declarations and the generated code are not modules.
    const code = readdirSync(new URL(".", import.meta.url), { recursive: true })
      .map((f) => String(f).split(sep).join("/"))
      .filter(
        (f) =>
          /\.[cm]?[jt]sx?$/.test(f) &&
          !f.startsWith("_generated/") &&
          !/\.test\.[cm]?[jt]sx?$/.test(f) &&
          !f.endsWith(".d.ts") &&
          // The glob's own file: it registers no function.
          f !== "test.setup.ts",
      );
    expect(code.length).toBeGreaterThanOrEqual(MIN_PUBLIC_FUNCTIONS);
    const loaded = new Set(Object.keys(modules));
    expect(code.filter((f) => !loaded.has(`./${f}`))).toEqual([]);
  });

  it("serves only HTTP routes read for what they return", async () => {
    const { default: http } = await import("./http");
    const routes = http.getRoutes().map(([path, method]) => `${method} ${path}`);
    expect(routes.sort()).toEqual(Object.keys(REVIEWED_ROUTES).sort());
  });

  it("finds each owner path it allows, so a renamed path cannot pass unchecked", async () => {
    const functions = await publicFunctions();
    for (const [name, allowed] of Object.entries(OWNER_PATHS)) {
      const fn = functions.get(name);
      expect(fn, name).toBeDefined();
      const paths: string[] = [];
      freeTextPaths(JSON.parse(fn!.exportReturns!()) as Validator, "", paths);
      expect(paths, name).toEqual(allowed);
    }
  });

  it("flags a planted words field, a nested one, a missing validator and an any", () => {
    const planted = (validator: Validator | null) => {
      const out: string[] = [];
      freeTextPaths(validator, "", out);
      return out;
    };
    const str = { type: "string" };
    const obj = (value: Record<string, Validator>): Validator => ({
      type: "object",
      value: Object.fromEntries(
        Object.entries(value).map(([k, fieldType]) => [k, { fieldType, optional: false }]),
      ),
    });
    expect(planted({ type: "array", value: obj({ wordsKept: str }) })).toEqual(["[].wordsKept"]);
    expect(
      planted({ type: "union", value: [{ type: "null" }, obj({ room: obj({ words: str }) })] }),
    ).toEqual(["room.words"]);
    expect(planted(obj({ wordsKept: { type: "union", value: [str, { type: "null" }] } }))).toEqual([
      "wordsKept",
    ]);
    expect(planted(null)).toEqual(["(returns): no return validator"]);
    expect(planted(obj({ extra: { type: "any" } }))).toEqual(["extra: any"]);
    expect(planted(obj({ slug: str, count: { type: "float64" } }))).toEqual([]);
    expect(planted(obj({ words: { type: "array", value: str } }))).toEqual(["words"]);
    expect(planted(obj({ words: { type: "bytes" } }))).toEqual(["words"]);
  });
});
