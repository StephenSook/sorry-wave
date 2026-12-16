import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CHICAGO_DISCLAIMER, gdotCredit, NYC_CREDIT, OSM_CREDIT } from "../../data/attribution";
import { CreditLine } from "./CreditLine";

/** The text of every no-wrap element the line renders, in order. */
function unbroken(text: string): string[] {
  const { container } = render(
    <p>
      <CreditLine text={text} />
    </p>,
  );
  expect(container.textContent).toBe(text);
  return [...container.querySelectorAll(".whitespace-nowrap")].map((el) => el.textContent ?? "");
}

describe("CreditLine", () => {
  it("keeps the Georgia snapshot date in one no-wrap element and the words as they are", () => {
    expect(unbroken(gdotCredit("2026-12-16T01:12:30Z"))).toEqual(["2026-12-16"]);
  });

  it("keeps every date of a line unbroken, wherever it sits", () => {
    // TEST DATA: a made-up line, not a real credit.
    expect(unbroken("2026-01-02 to 2026-11-30, test")).toEqual(["2026-01-02", "2026-11-30"]);
  });

  it("leaves a line with no date as plain text", () => {
    for (const line of [NYC_CREDIT, CHICAGO_DISCLAIMER, OSM_CREDIT]) {
      expect(unbroken(line)).toEqual([]);
    }
  });
});
