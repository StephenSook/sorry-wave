import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { expect, test } from "@playwright/test";
import { CHI } from "../e2e/loop-page";

// The deployed parser names the right road user beside a parked vehicle (docs/PARTY-IDENTITY.md).
// It asks accounts.reading, the public query whose lines the phone apps show before a save. A
// query writes nothing, so this saves no story. Without the rule in convex/parse/roadUsers.ts the parser takes
// "truck" from both sentences, and both lines say "A vehicle". Both sentences are TEST DATA.

const CASES = [
  {
    who: "A cyclist",
    text: "A cyclist next to a parked truck turned left from Roosevelt onto Halsted and almost hit me.",
  },
  {
    who: "A car",
    text: "A car next to a parked truck turned left from Roosevelt onto Halsted and almost hit me.",
  },
];

for (const { who, text } of CASES) {
  test(`the live reading names "${who}" beside a parked truck`, async ({ baseURL }) => {
    const backend = new URL(baseURL!).host.replace(/\.convex\.site$/, ".convex.cloud");
    expect(backend, "LIVE_URL is not a .convex.site address").toMatch(/\.convex\.cloud$/);
    const client = new ConvexHttpClient(`https://${backend}`);
    // Both approaches of Roosevelt Rd allow this turn, so there is one line for each. The exact
    // lines leave no room for an empty answer, a refusal or another road user's name.
    expect(await client.query(anyApi.accounts!.reading!, { cornerSlug: CHI, text })).toMatchObject({
      kind: "read",
      movement: "LEFT",
      choices: [
        { line: `${who} was turning left from the east on Roosevelt Rd.` },
        { line: `${who} was turning left from the west on Roosevelt Rd.` },
      ],
    });
  });
}
