/// <reference types="vite/client" />
// Browser loader for the geometry kernel. Fetches the same committed .wasm file that Convex
// compiles, instantiates it with no imports, and checks its SHA-256 against the hash
// kernel/build.sh recorded, so the browser and the server provably run the same bytes.

import kernelUrl from "../../convex/kernel/sorry_kernel.wasm?url";
import { SorryKernel, sha256Hex } from "./api";
import { KERNEL_SHA256 } from "./artifact";

/** How the module was compiled: streamed, or from bytes after a wrong MIME type. */
export type LoadPath = "streaming" | "arrayBuffer";

export interface LoadedKernel {
  kernel: SorryKernel;
  sha256: string;
  /**
   * The same value as `sha256`, under the name Convex's getKernel() uses, so code comparing
   * the two runtimes reads one field. Here it is measured from the bytes fetched.
   */
  kernelHash: string;
  bytes: number;
  via: LoadPath;
}

export interface LoadOptions {
  /** Where to fetch the .wasm file. Defaults to the bundled asset URL. */
  url?: string;
  /** Fetch to use. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

/**
 * Fetches and instantiates the kernel. Uses `WebAssembly.instantiateStreaming`, and falls back
 * to `WebAssembly.instantiate` on the bytes only when streaming is unavailable or the server
 * sent the wrong MIME type (both throw TypeError). A file that fails to compile, or whose
 * hash does not match the recorded one, rejects.
 */
export async function loadKernel(options: LoadOptions = {}): Promise<LoadedKernel> {
  const url = options.url ?? kernelUrl;
  const response = await (options.fetch ?? fetch)(url);
  if (!response.ok) {
    throw new Error(`kernel fetch failed: HTTP ${response.status} for ${url}`);
  }
  // A clone for the hash (and for the fallback), taken before streaming reads the body.
  const bytesPromise = response.clone().arrayBuffer();

  let instance: WebAssembly.Instance;
  let via: LoadPath;
  try {
    if (typeof WebAssembly.instantiateStreaming !== "function") {
      throw new TypeError("WebAssembly.instantiateStreaming is not available");
    }
    ({ instance } = await WebAssembly.instantiateStreaming(response, {}));
    via = "streaming";
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    ({ instance } = await WebAssembly.instantiate(await bytesPromise, {}));
    via = "arrayBuffer";
  }

  const bytes = await bytesPromise;
  const sha256 = await sha256Hex(bytes);
  if (sha256 !== KERNEL_SHA256) {
    throw new Error(`kernel hash ${sha256} does not match the recorded ${KERNEL_SHA256}`);
  }
  return {
    kernel: new SorryKernel(instance),
    sha256,
    kernelHash: sha256,
    bytes: bytes.byteLength,
    via,
  };
}
