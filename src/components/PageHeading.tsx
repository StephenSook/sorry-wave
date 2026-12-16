import type { ReactNode } from "react";

/**
 * The one h1 of a page. The router moves focus here after a move, so a screen
 * reader says where the reader has landed.
 */
export function PageHeading({
  children,
  className = "text-title",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <h1
      data-page-title
      tabIndex={-1}
      className={`font-display text-balance text-ink uppercase outline-none ${className}`}
    >
      {children}
    </h1>
  );
}

/** The small capital label above a heading. */
export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="font-display text-label text-ink-dim uppercase">{children}</p>;
}
