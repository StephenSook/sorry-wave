// Runs inside a test page, imported through the Vite dev server by e2e/two-tabs.spec.ts. No
// page drives rooms and accounts yet, so a test drives them through a Convex client built
// here, in the browser, the same client the app uses ("convex/react", already bundled by the
// dev server). Functions are named by string so this file pulls in no server code.
import { ConvexReactClient } from "convex/react";
import type { FunctionReference } from "convex/server";

const mutation = (name: string) => name as unknown as FunctionReference<"mutation">;
const query = (name: string) => name as unknown as FunctionReference<"query">;

/** One corners.live result, as far as the test reads it. */
export interface LiveUpdate {
  neighboursPublic: number;
  room?: {
    live: {
      landed?: {
        accountId: string;
        matchCount: number;
        stamp: string;
        basis: string;
        held: boolean;
      };
    } | null;
  } | null;
}

export interface RoomTab {
  /** Every corners.live result this tab has received, in order. */
  updates: (LiveUpdate | null)[];
  run(name: string, args: Record<string, unknown>): Promise<unknown>;
  watchLive(slug: string, roomId: string): void;
  close(): Promise<void>;
}

export function connect(url: string): RoomTab {
  const client = new ConvexReactClient(url);
  const updates: (LiveUpdate | null)[] = [];
  return {
    updates,
    run: (name, args) => client.mutation(mutation(name), args),
    watchLive(slug, roomId) {
      const watch = client.watchQuery(query("corners:live"), { slug, roomId });
      watch.onUpdate(() => {
        const value = watch.localQueryResult() as LiveUpdate | null | undefined;
        if (value !== undefined) updates.push(value);
      });
    },
    close: () => client.close(),
  };
}
