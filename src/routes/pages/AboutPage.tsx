import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import { PageSection, TEXT_LINK as link } from "../../components/PageSection";
import { JUDGE_SAMPLES } from "../../corner/samples";
import { judgeRoomPath } from "../judgeRoom";
import { Link } from "../Link";
import { paths } from "../match";

const sample = JUDGE_SAMPLES["chi-halsted-roosevelt"];

// Match ProofPage's HTTP origin. The local Vite and Convex servers use different ports.
function apiOrigin() {
  const backend = import.meta.env.VITE_CONVEX_URL;
  if (!backend) return null;
  if (window.location.hostname.endsWith(".convex.site")) return window.location.origin;
  const url = new URL(backend);
  if (url.port === "3210") url.port = "3211";
  url.hostname = url.hostname.replace(/\.convex\.cloud$/, ".convex.site");
  return url.origin;
}

function Sample() {
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(sample);
      setStatus("Copied");
    } catch {
      setStatus("Select the sentence and copy it by hand.");
    }
  }

  return (
    <div className="my-3 border-l-2 border-accent bg-panel px-4 py-3">
      <p className="select-all">{sample}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          className="min-h-11 cursor-pointer border border-accent px-4 font-display text-button text-accent uppercase hover:bg-accent hover:text-on-accent"
          onClick={copy}
        >
          Copy sample
        </button>
        <span role="status" className="text-sm text-ink-body">
          {status}
        </span>
      </div>
    </div>
  );
}

/**
 * Where spoken and typed words go. The model sentences appear only while this deployment
 * runs the model street check (SW_GATEWAY=1), so the page never describes a step that is off.
 */
function Words({ model, texting = false }: { model: boolean; texting?: boolean }) {
  return (
    <>
      <p>
        Your voice goes to AssemblyAI to become words. AssemblyAI is set not to train on it. We
        don&apos;t store your audio.
      </p>
      {model && (
        <p>
          On the website, when spoken words could mean more than one street, a model reached through
          AssemblyAI may mark one. It gets up to 600 characters of what you said since you tapped
          Tell what happened, and the corner&apos;s street names. You still tap the street.
        </p>
      )}
      <p>
        {model
          ? "Typed words are not sent to AssemblyAI or the model."
          : "Typed words are not sent to AssemblyAI."}
      </p>
      {texting && (
        <p>
          If you text it instead, the chat goes through Photon, which keeps its own copy. We remove
          the names, plates, phone numbers and emails we can spot, read the rest for up to 23 hours,
          and a cleanup every 10 minutes then deletes it. Voice notes go to AssemblyAI to become
          text, only after we have sent the message that says so, and only their first two minutes
          become text. We ask AssemblyAI to delete the text and the audio as soon as we have read
          it, and we don&apos;t store voice notes. A YES saves what happened, never your words. For
          your number we keep only a coded copy. Reply STOP to end and release the line.
        </p>
      )}
    </>
  );
}

/** Reads the switch from this deployment. While it loads, nothing about the model shows. */
function WordsWithSwitch() {
  const status = useQuery(api.gateway.status);
  const texting = useQuery(api.photon.status);
  return <Words model={status?.on === true} texting={texting?.on === true} />;
}

/** The judge step for texting, while this deployment has it on. */
function TextStep() {
  if (useQuery(api.photon.status)?.on !== true) return null;
  return (
    <p>
      <strong>Text it instead</strong>: send it from iMessage, so not from an Android phone. Judges
      share a few lines. If all are taken, it says so.
    </p>
  );
}

/** `connected` is false when the build has no Convex backend; then no API commands are shown. */
export function AboutPage({ connected }: { connected: boolean }) {
  const room = judgeRoomPath();
  const origin = connected ? apiOrigin() : null;

  return (
    <Page className="gap-12 text-body text-ink-body">
      <PageHeading>About</PageHeading>
      <PageSection id="what-is-real" title="What is real">
        <p>Crash counts come from public city and state crash records.</p>
        <p>Speech tests replay transcripts of generated voices. They use no human recordings.</p>
        <Link to={paths.proof()} className={`self-start ${link}`}>
          See the evidence on Proof
        </Link>
      </PageSection>
      <PageSection id="words" title="Where your words go">
        {connected ? <WordsWithSwitch /> : <Words model={false} />}
        <div className="flex flex-wrap gap-x-8 gap-y-2">
          <Link to={paths.privacy()} className={link}>
            Read the privacy page
          </Link>
          <Link to={paths.support()} className={link}>
            Get support
          </Link>
        </div>
      </PageSection>
      <PageSection id="judges" title="For judges">
        <ol className="max-w-2xl list-decimal space-y-5 pl-6 text-ink marker:font-display marker:text-accent *:border-t *:border-line *:pt-3 *:pl-2 [&>li>p]:text-ink-body">
          <li>
            <Link to={room} target="_blank" rel="noopener" className={link}>
              Open the Chicago judge room
            </Link>{" "}
            in a new tab.
            <p>Saving here leaves the public count unchanged.</p>
          </li>
          <li>
            Tap <strong>Try the sample</strong>. It types this sentence for you and draws it.
            <Sample />
          </li>
          <li>
            If it asks which way they were coming, tap{" "}
            <strong>From the west on Roosevelt Rd</strong>. Check your words and tap{" "}
            <strong>Save</strong>.
            <p>It shows Match and how many crashes on file went the same way.</p>
          </li>
          <li>
            Optional. More to try in the{" "}
            <Link to={room} target="_blank" rel="noopener" className={link}>
              judge room
            </Link>
            :
            <p>
              <strong>Tell what happened</strong>: say it aloud. This uses your microphone.
            </p>
            <p>
              <strong>Big screen</strong>: open it before you speak. Your words and arrow show there
              too.
            </p>
            {connected && <TextStep />}
            <p>
              <strong>Copy link</strong>: tap it after you save. The link lights the same crashes
              and holds none of your words.
            </p>
          </li>
          <li>
            <Link to={paths.proof()} className={link}>
              Open Proof
            </Link>
            <p>See crash counts, file hashes and kernel parity.</p>
          </li>
          <li>
            Read-only API
            <p>{origin ? "These commands also appear on Proof." : "Backend not configured."}</p>
            {origin &&
              ["proof", "stats"].map((path) => {
                const url = `${origin}/api/${path}`;
                return (
                  <a key={path} href={url} className={`mt-2 block w-fit break-all text-sm ${link}`}>
                    <code className="select-all">{`curl ${url}`}</code>
                  </a>
                );
              })}
          </li>
        </ol>
      </PageSection>
    </Page>
  );
}
