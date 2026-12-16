import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { CLERK_SWEEP_MINUTES } from "./limits";

const crons = cronJobs();

// The sweep runs inside Sentry cron check-ins (convex/sentryCron.ts).
crons.interval("clerk sweep", { minutes: CLERK_SWEEP_MINUTES }, internal.sentryCron.clerkSweep, {});

// Text it instead: deletes held words after a day and releases stale seats.
crons.hourly("photon sweep", { minuteUTC: 23 }, internal.photonSeats.sweep, {});

export default crons;
