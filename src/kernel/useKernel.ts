import { useCallback, useEffect, useState } from "react";
import type { SorryKernel } from "./api";
import { loadKernel } from "./load";

let loading: Promise<SorryKernel> | null = null;

/** Loads the kernel once per page; a failed load is tried again by the next caller. */
function kernelOnce(): Promise<SorryKernel> {
  loading ??= loadKernel().then(
    (loaded) => loaded.kernel,
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/**
 * The geometry kernel in this browser, once loaded; null until then or when it fails to load.
 * One instance serves the page: every call loads its own legs and records first.
 */
export function useKernel(): SorryKernel | null {
  return useKernelLoader().kernel;
}

export function useKernelLoader() {
  const [kernel, setKernel] = useState<SorryKernel | null>(null);
  const retry = useCallback(async () => {
    const loaded = await kernelOnce().catch(() => null);
    if (loaded) setKernel(loaded);
    return loaded;
  }, []);
  useEffect(() => {
    if (kernel) return;
    const load = () => void retry();
    load();
    window.addEventListener("online", load);
    return () => window.removeEventListener("online", load);
  }, [kernel, retry]);
  return { kernel, retry };
}
