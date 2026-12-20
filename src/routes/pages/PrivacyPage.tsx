import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import { PageSection, TEXT_LINK } from "../../components/PageSection";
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
      "A saved story keeps the corner, the street you came from, the turn, whether you were walking, cycling or driving, the other party, how you told it, the month, and whether you made it public.",
      "Our database also stamps the exact time of each save. The site never shows it.",
      "Told on the site or in the phone apps, a story also keeps your words, after we take out the names, plates, phone numbers, days, times, car models and words of blame we can spot. We can miss some.",
      "You see your words before you save them. On the site you can tap any word to remove it.",
      "Told by text, a story keeps no words.",
      "If you choose to show a story on the public corner, the site shows its arrow, turn and month. Our public data also says whether you were walking, cycling or driving, the other party, and how you told it.",
      "A YES by text puts the story on the corner.",
      "Your words are not public, even when the story is. One exception: in a judge room, anyone with the link to its Big screen sees your words while you tell the story.",
    ],
  },
  {
    id: "device",
    title: "Your device",
    lines: [
      "The first time you tell a story or open a Big screen, your browser or phone makes a random key and keeps it. We get only its SHA-256 hash, a code we cannot turn back into the key.",
      "We use the hash to let your device take back a story it saved, and to limit how often one device can do things that cost money or could flood the site. Those counters hold the hash with no end date.",
      "Telling a story or opening a Big screen also makes a room: a record with the hash, the corner and an end time. We delete it 24 hours after it opens, unless a story was saved from it. Then it stays with the story.",
      "In the phone apps, and in a judge room with its Big screen open, the room also holds your words while you tell the story. They are cleared when you save, stop or cancel, or about 15 seconds after the last word.",
      "Your browser also remembers your sound and motion choices, the last room at each corner and, until you close the tab, the judge room and how far you scrolled. The phone apps remember the last corner you opened.",
      "An open corner page tells us it is open, with a random id made for that tab, so that we can count the pages open now. Ids of closed tabs are cleared once a day.",
      "If you pick a point on the map to find the nearest corner, we get that point and do not save it. We never ask your device where it is.",
      "The site sets no cookies and shows no ads.",
    ],
  },
  {
    id: "voice",
    title: "Your voice",
    lines: [
      "When you speak a story, the audio goes straight from your device to AssemblyAI, which sends back the words. We do not get the audio or store it.",
      "Our AssemblyAI account is opted out of model training (last checked December 16, 2026). AssemblyAI says it then keeps no streamed audio or transcripts, only some details for logs and billing.",
      "On the site, when spoken words could mean more than one street, up to 600 characters of them and the corner's street names can go through AssemblyAI to a Gemini model, which suggests the street. You still tap it. AssemblyAI says it does not store those words.",
      "Typed words do not go to AssemblyAI or to the model.",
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
      "We send the phone number or iMessage email you enter to Photon, which runs the text line. We do not store it. We store a code made from it with a secret key.",
      "Photon gets the whole chat and keeps its own copy under its own privacy policy.",
      "We take out the names, plates, phone numbers, emails and web addresses we can spot before we store a text. We delete the rest when your story is saved, when you reply STOP, or in a cleanup that runs every 10 minutes, once 23 hours have passed.",
      "A voice note goes to AssemblyAI to become text, but only one you send after we have told you so in the chat, and only its first two minutes. We do not store the note. We ask AssemblyAI to delete the audio and the text as soon as we have read them.",
      "For each text we keep the times and Photon's ids for the message, the chat and the sender, without the words. We also keep our replies, which can name the street and the turn. These have no end date.",
      "Reply STOP to end. It deletes the words we hold and releases the line. It does not take back a story you saved. A line you never text is released after 30 minutes, and any line after 30 days.",
    ],
    links: [{ label: "Photon's privacy policy", href: "https://photon.codes/privacy" }],
  },
  {
    id: "errors",
    title: "Errors and timing",
    lines: [
      "When something breaks, Sentry gets a report. From the site it holds the place in our code, the version and the time. It never holds your words, your audio or the page's address.",
      "A report from the iPhone app also holds the kind of phone, its iOS version, its language, its memory and a random install id that Sentry's code makes.",
      "A report from the Android app holds the same kinds of details for an Android phone, and its time zone, screen size and battery level.",
      "Sentry works out a rough location from your connection, such as the country and sometimes the city, and stores it with the report. It does not store your IP address.",
      "The site sends Sentry and our database how many milliseconds a few steps took, such as hearing the first word and saving. If voice is refused, Sentry gets the reason as a fixed code.",
      "If you send feedback, Sentry gets the one choice you tapped.",
      "We do not record your screen.",
    ],
    links: [{ label: "Sentry's privacy policy", href: "https://sentry.io/privacy/" }],
  },
  {
    id: "others",
    title: "Who else gets something",
    lines: [
      "Convex runs our server code and database, and serves the site. Our code never reads your IP address, but the companies that carry the traffic can see it, as with any website.",
      "The program that checks public stories signs in through the WorkOS staging (test) environment. WorkOS gets an id for the story, its corner, whether it is public or from a judge room, our reader's version, and the kind and time of each step. It never gets your words, your audio or the hash.",
      "On an Android phone, See it on your table gives Google's viewer a link to a 3D model of the corner. The link holds nothing about you.",
      "We send your data to no one else.",
    ],
  },
  {
    id: "take-back",
    title: "Take it back",
    lines: [
      "Right after you save, tap Take it back, on the site or in the app. By text, reply TAKE BACK with the number in our Saved message.",
      "The story stops counting and leaves the corner, and its words are deleted from our database.",
      "A row with no words stays, marked as removed. It keeps the corner, the street, the turn, how you were moving, the other party, how you told it and the month.",
      "One private copy of the database, made on December 18, 2026 before a cleanup, still exists outside it. It holds the words of one story from a judge room.",
      "Once you leave that page there is no button for it, so ask on the support page.",
    ],
  },
];

const HISTORY =
  "https://github.com/StephenSook/sorry-wave/commits/main/src/routes/pages/PrivacyPage.tsx";

export function PrivacyPage() {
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
