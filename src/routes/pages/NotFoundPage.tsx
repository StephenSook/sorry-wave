import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { Link } from "../Link";
import { paths } from "../match";

export function NotFoundPage() {
  return (
    <Page>
      <div className="flex flex-col gap-3">
        <Eyebrow>Error 404</Eyebrow>
        <PageHeading>Page not found</PageHeading>
      </div>
      <p className="max-w-prose">Nothing lives at this address.</p>
      <Link
        to={paths.home()}
        className="reticle inline-flex min-h-12 items-center gap-3 self-start border border-line px-6 font-display text-button text-ink uppercase transition-colors duration-150 ease-house [--reticle:var(--color-accent)] hover:border-accent hover:text-accent"
      >
        Back to start
      </Link>
    </Page>
  );
}
