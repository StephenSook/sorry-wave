import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { scan } from "../scripts/check-facts.mjs";

test("the browser shows only documented numbers on the proof page", async ({ page }) => {
  await page.goto("/proof");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "Proof" })).toBeVisible();
  const facts = JSON.parse(readFileSync("docs/facts.json", "utf8"));
  const result = scan("/proof", await main.innerText(), facts);
  expect(result.errors).toEqual([]);
});
