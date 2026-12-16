import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { CLERK_SWEEP_MINUTES, PHOTON_SWEEP_MINUTES } from "./limits";

const crons = cronJobs();

// The sweep runs inside Sentry cron check-ins (convex/sentryCron.ts).
crons.interval("clerk sweep", { minutes: CLERK_SWEEP_MINUTES }, internal.sentryCron.clerkSweep, {});

// Text it instead: deletes held words within a day and releases stale seats.
crons.interval("photon sweep", { minutes: PHOTON_SWEEP_MINUTES }, internal.photonSeats.sweep, {});

export default crons;
