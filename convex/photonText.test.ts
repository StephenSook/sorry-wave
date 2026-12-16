import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "./parse/corners";
import { parseFinal } from "./parse/grammar";
import {
  cornerFromWords,
  E164_ANYWHERE,
  handleKey,
  intentOf,
  normalizeHandle,
  sanitizeMessage,
  scrubThread,
  THREAD_CORNERS,
} from "./photonText";

// Every number and address here is TEST DATA (555 numbers, example.com).
const PHONE = "+14045550123";
const EMAIL = "someone@example.com";

describe("normalizeHandle", () => {
  it.each([
    ["(404) 555-0123", PHONE],
    ["404.555.0123", PHONE],
    ["1 404 555 0123", PHONE],
    ["+44 20 7946 0958", "+442079460958"],
    ["Someone@Example.com", EMAIL],
  ])("reads %s", (raw, want) => expect(normalizeHandle(raw)).toBe(want));

  it.each(["", "555-0123", "0123456789", "hello", "+0123456789", "a@b"])("refuses %j", (raw) =>
    expect(normalizeHandle(raw)).toBeNull(),
  );
});

describe("handleKey", () => {
  it("is a stable hex key that is not the number and changes with the secret", async () => {
    const a = await handleKey(PHONE, "secret-one");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await handleKey(PHONE, "secret-one")).toBe(a);
    expect(await handleKey(PHONE, "secret-two")).not.toBe(a);
    expect(a).not.toContain("4045550123");
  });
});

function message(content: Record<string, unknown>) {
  return {
    id: "pho_msg_1",
    platform: "imessage",
    status: "received",
    createdAt: "2026-12-16T18:00:00Z",
    space: { id: "pho_spc_1", kind: "direct", platform: "imessage", participantIds: ["u1"] },
    sentBy: {
      id: "pho_usr_them",
      handle: PHONE,
      kind: "person",
      platform: "imessage",
      details: {},
    },
    receivedBy: { id: "pho_usr_us", handle: "+14045559999", kind: "line", platform: "imessage" },
    addressedTo: { id: "pho_usr_us", handle: EMAIL },
    content,
    metadata: { note: `call me at ${PHONE}` },
  };
}

describe("sanitizeMessage", () => {
  const said = `A car on Frey turned right. Text me at ${PHONE} or ${EMAIL}, I'm Jordan.`;

  it("keeps ids and content types, and no handle, email or word", () => {
    const { kind, text, stored } = sanitizeMessage(
      message({ type: "text", format: "plain", text: said }),
    );
    expect(kind).toBe("text");
    expect(text).toBe(said);
    const json = JSON.stringify(stored);
    expect(json).not.toMatch(E164_ANYWHERE);
    expect(json).not.toContain("example.com");
    expect(json).not.toContain("Frey");
    expect(json).not.toContain("Jordan");
    expect(json).toContain("pho_msg_1");
    expect(json).toContain("pho_spc_1");
    expect(json).toContain("pho_usr_them");
  });

  it("finds a voice note, alone or in a group with text", () => {
    expect(sanitizeMessage(message({ type: "voice", attachmentId: "pho_att_1" }))).toMatchObject({
      kind: "voice",
      voiceAttachmentId: "pho_att_1",
    });
    const group = sanitizeMessage(
      message({
        type: "group",
        parts: [
          { type: "text", format: "plain", text: "listen" },
          {
            type: "attachment",
            attachmentId: "pho_att_2",
            metadata: { voice: { durationMs: 4000 } },
          },
        ],
      }),
    );
    expect(group).toMatchObject({ kind: "voice", voiceAttachmentId: "pho_att_2", text: "listen" });
    expect(JSON.stringify(group.stored)).not.toContain("listen");
  });

  it("reads a reaction or read receipt as nothing to answer", () => {
    expect(sanitizeMessage(message({ type: "reaction", reaction: "love" })).kind).toBe("other");
    expect(sanitizeMessage(message({ type: "message.read" })).kind).toBe("other");
    expect(sanitizeMessage(message({ type: "attachment", attachmentId: "pho_att_3" })).kind).toBe(
      "attachment",
    );
  });
});

describe("intentOf", () => {
  it.each([
    ["STOP", { kind: "stop" }],
    ["stop.", { kind: "stop" }],
    ["Yes!", { kind: "yes" }],
    ["y", { kind: "yes" }],
    ["2", { kind: "pick", index: 2 }],
    ["yes a car turned left", { kind: "words", text: "yes a car turned left" }],
  ])("reads %j", (text, want) => expect(intentOf(text)).toEqual(want));
});

type Row = { corner: string; heard: string; expect: string };
const rows: Row[] = readdirSync(new URL("../fixtures/speech/", import.meta.url))
  .filter((f) => f.endsWith(".json"))
  .flatMap(
    (f) =>
      (
        JSON.parse(readFileSync(new URL(`../fixtures/speech/${f}`, import.meta.url), "utf8")) as {
          rows: Row[];
        }
      ).rows,
  );

describe("the speech fixtures, read the way a text is read", () => {
  it("has the fixture rows", () => expect(rows.length).toBeGreaterThanOrEqual(200));

  it("scrubbing first never changes the reading at the right corner", () => {
    const changed = rows.filter((row) => {
      const lexicon = CORNER_LEXICONS[row.corner]!;
      const raw = parseFinal(row.heard, lexicon);
      const kept = parseFinal(scrubThread(row.heard), lexicon);
      if (raw.kind === "refusal" || kept.kind === "refusal") return raw.kind !== kept.kind;
      return raw.movement !== kept.movement || raw.fromStreet !== kept.fromStreet;
    });
    expect(changed.map((r) => r.heard)).toEqual([]);
  });

  it("never picks a wrong corner: it names the right one or asks", () => {
    const slugs = new Set<string>(THREAD_CORNERS.map((c) => c.slug));
    const wrong = rows.filter((row) => {
      const choice = cornerFromWords(scrubThread(row.heard));
      return slugs.has(row.corner) && choice.kind === "one" && choice.slug !== row.corner;
    });
    expect(wrong.map((r) => `${r.corner}: ${r.heard}`)).toEqual([]);
  });
});
