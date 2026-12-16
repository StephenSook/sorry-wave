/**
 * An empty frame for a part that is not built yet. It names the part when
 * given a label, and says so. It never shows sample data.
 */
export function Pending({ label, className = "min-h-48" }: { label?: string; className?: string }) {
  return (
    <div
      data-pending
      className={`reticle flex flex-col items-center justify-center gap-2 border border-line bg-panel/40 p-6 text-center ${className}`}
    >
      {label && <p className="font-display text-label text-ink-body uppercase">{label}</p>}
      <p className="text-micro text-ink-dim">Not built yet</p>
    </div>
  );
}
