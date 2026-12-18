import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../convex/_generated/api";
import { cornerLexicon } from "../../../convex/parse/corners";
import { legSide, legStreet } from "../../corner/arrow";
import type { CornerSlug } from "../corners";

/** Stories read on first load and with each "Show more". */
export const STORIES_PER_PAGE = 20;

/** One story as the stories list returns it. */
export type Story = FunctionReturnType<typeof api.stories.list>["page"][number];

const PARTY: Readonly<Record<NonNullable<Story["otherParty"]>, string>> = {
  vehicle: "A vehicle",
  // The grammar files a scooter rider under cyclist and a runner under walker.
  cyclist: "Someone on a bike or scooter",
  walker: "Someone on foot",
};

const TURN: Readonly<Record<Story["movement"], string>> = {
  STRAIGHT: "going straight",
  LEFT: "turning left",
  RIGHT: "turning right",
  U_TURN: "making a U-turn",
};

/** "2026-12" as "December 2026". The month is the finest time this page shows. */
export function storyMonth(bucket: string): string {
  const [year, month] = bucket.split("-").map(Number);
  if (!year || !month) return bucket;
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The arrow of a story in words: "A vehicle coming from the west on Roosevelt Rd, turning left." */
export function storySentence(corner: CornerSlug, story: Story): string {
  const lexicon = cornerLexicon(corner);
  const street = lexicon ? legStreet(lexicon, story.fromLeg) : story.fromLeg;
  const from = `from the ${legSide(story.fromLeg)} on ${street}, ${TURN[story.movement]}.`;
  return story.otherParty ? `${PARTY[story.otherParty]} coming ${from}` : `Coming ${from}`;
}
