import { useState, type ReactNode } from "react";

/** A heading that opens and closes the section under it. It starts closed. */
export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="max-w-prose short-wide:col-span-full">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="group inline-flex min-h-11 items-center gap-3 text-left font-display text-button leading-snug text-accent uppercase hover:text-ink"
        >
          {title}
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rotate-45 border-r-2 border-b-2 group-aria-expanded:rotate-225"
          />
        </button>
      </h2>
      {open && <div className="mt-2 space-y-4 text-body text-ink-body">{children}</div>}
    </section>
  );
}
