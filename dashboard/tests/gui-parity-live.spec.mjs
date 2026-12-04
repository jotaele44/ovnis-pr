import { expect, test } from "@playwright/test";

// live-caribbean-scanner: the /live globe against the real backend. The backend
// reads a throwaway copy of tests/fixtures/live_finds.jsonl (see
// gui-parity.playwright.config.mjs), so counts are checked against what
// GET /live/finds actually returns rather than hard-coded. Nothing here depends
// on a social or news source answering; the one test that starts a real scan
// only checks that the scan was accepted, and runs last.

async function openLive(page) {
  const findsResponse = page.waitForResponse(
    (response) => response.url().includes("/live/finds") && response.status() === 200,
  );
  await page.goto("/live", { waitUntil: "domcontentloaded" });
  return (await findsResponse).json();
}

const feed = (page) => page.getByRole("region", { name: "Newest finds" }).or(page.getByRole("region", { name: "Finds without a place" }));

test("the live globe is reachable from the case registry header", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: "Live Caribbean scan" }).click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.getByTestId("live-status")).toBeVisible();
  await page.getByRole("link", { name: "Back to the case registry" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("the feed lists every live find the backend returned, and search narrows it", async ({ page }) => {
  const finds = await openLive(page);
  expect(finds.length, "the e2e fixture intake should not be empty").toBeGreaterThan(0);
  await expect(page.getByTestId("feed-count")).toHaveText(String(finds.length));
  await expect(page.getByTestId("live-find")).toHaveCount(finds.length);

  const placeName = finds.find((f) => f.place)?.place.name;
  await page.getByRole("searchbox", { name: "Search live finds" }).fill(placeName);
  const expected = finds.filter((f) => JSON.stringify(f).toLowerCase().includes(placeName.toLowerCase())).length;
  await expect(page.getByTestId("live-find")).toHaveCount(expected);

  await page.getByRole("searchbox", { name: "Search live finds" }).fill("zzz-no-such-find-zzz");
  await expect(page.getByText("No find matches this search and filter.")).toBeVisible();
});

test("finds without a place are counted and listed on demand", async ({ page }) => {
  const finds = await openLive(page);
  const unplaced = finds.filter((f) => !f.place).length;
  const counter = page.getByTestId("unplaced-count");
  await expect(counter).toHaveText(`${unplaced} without a place`);
  await counter.click();
  await expect(feed(page).getByRole("heading", { name: /Finds without a place/ })).toBeVisible();
  await expect(page.getByTestId("live-find")).toHaveCount(unplaced);
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByTestId("live-find")).toHaveCount(finds.length);
});

test("category chips filter the finds", async ({ page }) => {
  const finds = await openLive(page);
  await page.getByRole("group", { name: "Category" }).getByRole("button", { name: "Cryptid" }).click();
  await expect(page.getByTestId("live-find")).toHaveCount(finds.filter((f) => f.category === "cryptid").length);
});

test("the tour visits placed finds and can be stopped", async ({ page }) => {
  const finds = await openLive(page);
  const placed = finds.filter((f) => f.place).length;
  await page.getByRole("button", { name: "Start tour" }).click();
  await expect(page.getByTestId("tour-progress")).toContainText(`Tour · 1 / ${placed}`);
  await expect(page.getByTestId("stop-card")).toContainText("Next stop");
  await page.getByRole("button", { name: "Stop tour" }).click();
  await expect(page.getByTestId("tour-progress")).toBeHidden();
  await expect(page.getByRole("button", { name: "Start tour" })).toBeVisible();
});

test("selecting a find shows its card with the source link", async ({ page }) => {
  const finds = await openLive(page);
  const first = finds[0];
  await page.getByTestId("live-find").first().getByRole("button").first().click();
  const card = page.getByTestId("stop-card");
  await expect(card).toContainText(first.title);
  await expect(card.getByRole("link", { name: "Open source" })).toHaveAttribute("href", first.url);
});

test("the sources panel shows every adapter and which need a key", async ({ page }) => {
  const statusResponse = page.waitForResponse((r) => r.url().includes("/live/status") && r.status() === 200);
  await page.goto("/live", { waitUntil: "domcontentloaded" });
  const status = await (await statusResponse).json();
  await page.getByRole("button", { name: "Sources" }).click();
  const dialog = page.getByRole("dialog", { name: "Sources" });
  for (const adapter of status.adapters) {
    await expect(dialog.getByTestId(`source-${adapter.id}`)).toContainText(adapter.label);
  }
  const youtube = status.adapters.find((a) => a.id === "youtube");
  if (!youtube.has_credentials) {
    await expect(dialog.getByTestId("source-youtube")).toContainText("needs key");
  }
});

test("a pasted link is added to the globe, and a dismissed find leaves the feed", async ({ page }) => {
  const finds = await openLive(page);
  const url = `https://www.instagram.com/reel/e2e-${Date.now()}/`;
  await page.getByRole("button", { name: "Add link" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add a link" });
  await dialog.getByLabel("Link").fill(url);
  await dialog.getByLabel("Note").fill("Luces extrañas sobre Fajardo, grabado anoche");
  await dialog.getByRole("button", { name: "Add to the globe" }).click();
  await expect(page.getByText("Link added.")).toBeVisible();
  await expect(page.getByTestId("feed-count")).toHaveText(String(finds.length + 1));
  await expect(page.getByTestId("stop-card")).toContainText("Fajardo");

  const row = page.getByTestId("live-find").filter({ hasText: "Fajardo" });
  await row.getByRole("button", { name: /^Dismiss:/ }).click();
  await expect(page.getByTestId("feed-count")).toHaveText(String(finds.length));
});

test("a non-link is refused with a reason", async ({ page }) => {
  await openLive(page);
  await page.getByRole("button", { name: "Add link" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add a link" });
  // The browser's type=url check passes an ftp: link; only the backend refuses
  // it, so this exercises the server-side reason reaching the dialog.
  await dialog.getByLabel("Link").fill("ftp://example.org/clip.mp4");
  await dialog.getByRole("button", { name: "Add to the globe" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Paste a full http(s) link");
});

test("auto-scan can be switched on and off, and Scan now starts a scan", async ({ page }) => {
  // Switching auto-scan on runs a real scan at once; give it time to finish.
  test.setTimeout(180_000);
  await openLive(page);
  const select = page.getByRole("combobox", { name: "Auto-scan" });
  const on = page.waitForResponse((r) => r.url().endsWith("/live/autoscan") && r.status() === 200);
  await select.selectOption("60");
  expect((await (await on).json()).autoscan_minutes).toBe(60);
  await expect(page.getByTestId("live-status")).toHaveText(/Watching the Caribbean|Scanning the Caribbean/i);
  const off = page.waitForResponse((r) => r.url().endsWith("/live/autoscan") && r.status() === 200);
  await select.selectOption("0");
  expect((await (await off).json()).autoscan_minutes).toBe(0);

  // Wait out the scan the auto-scan switch just started before asking for one.
  await expect(page.getByRole("button", { name: "Scan now" })).toBeEnabled({ timeout: 120_000 });
  const scan = page.waitForResponse((r) => r.url().endsWith("/live/scan"));
  await page.getByRole("button", { name: "Scan now" }).click();
  expect((await scan).status()).toBe(202);
  await expect(page.getByRole("status").filter({ hasText: "Scan started" })).toBeVisible();
});
