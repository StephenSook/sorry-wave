import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { CLERK_SWEEP_MINUTES } from "./limits";

const crons = cronJobs();

crons.interval(
  "clerk sweep",
  { minutes: CLERK_SWEEP_MINUTES },
  internal.clerkData.sweepPending,
  {},
);

export default crons;
