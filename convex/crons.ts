import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("clerk sweep", { minutes: 10 }, internal.clerkData.sweepPending, {});

export default crons;
