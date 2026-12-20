import { useLayoutEffect } from "react";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import { TEXT_LINK } from "../../components/PageSection";
import { settleLate } from "../history";
import { Link } from "../Link";
import { paths } from "../match";

const ISSUES = "https://github.com/StephenSook/sorry-wave/issues";
/** GitHub's private form. scripts/check-claims.mjs holds this page and SECURITY.md to it. */
const PRIVATE_REPORT = "https://github.com/StephenSook/sorry-wave/security/advisories/new";

/** The public support address. Null shows nothing about email. */
const SUPPORT_EMAIL: string | null = "stephensookra@gmail.com";

export function SupportPage({ email = SUPPORT_EMAIL }: { email?: string | null }) {
  // This page loads after the move that opened it: finish the move's anchor and heading focus.
  useLayoutEffect(() => settleLate());
  return (
    <Page className="text-body text-ink-body">
      <PageHeading>Support</PageHeading>
      <p className="max-w-2xl">
        Something wrong, or a question?{" "}
        {email === null ? (
          "Open"
        ) : (
          <>
            Write to{" "}
            {/* One long word: it may break anywhere, so a 320 px phone with a big font needs no
                sideways scroll. */}
            <a href={`mailto:${email}`} className={`break-all ${TEXT_LINK}`}>
              {email}
            </a>
            . You need no account for that. Or open
          </>
        )}{" "}
        an issue on GitHub. You need a free GitHub account.
      </p>
      <a
        href={ISSUES}
        className="inline-flex min-h-12 items-center self-start border border-accent px-6 font-display text-button text-accent uppercase hover:bg-accent hover:text-on-accent"
      >
        Open an issue
      </a>
      <ul className="max-w-2xl space-y-3 *:border-t *:border-line *:pt-3">
        <li>Issues are public. Leave out your phone number and anything private.</li>
        <li>
          To take back a story after you left its page, {email !== null && "write to us, or "}open
          an issue that says only &quot;take back request&quot;. Do not describe the story there. We
          keep no name with a story, so we may not be able to find yours.
        </li>
        <li>
          Found a security problem? Do not open an issue.{" "}
          <a href={PRIVATE_REPORT} className={TEXT_LINK}>
            Report it privately on GitHub
          </a>
          .
        </li>
      </ul>
      <Link to={paths.privacy()} className={`self-start ${TEXT_LINK}`}>
        Read the privacy page
      </Link>
    </Page>
  );
}
