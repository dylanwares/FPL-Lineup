import type { ContentFeed } from "../src/content/model";
import { expect, test } from "./fixtures";

test("returning to the app moves the ticker on to the new gameweek without a reload", async ({ page }) => {
  await page.clock.install();
  await page.goto("/fixtures");
  await expect(page.locator("tr[data-team]")).toHaveCount(20);
  const { nextGw, generatedAt } = await (await page.request.get("/api/version")).json();
  await expect(page.getByText(`GW${nextGw}–${nextGw + 4}`)).toBeVisible();

  // The server moves on a gameweek while the app is in the background.
  const { url } = await (await page.request.get("/api/version")).json();
  const file = await (await page.request.get(url)).json();
  const next = { hash: "test-next", url: "/api/bootstrap/test-next", generatedAt: generatedAt + 60 };
  await page.route("**/api/version", (r) => r.fulfill({ json: next }));
  await page.route("**/api/bootstrap/test-next", (r) =>
    r.fulfill({ json: { ...file, currentGw: nextGw, nextGw: nextGw + 1 } }),
  );
  await page.clock.fastForward(20_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(`GW${nextGw + 1}–${nextGw + 5}`)).toBeVisible();
});

test("returning to the Content tab shows new items straight away", async ({ page }) => {
  await page.clock.install();
  const item = (title: string): ContentFeed["items"][number] => ({
    kind: "article",
    source: "Source",
    url: `https://example.com/${title}`,
    title,
    summary: null,
    imageUrl: null,
    publishedAt: new Date().toISOString(),
  });
  let items = [item("First")];
  await page.route("**/api/content", (r) => r.fulfill({ json: { items } }));
  await page.goto("/content");
  await expect(page.getByRole("link", { name: /First/ })).toBeVisible();

  items = [item("Second"), ...items];
  await page.clock.fastForward(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("link", { name: /Second/ })).toBeVisible();
});
