import { expect, test, type CDPSession, type Page } from "@playwright/test";

// Lab timings for the judge door corner, on the deployed site (LIVE_URL picks the target).
// Each test starts a fresh browser context, so nothing is cached. It prints FCP, LCP, CLS,
// bb:core-ready, the slowest canvas frame and the bytes moved, then checks the plan's targets:
//   laptop (no throttling): core-ready under 2.0 s, FCP at most 1.0 s, LCP at most 1.5 s,
//   CLS at most 0.02, canvas work at most 6 ms a frame, under 1 MB moved;
//   Fast 4G with 4x CPU slowdown: core-ready under 3.5 s.
// These are lab numbers from one machine and one run, not field data.
// Both tests carry the @perf tag: scripts/deploy.sh runs them after the functional live checks,
// so the first cold request to a just-uploaded deployment is not the one timed.

const JUDGE_DOOR = "/c/chi-halsted-roosevelt";

/** Chrome DevTools' "Fast 4G" preset: 9 Mbps down, 1.5 Mbps up, each times 0.9; 165 ms latency. */
const FAST_4G = {
  offline: false,
  downloadThroughput: ((9 * 1000 * 1000) / 8) * 0.9,
  uploadThroughput: ((1.5 * 1000 * 1000) / 8) * 0.9,
  latency: 60 * 2.75,
};

interface Numbers {
  fcpMs: number;
  lcpMs: number;
  cls: number;
  coreReadyMs: number;
  canvasMaxMs: number;
  canvasFrames: number;
  httpBytes: number;
  socketBytes: number;
}

async function watchBytes(cdp: CDPSession) {
  const moved = { http: 0, socket: 0 };
  await cdp.send("Network.enable");
  cdp.on("Network.loadingFinished", (e) => {
    moved.http += e.encodedDataLength;
  });
  cdp.on("Network.webSocketFrameReceived", (e) => {
    moved.socket += e.response.payloadData.length;
  });
  cdp.on("Network.webSocketFrameSent", (e) => {
    moved.socket += e.response.payloadData.length;
  });
  return moved;
}

async function openJudgeDoor(page: Page, cdp: CDPSession): Promise<Numbers> {
  const moved = await watchBytes(cdp);
  await page.addInitScript(() => {
    const perf = { lcp: 0, cls: 0 };
    (window as unknown as { __perf: typeof perf }).__perf = perf;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) perf.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!e.hadRecentInput) perf.cls += e.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(JUDGE_DOOR);
  // Wait for the intro to finish, so CLS and canvas numbers cover the whole of it.
  await page.waitForFunction(
    () => {
      const probe = (window as unknown as { __corner?: { motion: { endedAt: number | null }[] } })
        .__corner;
      const ready = performance.getEntriesByName("bb:core-ready", "mark").length === 1;
      return (
        ready && probe !== undefined && probe.motion.filter((m) => m.endedAt !== null).length >= 2
      );
    },
    null,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(500);
  const inPage = await page.evaluate(() => {
    const w = window as unknown as {
      __perf: { lcp: number; cls: number };
      __corner: { canvas: { maxMs: number; frames: number } };
    };
    return {
      fcpMs: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? Number.NaN,
      lcpMs: w.__perf.lcp,
      cls: w.__perf.cls,
      coreReadyMs: performance.getEntriesByName("bb:core-ready", "mark")[0].startTime,
      canvasMaxMs: w.__corner.canvas.maxMs,
      canvasFrames: w.__corner.canvas.frames,
    };
  });
  return { ...inPage, httpBytes: moved.http, socketBytes: moved.socket };
}

/** A run that measured nothing must fail, not pass on zeros: LCP, FCP and canvas frames exist. */
function expectMeasured(n: Numbers): void {
  expect(n.fcpMs, "FCP was measured").toBeGreaterThan(0);
  expect(n.lcpMs, "LCP was measured").toBeGreaterThan(0);
  expect(n.canvasFrames, "canvas frames were counted").toBeGreaterThan(0);
  expect(n.httpBytes, "bytes were counted").toBeGreaterThan(0);
}

function report(label: string, n: Numbers): void {
  const line =
    `${label}: FCP ${n.fcpMs.toFixed(0)} ms, LCP ${n.lcpMs.toFixed(0)} ms, ` +
    `core-ready ${n.coreReadyMs.toFixed(0)} ms, CLS ${n.cls.toFixed(4)}, ` +
    `canvas max ${n.canvasMaxMs.toFixed(2)} ms over ${n.canvasFrames} frames, ` +
    `moved ${((n.httpBytes + n.socketBytes) / 1024).toFixed(0)} KB ` +
    `(http ${(n.httpBytes / 1024).toFixed(0)} KB, socket ${(n.socketBytes / 1024).toFixed(0)} KB)`;
  console.log(line);
  test.info().annotations.push({ type: label, description: line });
}

test("judge door on a laptop profile", { tag: "@perf" }, async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  const n = await openJudgeDoor(page, cdp);
  report("laptop", n);
  expectMeasured(n);
  expect(n.coreReadyMs).toBeLessThan(2000);
  expect(n.fcpMs).toBeLessThanOrEqual(1000);
  expect(n.lcpMs).toBeLessThanOrEqual(1500);
  expect(n.cls).toBeLessThanOrEqual(0.02);
  expect(n.canvasMaxMs).toBeLessThanOrEqual(6);
  expect(n.httpBytes + n.socketBytes).toBeLessThan(1024 * 1024);
});

test("judge door on Fast 4G with a 4x slower CPU", { tag: "@perf" }, async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", FAST_4G);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const n = await openJudgeDoor(page, cdp);
  report("fast-4g-4x-cpu", n);
  expectMeasured(n);
  expect(n.coreReadyMs).toBeLessThan(3500);
});
