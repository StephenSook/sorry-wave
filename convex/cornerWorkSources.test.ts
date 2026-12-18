import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "./parse/corners";
import {
  AGENCIES,
  KNOWN_PAGES,
  SEARCHES,
  agencyFor,
  PDF_PAGES,
  READ_COST,
  namesCorner,
  quoteText,
  quotedIn,
  searchHit,
  sentenceSays,
  titleOn,
} from "./cornerWorkSources";

describe("agencyFor", () => {
  it("names the agency of an official page from its URL alone", () => {
    expect(
      agencyFor("https://www.nyc.gov/html/dot/html/pr2026/nyc-dot-begins-reconstruction.shtml"),
    ).toBe("NYC DOT");
    expect(agencyFor("https://www.chicago.gov/city/en/depts/cdot/provdrs/bike.html")).toBe(
      "Chicago DOT (CDOT)",
    );
    expect(agencyFor("https://www.chicago.gov/city/en/sites/vision-zero/home.html")).toBe(
      "Vision Zero Chicago",
    );
    expect(agencyFor("https://data.cityofchicago.org/Transportation/x/abcd-1234")).toBe(
      "Chicago Data Portal",
    );
    expect(agencyFor("https://www.dot.ga.gov/GDOT/Pages/Projects.aspx")).toBe("Georgia DOT (GDOT)");
    expect(agencyFor("https://atlantaregional.org/transportation-mobility/tip/")).toBe(
      "Atlanta Regional Commission",
    );
    expect(agencyFor("https://www.cobbcounty.gov/transportation/splost/projects")).toBe(
      "Cobb County DOT",
    );
    expect(agencyFor("https://www.kennesaw-ga.gov/public-works/")).toBe("City of Kennesaw");
    expect(
      agencyFor(
        "https://campus.kennesaw.edu/offices-services/parking/parking-information/parking-news.php",
      ),
    ).toBe("KSU Parking and Transportation");
    expect(agencyFor("https://www.kennesaw.edu/facilities/campus-master-plan/")).toBe(
      "Kennesaw State University",
    );
  });

  it("refuses pages outside the transport agencies, look-alike hosts and plain http", () => {
    for (const url of [
      // Official, but not a transport agency the panel names.
      "https://council.nyc.gov/crystal-hudson/aamup/",
      "https://zap.planning.nyc.gov/projects/2022k0416",
      "https://www.chicago.gov/city/en/depts/dcd/supp_info/plan.html",
      "https://courts.cobbcounty.gov/MagistrateCourtRecordSearch/SearchMag",
      "https://www.cobbcounty.gov/probate-court/weapons-carry-license",
      "https://epay.kennesaw.edu/C20923_tsa/web/current_activity.jsp",
      // GeoPI pages hold no project text a scrape can read (seen on 2026-12-18).
      "https://www.dot.ga.gov/applications/geopi/Pages/Search.aspx?ProjectID=0017934",
      // Look-alikes and plain http.
      "https://nyc.gov.example.com/html/dot/x",
      "https://evilnyc.gov/html/dot/x",
      "http://www.nyc.gov/html/dot/x",
      "https://govtribe.com/file/government-file/i-ksu-transportation-study-2025-10-1-dot-pdf",
      "not a url",
    ]) {
      expect(agencyFor(url), url).toBeNull();
    }
  });

  it("covers every search domain and known page with at least one rule", () => {
    for (const { url } of KNOWN_PAGES) expect(agencyFor(url), url).not.toBeNull();
    const hosts = new Set(AGENCIES.flatMap((a) => a.hosts));
    for (const s of SEARCHES) {
      for (const d of s.domains) {
        expect(
          [...hosts].some((h) => h === d || h.endsWith(`.${d}`)),
          `${s.id}: ${d}`,
        ).toBe(true);
      }
    }
  });
});

describe("GDOT's document host", () => {
  const HANDOUT =
    "https://mydocs.dot.ga.gov/PublicOutreach/0010157/PDF/PI%200010157%20PIOH%20Entire%20Handout%20Packet.pdf";
  it("counts GDOT's public outreach documents as GDOT's, but not their temporary copies", () => {
    expect(agencyFor(HANDOUT)).toBe("Georgia DOT (GDOT)");
    expect(agencyFor(HANDOUT.replace("/PublicOutreach/", "/PublicOutreachTemp/"))).toBeNull();
    expect(agencyFor("https://mydocs.dot.ga.gov.example.com/PublicOutreach/x.pdf")).toBeNull();
  });

  it("is searched on its own for the Kennesaw corners, before the other searches", () => {
    expect(SEARCHES[0]).toMatchObject({
      domains: ["mydocs.dot.ga.gov"],
      corners: ["ga-chastain-frey", "ga-frey-skipspann"],
    });
  });
});

describe("sentenceSays", () => {
  const SLUG = "nyc-atlantic-flatbush";
  it("refuses a sentence that only repeats the title", () => {
    expect(sentenceSays(SLUG, "COMPREHENSIVE SAFETY PLAN", "COMPREHENSIVE SAFETY PLAN")).toBe(
      false,
    );
    expect(sentenceSays(SLUG, "Comprehensive Safety Plan", "comprehensive  safety plan.")).toBe(
      false,
    );
    // A piece of the title is the title again.
    expect(
      sentenceSays(
        SLUG,
        "Atlantic Avenue and Flatbush Avenue Safety Plan",
        "Atlantic Avenue and Flatbush Avenue",
      ),
    ).toBe(false);
  });

  it("refuses a sentence that names neither one of the corner's streets nor the project", () => {
    expect(
      sentenceSays(
        SLUG,
        "Comprehensive Safety Plan",
        "The plan was shared with the community board.",
      ),
    ).toBe(false);
  });

  it("keeps a sentence that names a street of the corner or the project by its title", () => {
    expect(
      sentenceSays(
        SLUG,
        "Comprehensive Safety Plan",
        "NYC DOT proposes new crossings where Flatbush Avenue meets Atlantic Avenue.",
      ),
    ).toBe(true);
    expect(
      sentenceSays(
        SLUG,
        "Comprehensive Safety Plan",
        "The Comprehensive Safety Plan adds shorter crossings for people on foot.",
      ),
    ).toBe(true);
  });

  it("reads street names as words, so a name inside another word does not count", () => {
    expect(
      sentenceSays("ga-chastain-frey", "Campus Plan", "The plan adds lanes near Freyburg Hall."),
    ).toBe(false);
  });
});

describe("SEARCHES", () => {
  it("looks for every corner, each search for corners it names", () => {
    const covered = new Set(SEARCHES.flatMap((s) => s.corners));
    expect([...covered].sort()).toEqual(Object.keys(CORNER_LEXICONS).sort());
    expect(new Set(SEARCHES.map((s) => s.id)).size).toBe(SEARCHES.length);
  });
});

describe("searchHit", () => {
  const nyc = SEARCHES.find((s) => s.corners.includes("nyc-atlantic-flatbush"))!;

  it("keeps an official result that names one of the corner's streets", () => {
    expect(
      searchHit(nyc, {
        url: "https://www.nyc.gov/html/dot/downloads/pdf/atlantic-ave-flatbush-ave-study-2016.pdf",
        title: "ATLANTIC AVE/FLATBUSH AVE - NYC.gov",
      }),
    ).toBe(true);
  });

  it("drops a result that names none of its streets, or is not official", () => {
    expect(
      searchHit(nyc, { url: "https://www.nyc.gov/html/dot/html/about.shtml", title: "About DOT" }),
    ).toBe(false);
    expect(
      searchHit(nyc, {
        url: "https://council.nyc.gov/crystal-hudson/aamup/",
        title: "Atlantic Avenue Mixed Use Plan",
      }),
    ).toBe(false);
  });
});

describe("quotedIn", () => {
  it("finds a whole sentence through markdown, case, quotes, dashes and soft line breaks", () => {
    const page =
      "## Fast Buses\n\nIt opens in May. NYC DOT **today** began rebuilding [Flatbush Avenue](https://x.test)\nwith center\u2011running bus lanes \u2013 and \u201cnew\u201d islands.";
    expect(
      quotedIn(
        'NYC DOT today began rebuilding Flatbush Avenue with center-running bus lanes - and "new" islands.',
        page,
      ),
    ).toBe(true);
    expect(quotedIn("Fast Buses", page)).toBe(true);
    expect(quotedIn("It opens in May.", page)).toBe(true);
    expect(quotedIn("- KSU has a plan.", "Intro.\n\n- KSU has a plan.\n- More.")).toBe(true);
    expect(quotedIn("KSU has a plan.", "Intro.\n\n- KSU has a plan.\n- More.")).toBe(true);
    // With no blank line, a list mark reads as a wrapped line of the paragraph: refused, safely.
    expect(quotedIn("KSU has a plan.", "Intro.\n- KSU has a plan.\n- More.")).toBe(false);
  });

  it("refuses part of a word, part of a sentence, and words the page does not have", () => {
    expect(
      quotedIn("approved the bus lane proposal.", "The city disapproved the bus lane proposal."),
    ).toBe(false);
    expect(quotedIn("Work will begin this fall.", "No work will begin this fall.")).toBe(false);
    expect(
      quotedIn("Work will begin this fall", "Work will begin this fall unless funding fails."),
    ).toBe(false);
    const shell = "- [Projects](https://www.dot.ga.gov/x#)\n- [Bridges](https://www.dot.ga.gov/y#)";
    expect(quotedIn("Frey Road and Skip Spann Connector Intersection Improvement", shell)).toBe(
      false,
    );
    expect(quotedIn("", shell)).toBe(false);
    expect(quotedIn("   ", shell)).toBe(false);
  });

  it("reads one line break as a wrap inside a sentence, never as a sentence edge", () => {
    for (const page of [
      "No\nwork will begin this fall.",
      "The city confirmed that no  \nwork will begin this fall.",
      "**No**\nwork will begin this fall.",
      "* No\n  work will begin this fall.",
    ])
      expect(quotedIn("Work will begin this fall.", page), page).toBe(false);
    expect(
      quotedIn(
        "The county will not widen Frey Road",
        "The county will not widen Frey Road\nbefore 2035.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "The county will widen Frey Road",
        "The county will widen Frey Road\nonly if the 2027 referendum passes.",
      ),
    ).toBe(false);
    // A blank line, a list item and a heading still start a new block.
    expect(quotedIn("Work will begin this fall.", "No.\n\nWork will begin this fall.")).toBe(true);
    expect(quotedIn("Work begins in 2027", "- Funding is set\n- Work begins in 2027")).toBe(true);
    expect(quotedIn("Work begins in 2027", "# Plan\nWork begins in 2027")).toBe(true);
  });

  it("never ends a sentence at an abbreviation or a number's point", () => {
    expect(
      quotedIn(
        "A protected bike lane will be built on Halsted St.",
        "A protected bike lane will be built on Halsted St. only if the City Council approves funding.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "Bus lanes will be added on Atlantic Ave.",
        "Bus lanes will be added on Atlantic Ave. if the pilot succeeds.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "will be closed for six months.",
        "There is no truth to the claim that Chastain Rd. will be closed for six months.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "The project will cost $1.",
        "The project will cost $1.5 million, which has not been funded.",
      ),
    ).toBe(false);
    // A street's "St." inside a whole sentence is fine.
    expect(
      quotedIn(
        "Halsted St. gets new signals in 2027.",
        "Plans are set. Halsted St. gets new signals in 2027. More later.",
      ),
    ).toBe(true);
  });

  it("starts a sentence only after a sentence's end, never after a colon, a quote mark or a table bar", () => {
    for (const [quote, page] of [
      [
        "The Halsted Street bike lane will be removed in 2027.",
        "Myth: The Halsted Street bike lane will be removed in 2027.",
      ],
      [
        "Widen Frey Road to four lanes.",
        "Alternative 3 (not selected): Widen Frey Road to four lanes.",
      ],
      [
        "the bike lane will be removed in 2027.",
        'The city rejected the claim that "the bike lane will be removed in 2027."',
      ],
      [
        "Construction will start in spring 2027",
        "Construction will start in spring 2027; this date depends on state funding.",
      ],
      ["Frey Road Widening", "| Frey Road Widening | Cancelled |"],
      ["t widen Frey Road in 2027.", "The county won't widen Frey Road in 2027."],
    ])
      expect(quotedIn(quote, page), page).toBe(false);
  });

  it("starts a sentence only where the page's own sentence starts, past abbreviations", () => {
    expect(
      quotedIn(
        "Work will begin this fall.",
        "The city denies that Halsted St. work will begin this fall.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "Work starts at 8 a.m.",
        "Work starts at 8 a.m. Monday only if the permit is issued.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "Lanes reopen on Halsted St.",
        "Lanes reopen on Halsted St. Louis Avenue stays closed until 2028.",
      ),
    ).toBe(false);
    expect(
      quotedIn("Louis Avenue stays closed.", "Crews move to St. Louis Avenue stays closed."),
    ).toBe(false);
    // A sentence after an ordinary word's period still counts.
    expect(
      quotedIn("Work starts Monday.", "The permit was issued. Work starts Monday. Expect delays."),
    ).toBe(true);
  });

  it("follows markdown's own blocks: quotes, numbered items, code and tables", () => {
    expect(quotedIn("Work will begin this fall.", "> No\n> work will begin this fall.")).toBe(
      false,
    );
    expect(
      quotedIn(
        "The bridge will stay open through June",
        "The bridge will stay open through June\n15. Repairs start June 16.",
      ),
    ).toBe(false);
    for (const page of [
      "```\n# No\n# work will begin this fall.\n```",
      "Intro text.\n\n    # No\n    # work will begin this fall.",
    ])
      expect(quotedIn("Work will begin this fall.", page), page).toBe(false);
    expect(
      quotedIn(
        "Work will begin this fall.",
        "Claim | Verdict\n--- | ---\nThe road will close. | False.\nWork will begin this fall. (See plan.) | False",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "Work will begin this fall",
        "Work will begin this fall\n-=-\nonly if funds arrive.",
      ),
    ).toBe(false);
    // A real numbered list, a block quote of its own and a blank line still split blocks.
    expect(
      quotedIn("Repairs start June 16.", "Steps:\n\n1. Close the lane.\n2. Repairs start June 16."),
    ).toBe(true);
    expect(quotedIn("Work begins in 2027.", "> Work begins in 2027.")).toBe(true);
  });

  it("needs the page's own capital where a quote opens, at a block's start too", () => {
    for (const page of [
      "The county board voted against the following:\n\n- widening Frey Road to four lanes in 2027\n- a roundabout at Chastain Road",
      "The county board voted against the following:\n- widening Frey Road to four lanes in 2027",
    ])
      expect(quotedIn("Widening Frey Road to four lanes in 2027", page), page).toBe(false);
    expect(
      quotedIn(
        "Adding a third lane on Frey Road between Chastain Road and Skip Spann.",
        "The following options were studied and rejected:\n\n* adding a third lane on Frey Road between Chastain Road and Skip Spann.\n* closing the median.",
      ),
    ).toBe(false);
    for (const page of [
      "Residents have asked us about a rumor. It is false that\n\nPage 1 of 2\n\nthe Frey Road bridge will close in 2027. It will stay open.",
      "Intro.\n\n\tResidents have asked whether\nthe Frey Road bridge will close in 2027. It will not.",
      "It is not true that\n___\nthe Frey Road bridge will close in 2027.",
    ])
      expect(quotedIn("The Frey Road bridge will close in 2027.", page), page).toBe(false);
    // A block that starts with the page's own capital still matches.
    expect(quotedIn("Work begins in 2027.", "Notes.\n\nWork begins in 2027.")).toBe(true);
  });

  it("keeps a line that only held a picture, a link or an address inside its paragraph", () => {
    for (const middle of [
      "![](https://www.cobbcounty.gov/icons/info.png)",
      "[](https://www.cobbcounty.gov/frey)",
      "https://www.cobbcounty.gov/frey",
    ])
      expect(
        quotedIn(
          "Frey Road will be widened to six lanes in 2027.",
          `The county has rejected the claim that\n${middle}\nFrey Road will be widened to six lanes in 2027.`,
        ),
        middle,
      ).toBe(false);
  });

  it("never lets a list mark or a stray number split a wrapped sentence", () => {
    expect(
      quotedIn(
        "Frey Road will stay open through December",
        "Frey Road will stay open through December\n1. After that, it closes for two years.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "The bridge stays open through June",
        "1. The bridge stays open through June\n15. Repairs start June 16.",
      ),
    ).toBe(false);
    for (const tail of [
      "- if the referendum passes.",
      "* pending council approval.",
      "\u2022 only if funded.",
    ])
      expect(
        quotedIn("Frey Road will be widened in 2027", `Frey Road will be widened in 2027\n${tail}`),
        tail,
      ).toBe(false);
    // A list after a blank line, and the next number of a list, still start items.
    expect(
      quotedIn(
        "Utility relocation begins in spring 2026.",
        "Steps:\n\n1. Design.\n2. Utility relocation begins in spring 2026.",
      ),
    ).toBe(true);
    expect(
      quotedIn("Bids open in May.", "Timeline:\n\n- Design ends in March.\n- Bids open in May."),
    ).toBe(true);
  });

  it("closes a code fence only on its own mark, and never splits a paragraph at one", () => {
    expect(
      quotedIn(
        "Work will begin this fall.",
        "It is false that\n```\n```\nWork will begin this fall.",
      ),
    ).toBe(false);
    // A shorter or different fence does not close the code: the claim stays code, never text.
    expect(
      quotedIn(
        "Work will begin this fall.",
        "Intro.\n\n````\nx\n```\nWork will begin this fall.\n````",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "Work will begin this fall.",
        "Intro.\n\n~~~\nx\n```\nWork will begin this fall.\n~~~",
      ),
    ).toBe(false);
    // Text after a closed fence and a blank line is text again.
    expect(
      quotedIn("Work begins in 2027.", "Intro.\n\n```\ncode\n```\n\nWork begins in 2027."),
    ).toBe(true);
  });

  it("keeps a table going until a blank line or another block, rows without bars included", () => {
    expect(
      quotedIn(
        "Work will begin this fall.",
        "| Claim | Verdict |\n| --- | --- |\n| The road will close. | False |\nWork will begin this fall.",
      ),
    ).toBe(false);
  });

  it("reads an indented line as a list's own text only right after the list", () => {
    expect(
      quotedIn(
        "Work will begin this fall.",
        "- An item.\n\n## Myths\n\n    Work will begin this fall.",
      ),
    ).toBe(false);
    expect(
      quotedIn(
        "Work will begin this fall.",
        "- An item.\n\nIt is false that\n\n    Work will begin this fall.",
      ),
    ).toBe(false);
    // A list item's own indented paragraph is still its text.
    expect(quotedIn("Work begins in 2027.", "- Phase one.\n\n    Work begins in 2027.")).toBe(true);
  });

  it("never opens a sentence after a state, a route number or et al.", () => {
    for (const page of [
      "No agency in Kennesaw, Ga. Frey Road will be widened to six lanes.",
      "No change is planned on S.R. Frey Road will be widened to six lanes.",
    ])
      expect(quotedIn("Frey Road will be widened to six lanes.", page), page).toBe(false);
    expect(
      quotedIn(
        "The Frey Road bridge will close in 2027.",
        "A study by Smith et al. The Frey Road bridge will close in 2027.",
      ),
    ).toBe(false);
  });

  it("never matches text that sits only inside a link address", () => {
    expect(quotedIn("Atlantic Avenue", "[Read more](https://x.test/Atlantic Avenue)")).toBe(false);
  });
});

describe("titleOn", () => {
  it("takes a title from a heading line or the page title before its site name", () => {
    expect(
      titleOn("Frey Road Framework Agreement", "# News\n\n## Frey Road Framework Agreement\n", ""),
    ).toBe(true);
    expect(titleOn("Fast Buses", "", "Fast Buses - NYC DOT")).toBe(true);
    expect(titleOn("Fast Buses", "", "Fast Buses | NYC.gov")).toBe(true);
    expect(titleOn("Fast", "", "Fast Buses - NYC DOT")).toBe(false);
    expect(titleOn("Bus Lanes", "## Fast Bus Lanes Plan\n", "")).toBe(false);
    // Words after the title in the page title can change it: only a site name may follow.
    expect(titleOn("Frey Road Widening", "", "Frey Road Widening - Cancelled | County DOT")).toBe(
      false,
    );
    expect(titleOn("Frey Road Widening", "", "Frey Road Widening - Cancelled")).toBe(false);
    expect(titleOn("Frey Road Widening", "", "Frey Road Widening | Cobb County")).toBe(true);
    // Only a site name may follow the title: any other word may change it.
    for (const pageTitle of [
      "Frey Road Widening - Cancelled by Cobb County",
      "Frey Road Widening - City Council Rejects Funding",
      "Frey Road Widening | Removed from Transportation Plan",
      "Frey Road Widening \u2013 Withdrawn by Georgia DOT",
    ])
      expect(titleOn("Frey Road Widening", "", pageTitle), pageTitle).toBe(false);
    expect(
      titleOn("Atlantic Avenue Bus Lanes", "", "Atlantic Avenue Bus Lanes - Paused, see nyc.gov"),
    ).toBe(false);
    for (const site of [
      "Cobb County",
      "City of Kennesaw",
      "NYC DOT",
      "Chicago Department of Transportation",
      "Kennesaw State University",
      "Atlanta Regional Commission",
      "Georgia Department of Transportation",
      "Vision Zero Chicago",
      "Chicago Data Portal",
      "nyc.gov",
      "Cobb County, GA",
    ])
      expect(titleOn("Frey Road Widening", "", `Frey Road Widening | ${site}`), site).toBe(true);
    // A title needs the page's own capital, and a line that only held a picture stays in its block.
    expect(
      titleOn(
        "Widening Frey Road To Four Lanes",
        "The board rejected:\n\n- widening Frey Road to four lanes\n",
        "",
      ),
    ).toBe(false);
    expect(
      titleOn("Frey Road Widening", "Frey Road Widening\n![](x.png)\nCancelled in 2024", ""),
    ).toBe(false);
    // A heading nested in a list item is its own block.
    expect(titleOn("Frey Road Widening", "- ## Frey Road Widening\n  Cancelled", "")).toBe(true);
    expect(quotedIn("Frey Road Widening Cancelled", "- ## Frey Road Widening\n  Cancelled")).toBe(
      false,
    );
    // The site's own name after the dash is not a project's title.
    expect(titleOn("NYC DOT", "", "Fast Buses - NYC DOT")).toBe(false);
    // A list item or a closed heading is a whole line too.
    expect(titleOn("Frey Road Widening", "- Frey Road Widening\n- Other", "")).toBe(true);
    expect(titleOn("Frey Road Widening", "## Frey Road Widening ##\n", "")).toBe(true);
  });
});

describe("quoteText", () => {
  it("keeps the words a reader sees: link text, never link addresses or marks", () => {
    expect(
      quoteText("Rebuilding [Flatbush Avenue](https://x.test/a) **now**,\n  see https://x.test"),
    ).toBe("Rebuilding Flatbush Avenue now, see");
    expect(quoteText("## Plan")).toBe("Plan");
    expect(quoteText("> Speeds > 25 mph drop.")).toBe("Speeds > 25 mph drop.");
  });

  it("keeps a mark inside the words, so what a row shows is what was checked", () => {
    expect(quoteText("Delays on Frey Road\n> 30 minutes are expected.")).toBe(
      "Delays on Frey Road > 30 minutes are expected.",
    );
  });
});

describe("namesCorner", () => {
  it("needs both of the corner's streets, named as streets, in the words a reader sees", () => {
    expect(namesCorner("nyc-atlantic-flatbush", "Flatbush Avenue at Atlantic Ave.")).toBe(true);
    expect(namesCorner("nyc-atlantic-flatbush", "Flatbush Avenue from Grand Army Plaza")).toBe(
      false,
    );
    expect(namesCorner("nyc-atlantic-flatbush", "Atlantic Ocean. Flatbush neighborhood.")).toBe(
      false,
    );
    expect(
      namesCorner(
        "nyc-atlantic-flatbush",
        "Flatbush Avenue work. [More](https://x.test/atlantic-avenue)",
      ),
    ).toBe(false);
    expect(
      namesCorner(
        "ga-frey-skipspann",
        "along Frey Road, between Chastain Road and the Skip Spann Connector",
      ),
    ).toBe(true);
    expect(
      namesCorner(
        "ga-chastain-frey",
        "along Frey Road, between Chastain Road and the Skip Spann Connector",
      ),
    ).toBe(true);
    expect(namesCorner("chi-halsted-roosevelt", "Halsted Street Viaduct at Chicago Avenue")).toBe(
      false,
    );
    expect(namesCorner("chi-halsted-roosevelt", "Roosevelt Road at Halsted St")).toBe(true);
  });
});

describe("READ_COST", () => {
  it("prices every read at its worst case, a two-page PDF, since a PDF need not end in .pdf", () => {
    expect(READ_COST).toBe(1 + 4 + PDF_PAGES);
  });
});
