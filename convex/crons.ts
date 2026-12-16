import { cronJobs } from "convex/server";

const crons = cronJobs();

// No scheduled jobs yet. Add them here, for example:
// crons.interval("record health check", { hours: 1 }, internal.health.ping, {});

export default crons;
