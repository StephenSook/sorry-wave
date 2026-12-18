import { afterEach, describe, expect, it } from "vitest";
import { typing } from "./typing";

describe("typing", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function focused(html: string, selector: string): void {
    document.body.innerHTML = html;
    document.querySelector<HTMLElement>(selector)!.focus();
  }

  it("is true in a shown text box", () => {
    focused("<form><textarea></textarea></form>", "textarea");
    expect(typing()).toBe(true);
  });

  it("is false in a text box whose form was hidden (the box while the words are checked)", () => {
    focused("<form><textarea></textarea></form>", "textarea");
    document.querySelector("form")!.hidden = true;
    expect(typing()).toBe(false);
  });

  it("is false on a button", () => {
    focused("<button>Draw it</button>", "button");
    expect(typing()).toBe(false);
  });
});
