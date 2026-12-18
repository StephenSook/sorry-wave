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

function containsString(validator: Validator): boolean {
  if (validator.type === "string" || validator.type === "any") return true;
  if (validator.type === "union") return (validator.value as Validator[]).some(containsString);
  return false;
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
  });
});
