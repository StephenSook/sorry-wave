import { expect, test, type Page } from "@playwright/test";
import { PROD_URL } from "./urls";

// The production build, as people get it: the dev server's StrictMode mounts every effect twice.
test.use({ baseURL: PROD_URL });

const SLUG = "chi-halsted-roosevelt";

/** Every corners:pile subscription the page asks the backend for, by its arguments. */
function pileAdds(page: Page): string[] {
  const adds: string[] = [];
  page.on("websocket", (ws) =>
    ws.on("framesent", ({ payload }) => {
      try {
        const message = JSON.parse(String(payload)) as {
          type?: string;
          modifications?: { type: string; udfPath?: string; args?: unknown }[];
        };
        if (message.type !== "ModifyQuerySet") return;
        for (const m of message.modifications ?? [])
          if (m.type === "Add" && m.udfPath === "corners:pile") adds.push(JSON.stringify(m.args));
      } catch {
        // Not a JSON frame: no subscription in it.
      }
    }),
  );
  return adds;
}

test("going from home to its corner inside the app downloads the corner's pile once", async ({
  page,
}) => {
  const adds = pileAdds(page);
  await page.goto("/");
  const home = page.getByTestId("home-corner");
  await expect(home.getByTestId("record-layer")).toHaveAttribute("data-records", /^[1-9]/);
  expect(adds).toEqual([JSON.stringify([{ slug: SLUG }])]);

  // A same-document move through the app's router, as every link in the app makes.
  await page.evaluate((href) => {
    const link = document.createElement("a");
    link.href = href;
    link.textContent = "Open the corner";
    link.dataset.testid = "go-corner";
    document.body.append(link);
  }, `/c/${SLUG}`);
  await page.getByTestId("go-corner").click();
  await expect(page).toHaveURL(new RegExp(`/c/${SLUG}$`));
  await expect(page.getByTestId("stage").getByTestId("record-layer")).toHaveAttribute(
    "data-records",
    /^[1-9]/,
  );

  // The corner page reads the pile the home page already holds: no second subscription.
  expect(adds).toEqual([JSON.stringify([{ slug: SLUG }])]);
});
