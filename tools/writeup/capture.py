"""Capture the deployed site at double pixel density.

Each capture clicks only what a visitor clicks. Nothing here presses Save, sends a text or
turns on an optional layer. The judge room runs in its own browser context, so its state
never reaches a public capture.
"""

import hashlib
import io
import re
from pathlib import Path

from PIL import Image

SITE = "https://moonlit-salmon-276.convex.site"
VIEWPORT = {"width": 1440, "height": 900}
# Buttons a capture may press, by accessible name. Save is not on the list.
PRESSABLE = {"Type it", "Use the sample", "Draw it", "Years", "Full width"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def rating_words():
    """The site's own list of words that rate a corner (src/kernel/ratingWords.ts)."""
    source = (Path(__file__).resolve().parents[2] / "src/kernel/ratingWords.ts").read_text()
    found = re.findall(r"/\\b\(([^)]*)\)\\b/i", source)
    require(len(found) == 1, "RATING_WORDS changed shape")
    words = found[0].split("|")
    require({"safe", "dangerous", "risk", "score"} <= set(words), "RATING_WORDS lost a word")
    return words


# Words no board or caption may carry: the site's rating words, plus a density map by name.
NEVER = re.compile(r"\b(" + "|".join(rating_words() + ["heat ?maps?", "pile up"]) + r")\b", re.I)
# Words no capture may show. The score family is left out only because /proof says its speech
# tests are "scored daily", which grades the parser, not a corner.
CLIP_NEVER = re.compile(
    r"\b("
    + "|".join([w for w in rating_words() if not w.startswith("score")] + ["heat ?maps?", "pile up"])
    + r")\b",
    re.I,
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


# The page text whose boxes fall inside a clip (document coordinates).
TEXT_IN = """clip => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const out = []
  let node
  while ((node = walker.nextNode())) {
    const el = node.parentElement
    if (!el || el.closest('script,style,[aria-hidden=true],.sr-only')) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const hit = [...range.getClientRects()].some(r => r.width > 0 &&
      r.left + scrollX < clip.x + clip.width && r.right + scrollX > clip.x &&
      r.top + scrollY < clip.y + clip.height && r.bottom + scrollY > clip.y)
    if (hit && node.nodeValue.trim()) out.push(node.nodeValue.trim())
  }
  for (const box of document.querySelectorAll('textarea')) {
    const r = box.getBoundingClientRect()
    if (r.left + scrollX < clip.x + clip.width && r.top + scrollY < clip.y + clip.height)
      out.push(box.value)
  }
  return out.join(' ').replace(/\\s+/g, ' ')
}"""

# Document box of an element found by a script that returns it.
BOX = """el => { const r = el.getBoundingClientRect()
  return {x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height} }"""


TOTAL = "Crash records at all corners"
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def live_counts(browser, facts):
    """Each captured count and its day as the site's public API gives them now, by facts.json name.

    A daily job adds new Chicago and New York records (docs/RECORDS-REFRESH.md), so the site can
    hold more than docs/facts.json, never less. The Georgia file is updated by hand: the same.
    """
    context = browser.new_context()
    live = {}
    for name, path in (
        ("ga-chastain-frey crash records", "/api/corners/ga-chastain-frey/counts"),
        ("chi-halsted-roosevelt crash records", "/api/corners/chi-halsted-roosevelt/counts"),
        (TOTAL, "/api/stats"),
    ):
        response = context.request.get(SITE + path)
        require(response.ok, f"{path} answered {response.status}")
        got = response.json()
        count, day = got["records"], (got["as_of"] or "")[:10]
        require(re.fullmatch(r"\d{4}-\d{2}-\d{2}", day), f"{path} gives no day")
        least, since = facts[name], facts[name + " as of"]
        require(count >= least and day >= since, f"{path}: {count} as of {day}, below docs/facts.json")
        if name.startswith("ga-"):
            require((count, day) == (least, since), f"{path}: {count} as of {day}, not docs/facts.json")
        live[name], live[name + " as of"] = count, day
    context.close()
    return live


def count_line(slug, facts, live):
    """The start of a corner's count line: "384 crashes on file as of Dec 16, 2026, within 40 m"."""
    year, month, day = live[slug + " crash records as of"].split("-")
    shown = f"{MONTHS[int(month) - 1]} {int(day)}, {year}"
    count, radius = live[slug + " crash records"], facts[slug + " radius (m)"]
    return f"{count} crashes on file as of {shown}, within {radius} m"


class Session:
    """One browser context: its own storage, so a judge room never leaks into another capture."""

    def __init__(self, browser):
        self.context = browser.new_context(
            viewport=VIEWPORT, device_scale_factor=2, reduced_motion="no-preference"
        )
        self.page = self.context.new_page()
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on(
            "console", lambda m: self.errors.append(m.text) if m.type == "error" else None
        )
        self.pressed = []

    def open(self, path):
        response = self.page.goto(SITE + path, wait_until="networkidle")
        require(response is not None and response.ok, f"{path} did not load")
        self.page.evaluate("document.fonts.ready")

    def press(self, role, name):
        require(name in PRESSABLE, f"Refusing to press {name}")
        target = self.page.get_by_role(role, name=re.compile("^" + re.escape(name), re.I))
        require(target.count() == 1, f"Expected one {role} named {name}")
        if role == "radio":
            target.check()
        else:
            target.click()
        self.pressed.append(name)

    def visible(self, text):
        return self.page.get_by_text(text, exact=False).first.is_visible()

    def box(self, script):
        return self.page.evaluate_handle(script).evaluate(BOX)

    def shot(self, clip, name, work):
        clip = {k: round(v) for k, v in clip.items()}
        text = self.page.evaluate(TEXT_IN, clip)
        bad = CLIP_NEVER.search(text)
        require(not bad, f"{name}: the clip shows {bad and bad.group(0)!r}")
        data = self.page.screenshot(clip=clip, full_page=True)
        path = work / (name + ".png")
        path.write_bytes(data)
        with Image.open(io.BytesIO(data)) as im:
            require(im.size == (clip["width"] * 2, clip["height"] * 2), f"{name}: not 2x")
        return {"path": path, "clip": clip, "text": text, "sha256": digest(data)}

    def close(self):
        require(not self.errors, f"Console errors: {self.errors}")
        require("Save" not in self.pressed, "Save was pressed")
        self.context.close()


def bright(path, box=None, floor=200):
    """Counts near-white or accent pixels: marks, numbers and arrows, not the dark ground."""
    with Image.open(path) as im:
        im = im.convert("RGB")
        if box:
            im = im.crop(box)
        return sum(1 for r, g, b in im.getdata() if (r > floor and g > floor) or (r > floor and g > 150 and b < 120))


# The drawing frame: the nearest ancestor of the Now | Years switch that holds a canvas.
FRAME = """() => { let e = document.querySelector('[role=radiogroup][aria-label=View]')
  while (e && !e.querySelector('canvas')) e = e.parentElement
  return e }"""


def by_text(pattern, tags="p,div,span,h1,h2"):
    return f"""() => [...document.querySelectorAll('{tags}')]
      .filter(e => {pattern}.test(e.textContent) && e.offsetParent !== null)
      .sort((a, b) => a.textContent.length - b.textContent.length)[0]"""


def corner_clip(session, count_line):
    """The drawing frame and the column beside it, from the frame's top to its bottom."""
    frame = session.box(FRAME)
    line = session.box(by_text(f"/{re.escape(count_line)}/", "p"))
    right = max(line["x"] + line["width"], frame["x"] + frame["width"])
    return {
        "x": frame["x"] - 16,
        "y": frame["y"] - 16,
        "width": right - frame["x"] + 48,
        "height": frame["height"] + 24,
    }


def corner(browser, work, facts, live):
    """(a) Chastain Rd x Frey Rd, the public corner, with its crash marks and their numbers."""
    session = Session(browser)
    session.open("/c/ga-chastain-frey")
    line = count_line("ga-chastain-frey", facts, live)
    session.page.get_by_text(line).wait_for()
    session.page.wait_for_timeout(4000)
    require(not session.visible("Judge room"), "Public corner shows a judge room")
    clip = corner_clip(session, line)
    out = session.shot(clip, "corner", work)
    require(line in out["text"], "Count line missing from the clip")
    session.close()
    return out


def judge(browser, work, facts, live, sample):
    """(b) The Chicago judge room after Type it, the sample and Draw it, before any Save."""
    session = Session(browser)
    session.open("/c/chi-halsted-roosevelt?judge")
    session.page.wait_for_timeout(2500)
    require(session.visible("Judge room. Saving here adds 0 to the public count."), "Not a judge room")
    session.press("button", "Type it")
    session.press("button", "Use the sample")
    box = session.page.locator("textarea")
    require(box.count() == 1 and box.input_value() == sample, "The box holds other words")
    session.press("button", "Draw it")
    ask = "Which way were they coming? Tap a street."
    session.page.get_by_text(ask).wait_for()
    session.page.wait_for_timeout(3000)
    for street in ("From the east on Roosevelt Rd", "From the west on Roosevelt Rd"):
        require(session.page.get_by_role("button", name=street).count() == 1, street)
    require(session.page.get_by_role("button", name=re.compile(r"^save$", re.I)).count() == 0, "Save is showing")
    clip = corner_clip(session, count_line("chi-halsted-roosevelt", facts, live))
    out = session.shot(clip, "judge", work)
    require(ask in out["text"] and sample in out["text"], "Judge clip text")
    session.close()
    return out


def proof(browser, work, live):
    """(c) The top of /proof: the promise about words and the headline cards."""
    session = Session(browser)
    session.open("/proof")
    total = f"{live[TOTAL]:,}"
    session.page.get_by_text(total, exact=True).first.wait_for()
    session.page.wait_for_timeout(1500)
    title = session.box("() => document.querySelector('h1')")
    first = session.page.get_by_text(total, exact=True).first
    # The card grid: the first ancestor with four children, one per headline card.
    up = "e => { while (e.parentElement.children.length < 4) e = e.parentElement; return e.parentElement }"
    grid = first.evaluate_handle(up).evaluate(BOX)
    # Three of the four cards: stop at the fourth card's left edge.
    fourth = first.evaluate_handle(f"e => ({up})(e).children[3]").evaluate(BOX)
    clip = {
        "x": grid["x"] - 16,
        "y": title["y"] - 24,
        "width": fourth["x"] - grid["x"] + 17,
        "height": grid["y"] + grid["height"] - title["y"] + 48,
    }
    out = session.shot(clip, "proof", work)
    require("Nobody's words are ever public." in out["text"] and total in out["text"], "Proof clip text")
    require(f"as of {live[TOTAL + ' as of']}" in out["text"], "The day of the total is missing from the clip")
    session.close()
    return out


def years(browser, work, facts, live):
    """The Years view at Halsted St x Roosevelt Rd, full width, legend row left out."""
    session = Session(browser)
    session.open("/c/chi-halsted-roosevelt")
    # The Years view shows no day of its own, so the page's count line must show the caption's.
    session.page.get_by_text(count_line("chi-halsted-roosevelt", facts, live)).first.wait_for()
    session.page.wait_for_timeout(1500)
    session.press("radio", "Years")
    session.page.wait_for_timeout(1500)
    session.press("button", "Full width")
    n = live["chi-halsted-roosevelt crash records"]
    session.page.get_by_text(f"{n} OF {n}").wait_for()
    session.page.wait_for_timeout(8000)
    row = session.box("() => document.querySelector('[role=radiogroup][aria-label=View]').parentElement")
    slider = session.box(
        "() => { let e = document.querySelector('input[type=range]'); while (e.parentElement.getBoundingClientRect().width < 900) e = e.parentElement; return e }"
    )
    clip = {
        "x": row["x"],
        "y": row["y"],
        "width": row["width"],
        "height": slider["y"] + slider["height"] - row["y"],
    }
    out = session.shot(clip, "years", work)
    require(f"{n} OF {n}" in out["text"], "Years header missing")
    session.close()
    return out


def capture(browser, work, facts, live, sample):
    shots = {
        "corner": corner(browser, work, facts, live),
        "judge": judge(browser, work, facts, live, sample),
        "proof": proof(browser, work, live),
        "years": years(browser, work, facts, live),
    }
    # Floors sit well under the first verified captures (corner 55,885, judge 68,757,
    # proof 7,502): a panel that painted blank falls far below them.
    floors = {"corner": 30000, "judge": 30000, "proof": 4000, "years": 30000}
    for name, shot in shots.items():
        lit = bright(shot["path"])
        print(name, shot["clip"], f"{lit} lit pixels", shot["sha256"][:12])
        require(lit > floors[name], f"{name}: looks blank ({lit} lit pixels)")
    return shots
