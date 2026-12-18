import { describe, expect, it } from "vitest";
import { CORNER_LEXICONS } from "./parse/corners";
import {
  AGENCIES,
  KNOWN_PAGES,
  SEARCHES,
  agencyFor,
  inPage,
  namesCorner,
  normalize,
  readCost,
  searchHit,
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

describe("normalize and inPage", () => {
  it("matches the page's own words through markdown, case, quotes, dashes and line breaks", () => {
    const page =
      "## Fast Buses\n\nNYC DOT **today** began rebuilding [Flatbush Avenue](https://x.test)\nwith center‑running bus lanes – and “new” islands.";
    expect(inPage("NYC DOT today began rebuilding Flatbush Avenue with center-running", page)).toBe(
      true,
    );
    expect(inPage('bus lanes - and "new" islands.', page)).toBe(true);
    expect(normalize("  A\n\tB  ")).toBe("a b");
  });

  it("refuses words the page does not have, and empty text", () => {
    const shell = "- [Projects](https://www.dot.ga.gov/x#)\n- [Bridges](https://www.dot.ga.gov/y#)";
    expect(inPage("Frey Road and Skip Spann Connector Intersection Improvement", shell)).toBe(
      false,
    );
    expect(inPage("", shell)).toBe(false);
    expect(inPage("   ", shell)).toBe(false);
  });
});

describe("namesCorner", () => {
  it("needs both of the corner's streets on the page", () => {
    expect(namesCorner("nyc-atlantic-flatbush", "Flatbush Avenue at Atlantic Avenue")).toBe(true);
    expect(namesCorner("nyc-atlantic-flatbush", "Flatbush Avenue from Grand Army Plaza")).toBe(
      false,
    );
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
  });
});

describe("readCost", () => {
  it("prices a page read at its worst case: a web page 5 credits, a PDF 7", () => {
    expect(readCost("https://www.nyc.gov/html/dot/html/pr2026/x.shtml")).toBe(5);
    expect(readCost("https://www.nyc.gov/html/dot/downloads/pdf/study-2016.pdf")).toBe(7);
    expect(readCost("https://www.nyc.gov/html/dot/downloads/pdf/study-2016.PDF?x=1")).toBe(7);
  });
});
