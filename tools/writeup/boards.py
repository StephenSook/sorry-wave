"""Board copy and layout for the README write-up images.

Every number comes from docs/facts.json, or for a capture from the live site (capture.live_counts).
"""

import json
import re
from dataclasses import dataclass
from html import escape

from capture import NEVER, SITE, TOTAL, require

BAD = re.compile(r"[;–—‘’“”]")
HOST = SITE.removeprefix("https://")
CHI_CREDIT = "City of Chicago crash data, Chicago Police Department. © OpenStreetMap contributors, ODbL"

# Product words each loop box names, the shipped file that shows them, and the line to find.
# A line whose whole text equals the needle wins over one that merely contains it.
LOOP_WORDS = [
    ("Tell what happened", "src/components/TalkControl.tsx", '"Tell what happened"'),
    ("Type it", "src/components/TalkControl.tsx", "Type it"),
    ("Text it instead", "src/components/TextItInstead.tsx", "Text it instead"),
    ("Tap a street", "src/components/LoopPanel.tsx", "Which way were they coming? Tap a street."),
    ("Check your words", "src/components/ConsentSheet.tsx", "Check your words"),
    ("Save", "src/components/ConsentSheet.tsx", "Save"),
    ("Reply YES", "convex/photonText.ts", "return `Reply YES to put it on"),
    ("Match", "src/components/TalkControl.tsx", 'stamp: "MATCH"'),
]
# Each architecture box label, and a line of shipped code that does what it says.
ARCH_WORDS = [
    ("React", "src/main.tsx", "createRoot(container"),
    ("Convex", "convex/convex.config.ts", "defineApp({"),
    ("static hosting", "convex/convex.config.ts", "app.use(staticHosting"),
    ("Queries", "convex/corners.ts", "export const pile = query({"),
    ("mutations", "convex/accounts.ts", "export const add = mutation({"),
    ("actions", "convex/speech.ts", "export const mintToken = action({"),
    ("crons", "convex/crons.ts", "const crons = cronJobs();"),
    ("components", "convex/convex.config.ts", "app.use(presence);"),
    ("AssemblyAI", "src/speech/stream.ts", "new sdk.StreamingTranscriber(params)"),
    ("Speech to text", "convex/speech.ts", 'TOKEN_URL = "https://token.assemblyai.com/v1/token"'),
    ("Photon", "convex/convex.config.ts", "app.use(photon);"),
    ("The text line", "convex/photonSeats.ts", "assignments.create({"),
    ("WorkOS Agent Auth", "convex/clerk.ts", "clerk.workos.agents.mintToken({"),
    ("staging (test)", "src/routes/pages/ProofPage.tsx", "WorkOS clerk (staging)"),
    ("Mastra", "convex/mastraEvalRun.ts", "const workflow = createWorkflow({"),
    ("scorers, daily", "convex/crons.ts", 'crons.daily("mastra scoring"'),
    ("Sentry", "src/sentry.ts", "Sentry.init({"),
    ("cron check-ins", "convex/sentryCron.ts", 'sendCheckIn(url, checkInId, "in_progress", config)'),
]


def facts_of(root):
    """facts.json rows by name. A repeated name is an error."""
    facts = {}
    for row in json.loads((root / "docs/facts.json").read_text()):
        require(row["name"] not in facts, f"facts.json repeats {row['name']}")
        facts[row["name"]] = row["value"]
        # A crash count's day on file: scripts/check-facts.mjs fails a count without it.
        if "asOf" in row:
            facts[row["name"] + " as of"] = row["asOf"]
    return facts


def sample_of(root):
    """The Chicago judge sample, read from the shipped source."""
    text = (root / "src/corner/samples.ts").read_text()
    found = re.findall(r'"chi-halsted-roosevelt":\s*"([^"]+)"', text)
    require(len(found) == 1, "Chicago sample not found once")
    return found[0]


def evidence(root, source, words):
    """file:line for each word's proof. Fails when a word is not in the diagram or its line is gone."""
    lines = []
    for word, path, *needle in words:
        needle = needle[0] if needle else word
        require(word in source, f"Diagram lacks {word!r}")
        text = (root / path).read_text().splitlines()
        exact = [i for i, line in enumerate(text, 1) if line.strip() == needle]
        hits = exact or [i for i, line in enumerate(text, 1) if needle in line]
        require(hits, f"{needle!r} is not in {path}")
        lines.append(f"{word}: {path}:{hits[0]}")
    return lines


@dataclass
class Board:
    name: str
    title: str
    sub: str
    body: str
    source: str
    caption: str
    height: int
    kind: str
    detail: str
    style: str = ""
    lossless: bool = False
    proof: tuple = ()

    def html(self):
        head = f"<header><h1>{escape(self.title)}</h1>"
        if self.sub:
            head += f"<p>{escape(self.sub)}</p>"
        head += "</header>"
        return f"""<!doctype html><html lang="en"><meta charset="utf-8">
        <link rel="stylesheet" href="boards.css">
        <body class="{self.style}">{head}<main>{self.body}</main>
        <footer><span><b>Sorry Wave</b>{escape(self.kind)}</span>
        <span>{escape(self.source)}</span></footer></body></html>"""


def strip(shots, labels):
    """Captures side by side at one height, each as wide as its own shape."""
    aspects = [shots[k]["clip"]["width"] / shots[k]["clip"]["height"] for k, _ in labels]
    height = (1200 - 80 - 22 * (len(labels) - 1)) / sum(aspects)
    cells = "".join(
        f'<div style="width:{height * a:.2f}px"><div class="lab"><i>{i}</i>{escape(text)}</div>'
        f'<img src="{key}.png" alt="{key}"></div>'
        for i, ((key, text), a) in enumerate(zip(labels, aspects), 1)
    )
    return f'<div class="row">{cells}</div>', height


def unbroken(text):
    """Escaped text whose dates never break over two lines."""
    return re.sub(r"\d{4}-\d{2}-\d{2}", r'<span style="white-space:nowrap">\g<0></span>', escape(text))


def check_words(name, *texts):
    for text in texts:
        bad = BAD.search(text) or NEVER.search(text)
        require(not bad, f"{name}: forbidden text {bad and bad.group(0)!r}")


def boards(root, shots, live):
    facts = facts_of(root)
    corners = facts["Snapshot corners"]
    require(corners == facts["Routed corners"], "Snapshot and routed corners differ")
    slugs = [k.removesuffix(" crash records") for k in facts if k.endswith(" crash records") and "-" in k]
    require(len(slugs) == corners, f"Expected {corners} corners, found {slugs}")
    total = facts["Crash records at all corners"]
    require(sum(facts[s + " crash records"] for s in slugs) == total, "Corner counts do not add up")
    radii = {facts[s + " radius (m)"] for s in slugs}
    require(len(radii) == 1, "Corners use different radii")
    radius = radii.pop()
    ga = facts["ga-chastain-frey crash records"]
    first = facts["ga-chastain-frey first date"][:4]
    last = facts["ga-chastain-frey last date"][:4]
    chi = live["chi-halsted-roosevelt crash records"]
    total_day = facts["Crash records at all corners as of"]
    ga_day = facts["ga-chastain-frey crash records as of"]
    chi_day = live["chi-halsted-roosevelt crash records as of"]

    body, height = strip(
        shots,
        [
            ("corner", "Crashes on file"),
            ("judge", "Draw it, tap a street"),
            ("proof", "Proof"),
        ],
    )
    yield Board(
        "screens",
        "Three screens from the live site.",
        "",
        body,
        "/c/ga-chastain-frey · /c/chi-halsted-roosevelt?judge · /proof",
        "The live site: Chastain Rd and Frey Rd with its crash marks, the judge room asking which street, and the top of Proof.",
        round(height + 238),
        f"Real captures of {HOST} at 2x",
        f"{SITE}/c/ga-chastain-frey, {SITE}/c/chi-halsted-roosevelt?judge (stopped before Save), {SITE}/proof",
    )
    source = (root / "docs/diagrams/loop.mmd").read_text()
    loop_lines = evidence(root, source, LOOP_WORDS)
    yield Board(
        "loop",
        "One near miss, from telling to checked.",
        "",
        '<div class="diagram" data-name="loop"></div>',
        "docs/diagrams/loop.mmd",
        "Tell what happened, see the arrow drawn on the real corner, check it, and it lands beside the crashes on file.",
        420,
        "Every box names a step in the product",
        "`docs/diagrams/loop.mmd`. Each product word in a box is found in shipped code (list below).",
        style="flow",
        lossless=True,
        proof=tuple(loop_lines),
    )
    yield Board(
        "years",
        "Crashes rise by date.",
        f"Halsted St x Roosevelt Rd: {chi} of {chi} records as of {chi_day}. Higher is later. Arrow: approach. Dot: location only.",
        '<img src="years.png" alt="years">',
        CHI_CREDIT,
        f"The Years view at Halsted St and Roosevelt Rd: all {chi} crashes on file as of {chi_day}, each at the height of its date. Higher is later.",
        980,
        "Live capture at 2x",
        f"{SITE}/c/chi-halsted-roosevelt, Years, Full width. The legend row below the slider is cropped out.",
    )
    source = (root / "docs/diagrams/architecture.mmd").read_text()
    arch_lines = evidence(root, source, ARCH_WORDS)
    yield Board(
        "architecture",
        "How it fits together.",
        "",
        '<div class="diagram" data-name="architecture"></div>',
        "docs/diagrams/architecture.mmd",
        "Convex runs the app. AssemblyAI hears speech, Photon carries texts, a WorkOS agent clerks, Mastra runs scorers daily, Sentry catches errors.",
        580,
        "Every box is grepped in convex/ and src/",
        "`docs/diagrams/architecture.mmd`. Each box label is found in shipped code (list below).",
        style="arch",
        lossless=True,
        proof=tuple(arch_lines),
    )
    cards = [
        (f"{corners}", "corners on the live site, each with its crash records"),
        (f"{total:,}", f"crash records on file at those corners as of {total_day}"),
        (f"{ga}", f"on file as of {ga_day} within {radius} m of Chastain Rd and Frey Rd, {first} to {last}"),
        (f"{radius}<small>m</small>", "the circle each count covers, around the corner's centre"),
    ]
    yield Board(
        "numbers",
        "What is on file.",
        "Every number here is read from docs/facts.json when this image is built.",
        '<div class="cards">'
        + "".join(f'<div><div class="big">{n}</div><p>{unbroken(t)}</p></div>' for n, t in cards)
        + "</div>",
        "docs/facts.json",
        f"{corners} corners, {total:,} crash records on file as of {total_day}. Chastain Rd and Frey Rd has {ga} of them as of {ga_day}. From docs/facts.json.",
        500,
        "Numbers read from docs/facts.json",
        "`docs/facts.json` keys: `Snapshot corners` (checked against `Routed corners`), "
        "`Crash records at all corners` (checked against the sum of each corner's `crash records`), "
        "`ga-chastain-frey crash records`, `ga-chastain-frey first date`, `ga-chastain-frey last date`, "
        "and each corner's `radius (m)` (all four must match)",
        lossless=True,
    )


def extras(facts, live, sample):
    """Captions for the hero and the full-size captures that sit beside the boards."""
    chi = facts["chi-halsted-roosevelt crash records"]
    ga = live["ga-chastain-frey crash records"]
    radius = facts["ga-chastain-frey radius (m)"]
    total = live[TOTAL]
    corners = facts["Snapshot corners"]
    chi_day = facts["chi-halsted-roosevelt crash records as of"]
    ga_day = live["ga-chastain-frey crash records as of"]
    total_day = live[TOTAL + " as of"]
    require(sample.startswith("A car on Roosevelt"), "Sample changed")
    return {
        "hero": f"Halsted St and Roosevelt Rd, Chicago: {chi} crash records on file as of {chi_day}, each raised to the height of its date over a lidar scan.",
        "screen-corner": f"Chastain Rd and Frey Rd on the live site: {ga} crashes on file as of {ga_day} within {radius} m. Each mark shows how many crashes it groups.",
        "screen-judge": "The judge room after Type it, the site's own sample sentence and Draw it: two arrows, and Which way were they coming?",
        "screen-proof": f"The top of Proof: Nobody's words are ever public, and {total:,} crash records at {corners} corners as of {total_day}.",
    }
