import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { CLERK_SWEEP_MINUTES, PHOTON_SWEEP_MINUTES } from "./limits";
import { REFRESH_HOUR_UTC, REFRESH_MINUTE_UTC } from "./recordsRefresh";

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

// The crash-record refresh (docs/RECORDS-REFRESH.md): inserts new Chicago and New York records.
crons.daily(
  "records refresh",
  { hourUTC: REFRESH_HOUR_UTC, minuteUTC: REFRESH_MINUTE_UTC },
  internal.recordsRefresh.run,
  {},
);

export default crons;
