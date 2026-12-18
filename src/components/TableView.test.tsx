import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TableView } from "./TableView";

const corner = "chi-halsted-roosevelt";
const name = "See it on your table";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TableView", () => {
  it("leaves no control on desktop", () => {
    vi.spyOn(DOMTokenList.prototype, "supports").mockReturnValue(false);
    const { container } = render(<TableView corner={corner} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("links to the selected USDZ without an Android UA", () => {
    vi.spyOn(DOMTokenList.prototype, "supports").mockReturnValue(true);
    render(<TableView corner="nyc-atlantic-flatbush" />);
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      "/api/models/nyc-atlantic-flatbush.usdz",
    );
  });

  it("offers only Quick Look when AR links are supported, even with an Android UA", () => {
    vi.spyOn(DOMTokenList.prototype, "supports").mockImplementation((token) => token === "ar");
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
    render(<TableView corner={corner} />);
    const link = screen.getByRole("link", { name });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(link).toHaveAttribute("rel", "ar");
    expect(link).toHaveAttribute("href", "/api/models/chi-halsted-roosevelt.usdz");
    expect(link.firstChild).toBeInstanceOf(HTMLImageElement);
    expect(link.childNodes).toHaveLength(1);
  });

  it.each([
    { userAgent: "Mozilla/5.0 (Linux; Android 14)" },
    { userAgent: "", userAgentData: { platform: "Android" } },
  ])("links to the plain GLB and returns to this corner on Android ($userAgent)", (browser) => {
    vi.stubGlobal("navigator", browser);
    render(<TableView corner={corner} />);
    const link = screen.getByRole("link", { name });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(link).not.toHaveAttribute("rel", "ar");
    expect(link).toHaveAttribute(
      "href",
      "intent://arvr.google.com/scene-viewer/1.2?file=" +
        encodeURIComponent(`https://${location.host}/api/models/chi-halsted-roosevelt-ar.glb`) +
        "&mode=ar_preferred&title=Halsted%20St%20and%20Roosevelt%20Rd" +
        "#Intent;scheme=https;package=com.google.android.googlequicksearchbox;" +
        "action=android.intent.action.VIEW;S.browser_fallback_url=" +
        encodeURIComponent(`${location.origin}/c/chi-halsted-roosevelt`) +
        ";end;",
    );
  });

  it("hides unknown corners on a supported device", () => {
    vi.spyOn(DOMTokenList.prototype, "supports").mockReturnValue(true);
    const { container } = render(<TableView corner="unknown" />);
    expect(container).toBeEmptyDOMElement();
  });
});
