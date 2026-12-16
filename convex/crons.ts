import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { CLERK_SWEEP_MINUTES } from "./limits";

const crons = cronJobs();

// The sweep runs inside Sentry cron check-ins (convex/sentryCron.ts).
crons.interval("clerk sweep", { minutes: CLERK_SWEEP_MINUTES }, internal.sentryCron.clerkSweep, {});

export default crons;
