import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, expect, it, vi } from "vitest";
import { AboutPage } from "./AboutPage";

const queries: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown) => queries[getFunctionName(ref as never)],
}));

// Test data for the Chicago walk-through.
const sample = "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";
const corner = "/c/chi-halsted-roosevelt?judge";

afterEach(() => {
  vi.unstubAllEnvs();
  delete queries["gateway:status"];
  delete queries["photon:status"];
});

it("replaces both placeholders with the crash and speech sources and a link to Proof", () => {
  const { container } = render(<AboutPage connected />);
  const real = screen.getByRole("region", { name: "What is real" });
  expect(real).toHaveAttribute("id", "what-is-real");
  expect(real).toHaveTextContent("public city and state crash records");
  expect(real).toHaveTextContent("transcripts of generated voices");
  expect(within(real).getByRole("link")).toHaveAttribute("href", "/proof");
  expect(container.querySelector("[data-pending]")).toBeNull();
  expect(screen.queryByText("Not built yet")).toBeNull();
});

// The phone apps open this section too, and only the website runs the street check.
const MODEL =
  "On the website, when spoken words could mean more than one street, a model reached through AssemblyAI may mark one.";

it("says where spoken and typed words go, before the judge steps", () => {
  render(<AboutPage connected />);
  const words = screen.getByRole("region", { name: "Where your words go" });
  expect(words).toHaveAttribute("id", "words");
  expect(words).toHaveTextContent("Your voice goes to AssemblyAI to become words.");
  expect(words).toHaveTextContent("AssemblyAI is set not to train on it.");
  expect(words).toHaveTextContent("We don't store your audio.");
  const judges = screen.getByRole("region", { name: "For judges" });
  expect(words.compareDocumentPosition(judges) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("names the model only while this deployment runs the check", () => {
  queries["gateway:status"] = { on: true };
  const { unmount } = render(<AboutPage connected />);
  let words = screen.getByRole("region", { name: "Where your words go" });
  expect(words).toHaveTextContent(MODEL);
  expect(words).toHaveTextContent(
    "It gets up to 600 characters of what you said since you tapped Tell what happened, and the corner's street names.",
  );
  expect(words).toHaveTextContent("You still tap the street.");
  expect(words).toHaveTextContent("Typed words are not sent to AssemblyAI or the model.");
  unmount();

  for (const status of [{ on: false }, undefined]) {
    queries["gateway:status"] = status;
    const view = render(<AboutPage connected />);
    words = screen.getByRole("region", { name: "Where your words go" });
    expect(words).not.toHaveTextContent(/model/);
    expect(words).toHaveTextContent("Typed words are not sent to AssemblyAI.");
    view.unmount();
  }
});

it("names no model on a build with no backend", () => {
  queries["gateway:status"] = { on: true };
  render(<AboutPage connected={false} />);
  expect(screen.getByRole("region", { name: "Where your words go" })).not.toHaveTextContent(
    /model/,
  );
});

it("numbers the six judge steps in order with working destinations", () => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:3210");
  render(<AboutPage connected />);
  const judges = screen.getByRole("region", { name: "For judges" });
  expect(judges).toHaveAttribute("id", "judges");
  const list = within(judges).getByRole("list");
  expect(list.tagName).toBe("OL");
  const steps = within(list).getAllByRole("listitem");
  expect(steps).toHaveLength(6);
  const [open, draw, save, voice, proof, api] = steps;
  expect(open).toHaveTextContent("Chicago");
  expect(within(open).getByRole("link")).toHaveAttribute("href", corner);
  expect(draw).toHaveTextContent(
    "Tap Try the sample. It types this sentence for you and draws it.",
  );
  expect(within(draw).getByRole("button", { name: "Copy sample" })).toBeVisible();
  // True whether or not the sample names the way they were coming.
  expect(save).toHaveTextContent(
    /If it asks which way they were coming, tap From the west on Roosevelt Rd\. Check your words and tap Save\./,
  );
  expect(save).toHaveTextContent("It shows Match and how many crashes on file went the same way.");
  expect(within(save).queryByRole("link")).toBeNull();
  expect(voice).toHaveTextContent(/Optional.*Tell what happened.*microphone/);
  expect(voice).toHaveTextContent(/Big screen.*Copy link/);
  expect(within(voice).getByRole("link")).toHaveAttribute("href", corner);
  expect(within(proof).getByRole("link", { name: /Proof/ })).toHaveAttribute("href", "/proof");
  expect(proof).toHaveTextContent("See crash counts, file hashes and kernel parity.");
  expect(api).toHaveTextContent("Read-only API");
  for (const path of ["proof", "stats"]) {
    const url = `http://127.0.0.1:3211/api/${path}`;
    expect(within(api).getByRole("link", { name: `curl ${url}` })).toHaveAttribute("href", url);
  }
});

it.each([
  ["the build has no Convex URL", undefined, true],
  ["the app runs without a backend", "https://example.convex.cloud", false],
])("does not offer curl commands when %s", (_, url, connected) => {
  vi.stubEnv("VITE_CONVEX_URL", url);
  render(<AboutPage connected={connected} />);
  expect(screen.getByText("Backend not configured.")).toBeVisible();
  expect(screen.queryByText(/^curl /)).toBeNull();
});

it("keeps the judge flag once and uses the configured Convex site for the API", () => {
  window.history.replaceState(null, "", "/about?judge#judges");
  vi.stubEnv("VITE_CONVEX_URL", "https://example.convex.cloud");
  render(<AboutPage connected />);
  const judges = within(screen.getByRole("region", { name: "For judges" }));
  expect(judges.getByRole("link", { name: /Chicago/ })).toHaveAttribute("href", corner);
  expect(judges.getByRole("link", { name: /Proof/ })).toHaveAttribute("href", "/proof?judge");
  expect(judges.getByText("curl https://example.convex.site/api/stats")).toBeVisible();
});

it("copies the displayed sample word for word", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<AboutPage connected />);
  expect(screen.getByText(sample)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Copy sample" }));
  expect(writeText).toHaveBeenCalledExactlyOnceWith(sample);
  expect(await screen.findByText("Copied")).toBeVisible();
});

it("leaves the sample available for manual copying if clipboard access fails", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error()) } });
  render(<AboutPage connected />);
  fireEvent.click(screen.getByRole("button", { name: "Copy sample" }));
  expect(await screen.findByText(/select.*copy/i)).toBeVisible();
  expect(screen.getByText(sample)).toBeVisible();
  expect(screen.queryByText("Copied")).toBeNull();
});

it("offers judges the text line only while texting is on", () => {
  for (const [status, shown] of [
    [{ on: true }, true],
    [{ on: false }, false],
    [undefined, false],
  ] as const) {
    queries["photon:status"] = status;
    const view = render(<AboutPage connected />);
    const judges = screen.getByRole("region", { name: "For judges" });
    expect(/Text it instead.*iMessage.*all are taken/.test(judges.textContent)).toBe(shown);
    expect(judges.textContent.includes("not from an Android phone")).toBe(shown);
    view.unmount();
  }
});

it("says where texted words go only while texting is on", () => {
  queries["photon:status"] = { on: true };
  const { unmount } = render(<AboutPage connected />);
  const words = screen.getByRole("region", { name: "Where your words go" });
  expect(words).toHaveTextContent("the chat goes through Photon, which keeps its own copy");
  expect(words).toHaveTextContent(
    "We remove the names, plates, phone numbers and emails we can spot, read the rest for up to 23 hours, and a cleanup every 10 minutes then deletes it.",
  );
  expect(words).toHaveTextContent("A YES saves what happened, never your words.");
  expect(words).toHaveTextContent("For your number we keep only a coded copy.");
  expect(words).toHaveTextContent(
    "Voice notes go to AssemblyAI to become text, only after we have sent the message that says so, and only their first two minutes become text. We ask AssemblyAI to delete the text and the audio as soon as we have read it, and we don't store voice notes.",
  );
  unmount();
  for (const status of [{ on: false }, undefined]) {
    queries["photon:status"] = status;
    const view = render(<AboutPage connected />);
    expect(screen.getByRole("region", { name: "Where your words go" })).not.toHaveTextContent(
      /Photon/,
    );
    view.unmount();
  }
});
