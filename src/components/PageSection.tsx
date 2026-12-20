import type { ReactNode } from "react";

/** A titled part of a text page. Its id is an address: /about#words moves here and focuses it. */
export function PageSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      className="flex scroll-mt-8 flex-col gap-4 outline-none"
    >
      <h2
        id={`${id}-title`}
        className="font-display text-lg leading-tight font-normal tracking-[0.15em] text-ink uppercase"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The look of a link inside a text page. */
export const TEXT_LINK = "text-accent underline underline-offset-4 hover:text-ink";
