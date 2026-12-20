import { useLayoutEffect } from "react";
import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import { PageSection, TEXT_LINK } from "../../components/PageSection";
import { settleLate } from "../history";
import { Link } from "../Link";
import { paths } from "../match";

/**
 * Every sentence of this page that says what happens to someone's data. scripts/check-claims.mjs
 * reads this list and fails when a line has no entry in scripts/privacy-evidence.json, or when
 * the code an entry cites is no longer there. The app store privacy answers come from this page.
 */
const SECTIONS: readonly {
  id: string;
  title: string;
  lines: readonly string[];
  links?: readonly { label: string; href: string }[];
}[] = [
  {
    id: "stories",
    title: "A story you save",
    lines: [
      "There are no accounts. We save a story only when you tap Save, or reply YES to our text.",
      "A saved story keeps the corner, the street and the turn of the arrow we drew, whether you were walking, cycling or driving, the other party if you named one, how you told it, the month you saved it, and whether you chose to share it. We work these out from your words, so they can be wrong. If you do not say how you were moving, we put walking. If your screen showed another arrow than the one we worked out, we keep both.",
      "Our database also stamps the exact time of each save. The site never shows it.",
      "Told on the site or in the phone apps, a story also keeps your words, or the sentence we make from your taps, after we take out the names, plates, phone numbers, days, times, car models and words of blame we can spot. We can miss some.",
      "You see your words before you save them. On the site you can tap any word to keep it out of the story. When you save, we still get the whole sentence, to check the arrow, but we store only what you left in.",
      "In the phone apps, your words reach our server when you tap Review, before you choose to save, so that it can take out names and work out the arrow.",
      "Told by text, a story keeps no words.",
      "If you share a story on the public corner, the site shows its arrow, turn and month. Our public data also gives its id, whether you were walking, cycling or driving, the other party, and how you told it.",
      "When a corner gets many stories in a short time, or the whole site gets too many in a day, we can hold yours back. Then it never shows.",
      "A YES by text shares the story in the same way.",
      "A story shared in a judge room stays out of the public count and the list of stories, but our public data gives the same details about it.",
      "Your words are not public, even when the story is. One exception: in a judge room, anyone with the link to its Big screen sees your words while you tell the story.",
      "Anyone with the link to your Big screen sees the arrow and the result, before you save and even if you do not share the story.",
    ],
  },
  {
    id: "device",
    title: "Your device",
    lines: [
      "The first time you tell a story, open a Big screen or ask for a text line, your browser or phone makes a random key and keeps it if it can. We get only its SHA-256 hash, a code we cannot turn back into the key.",
      "We use the hash to let your device take back a story it saved, and to limit how often one device can do things that cost money or could flood the site. Those counters hold the hash with no end date.",
      "The hash also links the stories saved from one browser or phone to each other in our database.",
      "Telling a story or opening a Big screen also makes a room, or uses the one you have. It is a record with the hash, the corner, the arrow and an end time 24 hours after it opened. We delete it after that, unless a story was saved from it. Then it stays with the story, without the arrow.",
      "In the phone apps, and in a judge room with its Big screen open, the room also holds your words while you tell the story. They are cleared when you save, stop or cancel, or about 15 seconds after the last word.",
      "After you save, the page's address names the corner, the street and the turn. A link you copy and your browser's history hold them too.",
      "Your browser also remembers your sound and motion choices, the last room at each corner and, until you close the tab, the judge room and how far you scrolled. The phone apps remember the last corner you opened.",
      "An open corner page tells us it is open, with a random id made for that visit, so that we can count the pages open now. The id is removed when you leave, or in a daily cleanup if we did not hear you leave.",
      "If you pick a point on the map to find the nearest corner, we get that point and do not save it. We never ask your device where it is.",
      "The site sets no cookies and shows no ads.",
    ],
  },
  {
    id: "voice",
    title: "Your voice",
    lines: [
      "When you speak a story, the audio goes straight from your device to AssemblyAI, which sends back the words. We do not get the audio or store it.",
      "Our AssemblyAI account is opted out of model training (checked December 20, 2026). For an account like that, AssemblyAI's published policy says it does not keep streamed audio or transcripts. It keeps some details for logs and billing.",
      "With your audio, we send AssemblyAI the corner's street names, and from the site its landmarks, so that it hears them right.",
      "On the site, when spoken words could mean more than one street, up to 600 characters of them and the corner's street names can go through AssemblyAI to Google's Gemini model, which suggests the street. This happens before you check your words. You still tap the street. Our AssemblyAI account is set to delete those words after 1 day. Google handles them under its own terms.",
      "We set that 1 day limit on December 20, 2026, for these words and for the voice notes people text us. AssemblyAI can keep what it got before then for up to 30 days.",
      "The site and the phone apps do not send typed words to AssemblyAI or to the model.",
    ],
    links: [
      {
        label: "What AssemblyAI keeps",
        href: "https://www.assemblyai.com/docs/data-retention-and-model-training",
      },
    ],
  },
  {
    id: "text",
    title: "Text it instead",
    lines: [
      "We send the phone number or iMessage email you enter to Photon, which runs the text line. We do not store it. We store a code made from it with a secret key, Photon's ids for the line and the chat, whether you asked from a judge room, how many stories you saved by text, and when the line was given, stopped and released. These have no end date.",
      "Photon gets the whole chat and keeps its own copy under its own privacy policy.",
      "We take out the names, plates, phone numbers, emails and web addresses we can spot before we store a text. We delete the rest when your story is saved, when you reply STOP, or after 23 hours, in a cleanup that runs every 10 minutes and can run late.",
      "A voice note goes to AssemblyAI to become text, but only if our text about that went out before your note, by the times we have for both. AssemblyAI gets the whole note, and the street names and landmarks of our corners. We ask it to turn only the first two minutes into words.",
      "We do not store the note. We ask AssemblyAI to delete the audio and the text as soon as we have read them, and ask again if that fails. If AssemblyAI gets a note but we never learn its id for the text, we cannot ask. Our AssemblyAI account is set to delete audio and text after 1 day.",
      "For each text we can keep its type, its times, what became of it, and Photon's ids for the message, the chat, the sender and an attachment, without the words. We also keep our replies, which can name the street and the turn. These have no end date.",
      "A second code, made from the chat, links the stories you text us to each other, so that you can take them back.",
      "Reply STOP to end. It deletes the words we hold and releases the line. It does not take back a story you saved. A line you never text is released after 30 minutes, and any line after 30 days.",
    ],
    links: [{ label: "Photon's privacy policy", href: "https://photon.codes/privacy" }],
  },
  {
    id: "errors",
    title: "Errors and timing",
    lines: [
      "When something breaks, Sentry can get a report. From the site it holds the place in our code, the version, the time and random ids for the report. It never holds your words, your audio or the page's address.",
      "A report from the iPhone app also holds the kind of phone, its iOS version, its language, its memory and a random install id that Sentry's code makes.",
      "A report from the Android app holds the same kinds of details for an Android phone, and its time zone, screen size and battery level.",
      "Sentry works out a rough location from your connection, such as the country and sometimes the city, and stores it with the report. The reports we read hold no IP address.",
      "The site sends Sentry and our database how many milliseconds a few steps took, such as hearing the first word and saving. Sentry also gets the corner and the name of the speech model. If we are refused a voice session, Sentry gets the reason as a fixed code.",
      "If you send feedback, Sentry gets the one choice you tapped, the time and the version.",
      "We do not record your screen.",
    ],
    links: [{ label: "Sentry's privacy policy", href: "https://sentry.io/privacy/" }],
  },
  {
    id: "others",
    title: "Who else gets something",
    lines: [
      "Convex runs our server code and database, and serves the site. Our code never reads your IP address, but the companies that carry the traffic can see it, as with any website.",
      "The program that checks shared stories signs in through the WorkOS staging (test) environment. WorkOS gets the story's id, its corner, whether it was told in a judge room, our reader's version, each step of the check and the exact time you saved the story. It never gets your words, your audio or the hash.",
      "On an Android phone, See it on your table gives Google's viewer a link to a 3D model of the corner. The link names the corner, and the judge room if you are in it. It holds nothing else about you.",
      "If you email us, your address and your message arrive in a Gmail inbox, so Google holds them too. That mail has no set end date.",
      "Our code sends your words, your audio and your phone number or email to no one else.",
    ],
  },
  {
    id: "take-back",
    title: "Take it back",
    lines: [
      "Right after you save, tap Take it back, on the site or in the app. By text, reply TAKE BACK with the number in our Saved message, in the same chat, before any STOP.",
      "The story stops counting and leaves the corner, and its words are deleted from our database.",
      "A row with no words stays, marked as removed. It keeps the corner, the street, the turn, how you were moving, the other party, how you told it, the month, the exact save time, the choices you made when you saved, and its link to the hash or the chat code. WorkOS and our database keep their records of the check.",
      "Once you leave the page you saved it on, there is no button for it yet. The support page says how to ask us.",
    ],
  },
];

const HISTORY =
  "https://github.com/StephenSook/sorry-wave/commits/main/src/routes/pages/PrivacyPage.tsx";

export function PrivacyPage() {
  // This page loads after the move that opened it: finish the move's anchor and heading focus.
  useLayoutEffect(() => settleLate());
  return (
    <Page className="gap-12 text-body text-ink-body">
      <div className="flex max-w-2xl flex-col gap-4">
        <PageHeading>Privacy</PageHeading>
        <p>What Sorry Wave keeps, who else gets it, and how to take it back.</p>
        <a href={HISTORY} className={`self-start ${TEXT_LINK}`}>
          Last checked December 20, 2026. See every change.
        </a>
      </div>
      {SECTIONS.map(({ id, title, lines, links }) => (
        <PageSection key={id} id={id} title={title}>
          <ul className="max-w-2xl space-y-3 *:border-t *:border-line *:pt-3">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {links?.map(({ label, href }) => (
            <a key={href} href={href} className={`self-start ${TEXT_LINK}`}>
              {label}
            </a>
          ))}
        </PageSection>
      ))}
      <Link to={paths.support()} className={`self-start ${TEXT_LINK}`}>
        Get support
      </Link>
    </Page>
  );
}
