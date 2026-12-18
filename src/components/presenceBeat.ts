import { PRESENCE_INTERVAL_MS } from "../../convex/presenceRules";

type Args = { slug: string; sessionId: string };

/**
 * One tab's "here now" session, kept across the page hiding and showing so nothing overlaps:
 * - at most one heartbeat is in flight, and the next is due an interval after it is answered;
 * - a tab is counted ("admitted") only once a heartbeat is taken, and stops being counted when
 *   it hides, closes or is refused;
 * - a goodbye goes only for a session the server took, and a late "ok" for a tab that has since
 *   hidden is answered with a goodbye, never left counted;
 * - a refused or failed heartbeat ends the session for good, whatever the tab does next. A tab
 *   refused before it was counted never says goodbye; one counted earlier says goodbye once.
 */
export class PresenceBeat {
  private wanted = false;
  private inFlight = false;
  private joined = false;
  private over = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly beat: (args: Args) => Promise<{ ok: boolean }>,
    private readonly leave: (args: Args) => Promise<unknown>,
    private readonly args: Args,
    private readonly onAdmitted: (admitted: boolean) => void,
    private readonly onStop: () => void,
  ) {}

  /** Whether this tab should count now: visible and still open. */
  want(on: boolean) {
    this.wanted = on;
    this.pump();
  }

  private pump() {
    if (this.over || this.inFlight) return;
    if (this.wanted) {
      if (this.timer === undefined) this.send();
      return;
    }
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.goodbye();
  }

  private goodbye() {
    if (!this.joined) return;
    this.joined = false;
    this.onAdmitted(false);
    this.leave(this.args).catch(() => {});
  }

  private end() {
    this.over = true;
    this.goodbye();
    this.onStop();
  }

  private send() {
    this.inFlight = true;
    this.beat(this.args).then(
      (r) => {
        this.inFlight = false;
        if (!r.ok) return this.end();
        this.joined = true;
        if (!this.wanted) return this.pump();
        this.onAdmitted(true);
        this.timer = setTimeout(() => {
          this.timer = undefined;
          if (this.wanted && !this.over) this.send();
        }, PRESENCE_INTERVAL_MS);
      },
      () => {
        this.inFlight = false;
        this.end();
      },
    );
  }
}
