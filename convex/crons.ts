import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { CLERK_SWEEP_MINUTES, PHOTON_SWEEP_MINUTES } from "./limits";
import { CORNER_WORK_CRON_CREDITS } from "./cornerWork";

const crons = cronJobs();

// The sweep runs inside Sentry cron check-ins (convex/sentryCron.ts).
crons.interval("clerk sweep", { minutes: CLERK_SWEEP_MINUTES }, internal.sentryCron.clerkSweep, {});

// Text it instead: deletes held words within a day and releases stale seats.
crons.interval("photon sweep", { minutes: PHOTON_SWEEP_MINUTES }, internal.photonSeats.sweep, {});
// Voice notes: deletes AssemblyAI transcripts a hearing left behind, and answers stuck notes.
crons.interval(
  "photon voice sweep",
  { minutes: PHOTON_SWEEP_MINUTES },
  internal.photonVoice.sweep,
  {},
);

// "N here now": clears the rows of tabs that closed without saying goodbye (convex/presence.ts).
crons.daily("presence sweep", { hourUTC: 9, minuteUTC: 41 }, internal.presence.sweep, {});

// Our street and movement scorers, as a Mastra workflow over the speech fixtures, once a day.
crons.daily("mastra scoring", { hourUTC: 11, minuteUTC: 17 }, internal.mastraEvalRun.run, {});

// "Who is already working on this corner": official pages, searched and read by Firecrawl once
// a week, within CORNER_WORK_CRON_CREDITS credits (convex/cornerWork.ts).
crons.weekly(
  "corner work",
  { dayOfWeek: "monday", hourUTC: 12, minuteUTC: 23 },
  internal.cornerWork.refresh,
  { budget: CORNER_WORK_CRON_CREDITS },
);

export default crons;
