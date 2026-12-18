import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { CornerSlug } from "../routes/corners";
import { PresenceBeat } from "./presenceBeat";
import { skipsPresence } from "./presenceSkip";

/** Whether this browser can make the random ids a visit is counted under. */
function canMakeIds(): boolean {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function";
}

/** Whether this page is on screen: hidden tabs and pages being left are not. */
function useVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const read = () => setVisible(document.visibilityState === "visible");
    const gone = () => setVisible(false);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("pageshow", read);
    window.addEventListener("pagehide", gone);
    return () => {
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("pageshow", read);
      window.removeEventListener("pagehide", gone);
    };
  }, []);
  return visible;
}

function Count({ corner }: { corner: CornerSlug }) {
  const beat = useMutation(api.presence.heartbeat);
  const leave = useMutation(api.presence.leave);
  const visible = useVisible();
  // Counted once a heartbeat is taken; stopped for good once one is refused or fails.
  const [admitted, setAdmitted] = useState(false);
  const [stopped, setStopped] = useState(false);
  const session = useRef<PresenceBeat | null>(null);

  // One session per mount, kept while the page hides and shows (presenceBeat.ts). Each gets
  // its own random id, so a late goodbye from an earlier session can never remove a newer one.
  useEffect(() => {
    const args = { slug: corner, sessionId: crypto.randomUUID() };
    const s = new PresenceBeat(beat, leave, args, setAdmitted, () => setStopped(true));
    session.current = s;
    s.want(document.visibilityState === "visible");
    const gone = () => s.want(false);
    window.addEventListener("pagehide", gone);
    return () => {
      window.removeEventListener("pagehide", gone);
      s.want(false);
      session.current = null;
    };
  }, [beat, leave, corner]);

  useEffect(() => {
    session.current?.want(visible);
  }, [visible]);

  const watching = admitted && visible && !stopped;
  const here = useQuery(api.presence.hereNow, watching ? { slug: corner } : "skip");
  if (!watching || !here || here.count < 1) return null;
  return (
    // Not a live region: other people's tabs move this count, and a screen reader should not
    // queue announcements about them while someone is telling their story. It is read when reached.
    <p className="font-display text-label text-ink-dim uppercase">
      {here.more ? `${here.count}+` : here.count} here now
    </p>
  );
}

/** A count that cannot load or throws shows nothing; the page never loses anything else. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * "N here now": how many open tabs have this corner up, counted, never named. The count is all
 * the server sends (convex/presence.ts). A browser that set NO_PRESENCE_KEY (the live smoke
 * suite) sends no heartbeat and shows no count (presenceSkip.ts).
 */
export function HereNow({ corner }: { corner: CornerSlug }) {
  if (!canMakeIds() || skipsPresence()) return null;
  return (
    <Quiet>
      {/* Keyed on the corner, so a new corner starts uncounted. */}
      <Count key={corner} corner={corner} />
    </Quiet>
  );
}
