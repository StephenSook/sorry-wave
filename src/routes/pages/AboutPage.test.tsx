import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AboutPage } from "./AboutPage";

// Test data for the Chicago walk-through.
const sample = "A car on Roosevelt turning left onto Halsted almost hit me while I was walking.";
const corner = "/c/chi-halsted-roosevelt?judge";

afterEach(() => vi.unstubAllEnvs());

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

it("says where spoken and typed words go before the judge steps", () => {
  render(<AboutPage connected />);
  const words = screen.getByRole("region", { name: "Where your words go" });
  expect(words).toHaveAttribute("id", "your-words");
  expect(words).toHaveTextContent("Spoken words go to AssemblyAI to become text.");
  expect(words).toHaveTextContent("We don't store your audio.");
  expect(words).toHaveTextContent("a model reached through AssemblyAI may suggest one");
  expect(words).toHaveTextContent("You still tap the street.");
  expect(words).toHaveTextContent("Typed words are not sent to AssemblyAI or the model.");
  const judges = screen.getByRole("region", { name: "For judges" });
  expect(words.compareDocumentPosition(judges) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
  expect(draw).toHaveTextContent(/Type it.*Draw it/);
  expect(within(draw).getByRole("button", { name: "Copy sample" })).toBeVisible();
  expect(draw).toHaveTextContent("It asks which way they were coming.");
  expect(save).toHaveTextContent(/From the west on Roosevelt Rd.*check your words.*Save/);
  expect(save).toHaveTextContent("It shows Match and how many crashes on file went the same way.");
  expect(within(save).queryByRole("link")).toBeNull();
  expect(voice).toHaveTextContent(/Optional.*Tell what happened.*microphone/);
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
