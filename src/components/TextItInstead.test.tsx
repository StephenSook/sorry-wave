import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextItInstead } from "./TextItInstead";

// TEST DATA: a planted number, to prove the panel does not keep it after asking.
const NUMBER = "678 555 0123";
const LINE = "+14045550100";

let on: boolean | undefined = true;
let throws = false;
const optIn = vi.fn();
vi.mock("convex/react", () => ({
  useQuery: () => {
    if (throws) throw new Error("TEST: the status query failed");
    return on === undefined ? undefined : { on };
  },
  useAction: () => optIn,
}));
vi.mock("../room/device", () => ({ deviceKeyHash: async () => "a".repeat(64) }));

beforeEach(() => {
  on = true;
  throws = false;
  optIn.mockReset();
});
afterEach(() => vi.restoreAllMocks());

function ask(kind: "public" | "judge" = "public") {
  render(<TextItInstead kind={kind} />);
  fireEvent.click(screen.getByRole("button", { name: "Text it instead" }));
  fireEvent.change(screen.getByLabelText(/Your number or iMessage email/), {
    target: { value: NUMBER },
  });
  fireEvent.click(screen.getByRole("button", { name: "Get the line" }));
}

describe("TextItInstead", () => {
  it("shows nothing while the switch is off or loading", () => {
    on = false;
    const { container, rerender } = render(<TextItInstead kind="public" />);
    expect(container).toBeEmptyDOMElement();
    on = undefined;
    rerender(<TextItInstead kind="public" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing, and keeps the page, when its query throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    throws = true;
    const { container } = render(<TextItInstead kind="public" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks with the room's kind and shows the line to text, not the number", async () => {
    optIn.mockResolvedValue({ ok: true, line: LINE });
    ask("judge");
    const link = await screen.findByRole("link", { name: LINE });
    expect(link).toHaveAttribute("href", `sms:${LINE}`);
    expect(optIn).toHaveBeenCalledWith({ handle: NUMBER, keyHash: "a".repeat(64), room: "judge" });
    expect(document.body.textContent).not.toContain("0123");
    expect(
      screen.getByText(/Judge room, unless this number texted the public line first\./),
    ).toBeVisible();
  });

  // Photon's shared-line guide says to send as iMessage, not SMS, and lists a green SMS bubble
  // under "If your message doesn't arrive" (https://photon.codes/docs/beta/get-started/imessage).
  // An Android phone has no iMessage.
  it("says it works only from iMessage, before it asks for a number and with the line", async () => {
    render(<TextItInstead kind="public" />);
    fireEvent.click(screen.getByRole("button", { name: "Text it instead" }));
    expect(
      screen.getByText("It works only from iMessage, so not from an Android phone."),
    ).toBeVisible();
    optIn.mockResolvedValue({ ok: true, line: LINE });
    fireEvent.change(screen.getByLabelText(/Your number or iMessage email/), {
      target: { value: NUMBER },
    });
    fireEvent.click(screen.getByRole("button", { name: "Get the line" }));
    const link = await screen.findByRole("link", { name: LINE });
    expect(link.parentElement?.textContent).toContain(
      `Text what happened to ${LINE} from iMessage.`,
    );
  });

  it("names no room on the public panel", async () => {
    optIn.mockResolvedValue({ ok: true, line: LINE });
    ask();
    await screen.findByRole("link", { name: LINE });
    expect(document.body.textContent).not.toContain("Judge room");
  });

  it("says why when the server refuses, and clears the number", async () => {
    optIn.mockResolvedValue({ ok: false, reason: "FULL" });
    ask();
    expect(await screen.findByText("All lines are taken right now.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Your number or iMessage email/)).toHaveValue("");
  });

  it("says it did not work when the call throws", async () => {
    optIn.mockRejectedValue(new Error("network"));
    ask();
    expect(await screen.findByText("That did not work. Try again soon.")).toBeInTheDocument();
  });
});
