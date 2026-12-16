import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CORNER_LEXICONS } from "../../convex/parse/corners";
import { scrub } from "../../convex/parse/scrub";
import { ConsentSheet, type ConsentSheetProps } from "./ConsentSheet";
import { CONSENT_VERSION } from "./consent";

const ATLANTIC_FLATBUSH = CORNER_LEXICONS["nyc-atlantic-flatbush"];
const HEARD = "Maria Lopez saw a car turning right almost hit me in the crosswalk";

function renderSheet(props: Partial<ConsentSheetProps> = {}) {
  const onConfirm = vi.fn<ConsentSheetProps["onConfirm"]>();
  const onCancel = vi.fn();
  render(
    <ConsentSheet
      heard={HEARD}
      matchesArrow={(reading) => reading.movement === "RIGHT"}
      corner={ATLANTIC_FLATBUSH}
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onConfirm, onCancel };
}

function keptRegion() {
  return screen.getByRole("group", { name: "Kept" });
}

describe("ConsentSheet", () => {
  it("shows the exact text that will be saved, after the scrub", () => {
    renderSheet();
    const expected = scrub(HEARD, { corner: ATLANTIC_FLATBUSH }).kept;
    expect(expected.startsWith("[name]")).toBe(true);
    expect(keptRegion()).toHaveTextContent(expected);
  });

  it("says names are removed as best we can, the person has the final say, and no raw audio is stored", () => {
    renderSheet();
    expect(screen.getByText(/names are removed automatically, as best we can/i)).toBeVisible();
    expect(screen.getByText(/you have the final say/i)).toBeVisible();
    expect(screen.getByText("No raw audio is stored by us.")).toBeVisible();
    expect(screen.queryByText(/train/i)).toBeNull();
  });

  it("removes a tapped word from the text passed to onConfirm", () => {
    const { onConfirm } = renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove crosswalk" }));
    expect(within(keptRegion()).queryByRole("button", { name: "Remove crosswalk" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [text] = onConfirm.mock.calls[0];
    expect(text).toBe("[name] saw a car turning right almost hit me in the");
    expect(text).not.toMatch(/crosswalk/);
  });

  it("calls nothing until Save is pressed", () => {
    const { onConfirm, onCancel } = renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove saw" }));
    fireEvent.click(screen.getByRole("button", { name: /undo/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show it on the public corner" }));
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove me" }));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Don't save" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("puts the last removed word back with Undo", () => {
    const { onConfirm } = renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove crosswalk" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo: put back crosswalk" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][0]).toBe(scrub(HEARD, { corner: ATLANTIC_FLATBUSH }).kept);
  });

  it("passes the consent with the person's corner choice, words kept and no training disclosure", () => {
    const { onConfirm } = renderSheet();
    const box = screen.getByRole("checkbox", { name: "Show it on the public corner" });
    expect(box).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][1]).toEqual({
      publicCorner: false,
      storeWords: true,
      trainingDisclosed: false,
      version: CONSENT_VERSION,
    });
  });

  it("passes publicCorner true when the box is ticked", () => {
    const { onConfirm } = renderSheet();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show it on the public corner" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][1].publicCorner).toBe(true);
  });

  it("saves once, however many times Save is pressed", () => {
    const { onConfirm } = renderSheet();
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(save).toBeDisabled();
  });

  it("will not save words that no longer say how they moved", () => {
    const { onConfirm } = renderSheet();
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove turning" }));
    expect(screen.getByText("These words no longer match the arrow.")).toBeVisible();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("lets the person save when the scrub alone took the words that said how they moved", () => {
    // "Hung" is kept a possible name, so the scrub removes it and the scrubbed words read no
    // movement. The person removed nothing, so nothing they did can hold Save back.
    const heard = "My friend hung a right onto Flatbush and a car almost hit us";
    const scrubbed = scrub(heard, { corner: ATLANTIC_FLATBUSH }).kept;
    expect(scrubbed).toBe("My friend [name] a right onto Flatbush and a car almost hit us");
    const { onConfirm } = renderSheet({ heard });
    expect(screen.queryByText("These words no longer match the arrow.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("starts over when the heard text changes", () => {
    const onConfirm = vi.fn<ConsentSheetProps["onConfirm"]>();
    const { rerender } = render(
      <ConsentSheet
        heard={HEARD}
        matchesArrow={(reading) => reading.movement === "RIGHT"}
        corner={ATLANTIC_FLATBUSH}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(within(keptRegion()).getByRole("button", { name: "Remove crosswalk" }));
    const next = "a bus turning left almost hit me on Flatbush";
    rerender(
      <ConsentSheet
        heard={next}
        matchesArrow={(reading) => reading.movement === "LEFT"}
        corner={ATLANTIC_FLATBUSH}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm.mock.calls[0][0]).toBe(scrub(next, { corner: ATLANTIC_FLATBUSH }).kept);
  });
});
