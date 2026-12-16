import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { scrub } from "../../convex/parse/scrub";
import { HeardKept } from "./HeardKept";

const HEARD = "Jordan Lee saw a car turning left at 8:42";

describe("HeardKept", () => {
  it("shows what was heard beside what was kept, with the removed words struck out", () => {
    const { kept, removed } = scrub(HEARD);
    const { container } = render(<HeardKept heard={HEARD} removed={removed} kept={kept} />);
    const heard = screen.getByRole("group", { name: "Heard" });
    expect(heard).toHaveTextContent("Jordan Lee");
    expect(screen.getByRole("group", { name: "Kept" })).toHaveTextContent(kept);
    const struck = [...container.querySelectorAll("del")].map((d) => d.textContent);
    expect(struck).toEqual(["Jordan Lee", "8:42"]);
    expect(heard).toHaveTextContent("removed: name");
    expect(heard).toHaveTextContent("removed: time");
  });

  it("shows the heard text whole when nothing was removed", () => {
    const text = "a car turning left almost hit me";
    const { container } = render(<HeardKept heard={text} removed={[]} kept={text} />);
    expect(container.querySelectorAll("del")).toHaveLength(0);
    expect(screen.getByRole("group", { name: "Heard" })).toHaveTextContent(text);
  });

  it("ignores a removed span that falls outside the heard text", () => {
    const text = "a car turning left";
    render(<HeardKept heard={text} removed={[{ kind: "name", span: [40, 60] }]} kept={text} />);
    expect(screen.getByRole("group", { name: "Heard" })).toHaveTextContent(text);
  });
});
