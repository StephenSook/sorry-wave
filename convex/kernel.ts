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
 * Proves the kernel runs here: its ABI version, its answers on the synthetic fixture, and
 * `buildSha256`, the SHA-256 that kernel/build.sh RECORDED for the committed .wasm file
 * (src/kernel/artifact.ts). It is not measured from the module this deployment loaded: the
 * Convex bundler hands over a compiled WebAssembly.Module, not its bytes. kernel/kernel.test.ts
 * checks the recorded hash against the file, and the browser loader measures its own copy.
 */
export const selfTest = query({
  args: {},
  returns: v.object({
    abiVersion: v.number(),
    buildSha256: v.string(),
    records: v.number(),
    countsByKey: v.array(v.number()),
    withinRadius40: v.number(),
  }),
  handler: async () => {
    const kernel = await instantiateKernel();
    return { abiVersion: kernel.abiVersion, buildSha256: KERNEL_SHA256, ...runFixture(kernel) };
  },
});
