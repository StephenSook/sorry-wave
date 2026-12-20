"""Capture, render and check every write-up image before anything under docs/images/writeup changes."""

import argparse
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from boards import boards, check_words, extras, facts_of, sample_of
from capture import SITE, capture, digest, live_counts, require
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / "docs/images/writeup"
HERO = ROOT / "docs/images/render-chi-halsted-roosevelt.png"
# Pinned inputs. A new file must be looked at before it is trusted.
PINS = {
    "saira": "7eb811eb14b2ee22e3fba942b25c6cd062ff050bde10d29af1a4e16f99712e17",  # @fontsource-variable/saira 5.3.1
    "nunito": "29e3890496844a9ea81975c52771c587c872b4eb317026422d1995b88d21b57d",  # @fontsource-variable/nunito-sans 5.3.1
    "mermaid": "581ed7d74bd9048d0e3a91363927d72ef22942d7722546b27f7cc29e35390eb8",  # mermaid 11.17.2 dist/mermaid.min.js
    "hero": "cf19f0087379a91f54d9bb3404a413a2d82f9dc31b5f499fee7ead43d3105ca7",  # blender/scene.py render, commit 98d846c
}
MAX_BYTES = 400_000
# The pattern scripts/check-text.mjs fails on, as raw bytes: U+2013, U+2014 or their entities.
DASH_BYTES = re.compile(rb"\xe2\x80[\x93\x94]|&(?:mdash|ndash|#821[12]|#x201[34]);", re.I)
URLS = {
    "corner": SITE + "/c/ga-chastain-frey",
    "judge": SITE + "/c/chi-halsted-roosevelt?judge (stopped before Save)",
    "proof": SITE + "/proof",
}
# What each board is, for the ledger.
KIND = {
    "screens": "Real captures of the deployed site at 2x, three panels side by side",
    "years": "Real capture of the deployed site at 2x",
    "loop": "Diagram drawn with Mermaid 11.17.2 by `tools/writeup/build.py`. Not a screen capture",
    "architecture": "Diagram drawn with Mermaid 11.17.2 by `tools/writeup/build.py`. Not a screen capture",
    "numbers": "Numbers read from `docs/facts.json`, drawn by `tools/writeup/build.py`. Not a screen capture",
}

DRAW = """async source => {
  mermaid.initialize({startOnLoad:false, securityLevel:'loose'})
  const box = document.querySelector('.diagram')
  box.innerHTML = (await mermaid.render('graph', source)).svg
  const svg = box.querySelector('svg')
  for (const a of ['style','width','height']) svg.removeAttribute(a)
  await document.fonts.ready
}"""

CHECK = """() => {
  const all = s => [...document.querySelectorAll(s)]
  const rect = e => e.getBoundingClientRect()
  const failures = []
  const within = (r,b) => r.left >= b.left-1 && r.right <= b.right+1 && r.top >= b.top-1 && r.bottom <= b.bottom+1
  for (const e of all('body *:not(script,style,svg *)')) {
    if (!within(rect(e), rect(document.body))) failures.push('outside page: ' + e.outerHTML.slice(0,60))
    if (e.matches('main *') && !within(rect(e), rect(document.querySelector('main'))))
      failures.push('outside main: ' + e.outerHTML.slice(0,60))
    if (e.matches('h1,p,.lab,.big,footer') && (e.scrollWidth > e.clientWidth+1 || e.scrollHeight > e.clientHeight+1))
      failures.push('text overflow: ' + e.innerText)
  }
  for (const e of all('.node')) {
    const box = rect(e.querySelector('rect'))
    const label = e.querySelector('foreignObject')
    if (!within(rect(label), box) || !within(box, rect(document.querySelector('.diagram'))))
      failures.push('node overflow: ' + label.textContent)
    const range = document.createRange()
    range.selectNodeContents(label.firstElementChild)
    if ([...range.getClientRects()].some(r => !within(r, box) || !within(r, rect(label)))) failures.push('label overflow: ' + label.textContent)
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let text = [], node
  while ((node = walker.nextNode())) if (!node.parentElement.closest('script,style')) text.push(node.nodeValue)
  return [failures, text.join(' ')]
}"""


def pinned(path, key):
    require(digest(Path(path).read_bytes()) == PINS[key], f"{path} is not the pinned {key}")
    return Path(path)


def render(browser, work, board):
    html = work / "board.html"
    html.write_text(board.html(), encoding="utf-8")
    page = browser.new_page(viewport={"width": 1200, "height": board.height}, device_scale_factor=2)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(html.as_uri())
    page.evaluate("document.fonts.ready")
    node = page.locator(".diagram")
    if node.count():
        name = node.get_attribute("data-name")
        source = (ROOT / "docs/diagrams" / (name + ".mmd")).read_text()
        require(source.count(":::accent") == 1, f"{name}: exactly one accent node")
        page.add_script_tag(path=work / "mermaid.min.js")
        page.evaluate(DRAW, source)
        require(page.locator(".node").count() == source.count("<b>"), f"{name}: node count")
        require(page.locator(".node.accent").count() == 1, f"{name}: accent node not drawn")
    require(
        page.evaluate(
            """() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/"/g, '')).sort().join()
            === 'Nunito Sans,Saira' && [...document.images].every(i => i.complete && i.naturalWidth > 0)"""
        ),
        f"{board.name}: fonts or images did not load",
    )
    issues, text = page.evaluate(CHECK)
    if issues and os.environ.get("WRITEUP_DEBUG"):
        page.screenshot(path=Path(os.environ["WRITEUP_DEBUG"]) / (board.name + "-failed.png"))
    check_words(board.name, text, board.caption)
    require(not errors and not issues, (board.name, errors, issues))
    png = work / (board.name + ".png")
    page.screenshot(path=png)
    page.close()
    with Image.open(png) as im:
        require(im.size == (2400, board.height * 2), f"{png.name} is {im.size}")
    return png


def webp(src, dest, lossless=False):
    """Encodes a WebP whose bytes hold no dash sequence.

    scripts/check-text.mjs reads every file under docs/ as UTF-8, images too, and fails on an
    em or en dash. Compressed bytes can spell one by chance, so the next setting is tried.
    """
    tries = (
        [{"lossless": True, "method": m} for m in (6, 5, 4)]
        if lossless
        else [{"quality": q, "method": 6} for q in (88, 87, 86, 85)]
    )
    with Image.open(src) as im:
        im = im.convert("RGB")
        for opts in tries:
            im.save(dest, "WEBP", **opts)
            if not DASH_BYTES.search(dest.read_bytes()):
                break
        else:
            raise ValueError(f"{dest.name}: every setting holds a dash sequence")
    with Image.open(dest) as check:
        check.load()
        require(check.format == "WEBP", dest)
        size = check.size
    require(dest.stat().st_size <= MAX_BYTES, f"{dest.name} is {dest.stat().st_size:,} bytes")
    return size


def ledger(rows, stamp, evidence):
    parts = [(HERE / "index.template.txt").read_text().replace("<!-- stamp -->", stamp)]
    files = []
    for row in rows:
        files.append(
            f"### {row['file']}\n\n"
            f"- Pixels: {row['pixels']}\n"
            f"- Bytes: {row['bytes']:,}\n"
            f"- Kind: {row['kind']}\n"
            f"- Caption: {row['caption']}\n"
            f"- Source: {row['source']}\n"
            f"- Made: {row['made']}\n"
        )
    parts[0] = parts[0].replace("<!-- files -->", "\n".join(files).rstrip("\n"))
    parts[0] = parts[0].replace("<!-- evidence -->", "\n".join(f"- `{line}`" for line in evidence))
    return parts[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--saira", required=True, help="saira-latin-wght-normal.woff2")
    parser.add_argument("--nunito", required=True, help="nunito-sans-latin-wght-normal.woff2")
    parser.add_argument("--mermaid", required=True, help="mermaid 11.17.2 dist/mermaid.min.js")
    parser.add_argument("--chromium", help="Chromium executable, if Playwright's own is missing")
    args = parser.parse_args()
    facts = facts_of(ROOT)
    sample = sample_of(ROOT)
    hero = pinned(HERO, "hero")
    stamp = subprocess.run(
        ["date", "+%Y-%m-%d %H:%M %Z"], capture_output=True, text=True, check=True
    ).stdout.strip()
    require(stamp, "date printed nothing")
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        work = Path(tmp)
        shutil.copyfile(pinned(args.saira, "saira"), work / "saira.woff2")
        shutil.copyfile(pinned(args.nunito, "nunito"), work / "nunito.woff2")
        shutil.copyfile(pinned(args.mermaid, "mermaid"), work / "mermaid.min.js")
        shutil.copyfile(HERE / "boards.css", work / "boards.css")
        browser = pw.chromium.launch(executable_path=args.chromium)
        live = live_counts(browser, facts)
        shots = capture(browser, work, facts, live, sample)
        specs = list(boards(ROOT, shots, live))
        pngs = [render(browser, work, spec) for spec in specs]
        browser.close()

        captions = extras(facts, live, sample)
        out = work / "out"
        out.mkdir()
        rows = []
        size = webp(hero, out / "hero.webp")
        rows.append(
            {
                "file": "hero.webp",
                "pixels": f"{size[0]}x{size[1]}",
                "kind": "Rendered in Blender from this repo's data files (crash records and USGS lidar). Not a screen capture. No generated imagery.",
                "caption": captions["hero"],
                "source": "`docs/images/render-chi-halsted-roosevelt.png` (`blender/scene.py`, see `blender/README.md`), converted to WebP. Credits: USGS 3DEP lidar, public domain. City of Chicago crash data, Chicago Police Department. © OpenStreetMap contributors, ODbL.",
                "made": f"render committed in 98d846c, converted {stamp}",
            }
        )
        for spec, png in zip(specs, pngs):
            name = spec.name + ".webp"
            size = webp(png, out / name, spec.lossless)
            rows.append(
                {
                    "file": name,
                    "pixels": f"{size[0]}x{size[1]}",
                    "kind": KIND[spec.name],
                    "caption": spec.caption,
                    "source": spec.detail,
                    "made": stamp,
                }
            )
        for key in ("corner", "judge", "proof"):
            name = f"screen-{key}.webp"
            size = webp(shots[key]["path"], out / name)
            rows.append(
                {
                    "file": name,
                    "pixels": f"{size[0]}x{size[1]}",
                    "kind": "Real capture of the deployed site at 2x, full size, the same pixels as its panel in screens.webp",
                    "caption": captions["screen-" + key],
                    "source": "{url}, clip at x {x}, y {y}, {width}x{height} page pixels".format(
                        url=URLS[key], **shots[key]["clip"]
                    ),
                    "made": stamp,
                }
            )
        for row in rows:
            check_words(row["file"], row["caption"])
            require(0 < len(row["caption"]) <= 140, f"{row['file']}: caption is {len(row['caption'])} long")
            row["bytes"] = (out / row["file"]).stat().st_size
        evidence = [line for spec in specs for line in spec.proof]
        (out / "README.md").write_text(ledger(rows, stamp, evidence))
        (out / "captions.json").write_text(
            json.dumps({r["file"].removesuffix(".webp"): r["caption"] for r in rows}, indent=2) + "\n"
        )
        OUT.mkdir(parents=True, exist_ok=True)
        for file in out.iterdir():
            shutil.copyfile(file, OUT / file.name)
    for row in rows:
        print(f"{row['file']:22} {row['pixels']:>10} {row['bytes']:>9,} bytes  {len(row['caption'])} chars")
    print("\n".join(evidence))


if __name__ == "__main__":
    main()
