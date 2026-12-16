import type { ReactNode } from "react";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import { Pending } from "../../components/Pending";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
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

export function AboutPage() {
  return (
    <Page className="gap-12">
      <PageHeading>About</PageHeading>
      <Section id="what-is-real" title="What is real">
        <Pending />
      </Section>
      <Section id="judges" title="For judges">
        <Pending />
      </Section>
    </Page>
  );
}
