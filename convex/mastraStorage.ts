/**
 * Mastra's Convex storage, kept internal. `@mastra/convex/server` exports `mastraStorage` as a
 * public mutation with no auth, which would let any browser read or erase every stored run, so
 * it is never exported from here. Its handler runs inside an internal mutation instead, called
 * from the Node action through `ctx` (convex/mastraEvalRun.ts), so the deployment holds no admin key.
 */
import { mastraStorage } from "@mastra/convex/server";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

type StorageHandler = (ctx: unknown, request: unknown) => Promise<unknown>;

/** The handler inside Mastra's public mutation, reached without registering that mutation. */
export function storageHandler(): StorageHandler {
  const handler = (mastraStorage as unknown as { _handler?: unknown })._handler;
  if (typeof handler !== "function") {
    throw new Error("@mastra/convex: storage handler not found; check the pinned version");
  }
  return handler as StorageHandler;
}

export const handle = internalMutation({
  args: v.any(),
  returns: v.any(),
  handler: async (ctx, request) => await storageHandler()(ctx, request),
});
