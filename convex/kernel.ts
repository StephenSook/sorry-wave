// The geometry kernel inside Convex. The bundler compiles the imported .wasm file into a
// WebAssembly.Module (see convex/wasm.d.ts); this is the same committed file the browser
// fetches in src/kernel/load.ts.

import { v } from "convex/values";
import { query } from "./_generated/server";
import kernelModule from "./kernel/sorry_kernel.wasm";
import { SorryKernel } from "../src/kernel/api";
import { KERNEL_SHA256 } from "../src/kernel/artifact";
import { runFixture } from "../src/kernel/fixture";

/**
 * A fresh kernel instance. One per call, never cached: the kernel holds the loaded legs and
 * records as mutable state, and a query must not depend on what an earlier call left there.
 */
export async function instantiateKernel(): Promise<SorryKernel> {
  return new SorryKernel(await WebAssembly.instantiate(kernelModule, {}));
}

/**
 * Proves the kernel runs here: its ABI version, the SHA-256 of the committed .wasm file this
 * deployment was bundled from (recorded by kernel/build.sh, checked against the file by
 * kernel/kernel.test.ts), and its answers on the synthetic fixture.
 */
export const selfTest = query({
  args: {},
  returns: v.object({
    abiVersion: v.number(),
    sha256: v.string(),
    records: v.number(),
    countsByKey: v.array(v.number()),
    withinRadius40: v.number(),
  }),
  handler: async () => {
    const kernel = await instantiateKernel();
    return { abiVersion: kernel.abiVersion, sha256: KERNEL_SHA256, ...runFixture(kernel) };
  },
});
