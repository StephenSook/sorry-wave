import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { scrub } from "../../convex/parse/scrub";
import { HeardKept } from "./HeardKept";

const HEARD = "Jordan Lee saw a car turning left at 8:42";

describe("HeardKept", () => {
  it("shows one sentence with each removal beside its replacement", () => {
    const { kept, removed } = scrub(HEARD);
    const { container } = render(<HeardKept heard={HEARD} removed={removed} kept={kept} />);
    const line = screen.getByRole("group", { name: "Kept" });
    expect(screen.getAllByRole("group")).toHaveLength(1);
    expect(line).toHaveTextContent(/Jordan Lee.*\[name\] saw a car turning left at 8:42.*\[time\]/);
    const struck = [...container.querySelectorAll("del")].map((d) => d.textContent);
    expect(struck).toEqual(["Jordan Lee", "8:42"]);
    expect(line).toHaveTextContent("removed: name");
    expect(line).toHaveTextContent("removed: time");
  });

  it("keeps punctuation and literal placeholders in place across extra spaces", () => {
    const heard = "  [name]   saw  Jordan Lee, at 8:42.";
    const { kept, removed } = scrub(heard);
    render(<HeardKept heard={heard} removed={removed} kept={kept} />);
    expect(screen.getByRole("group", { name: "Kept" })).toHaveTextContent(
      /^\[name\] saw Jordan Lee.*\[name\], at 8:42.*\[time\]\.$/,
    );
  });

  it("shows the heard text whole when nothing was removed", () => {
    const text = "a car turning left almost hit me";
    const { container } = render(<HeardKept heard={text} removed={[]} kept={text} />);
    expect(container.querySelectorAll("del")).toHaveLength(0);
    expect(screen.getByRole("group", { name: "Kept" })).toHaveTextContent(text);
  });

  it("ignores a removed span that falls outside the heard text", () => {
    const text = "a car turning left";
    render(<HeardKept heard={text} removed={[{ kind: "name", span: [40, 60] }]} kept={text} />);
    expect(screen.getByRole("group", { name: "Kept" })).toHaveTextContent(text);
  });
});
