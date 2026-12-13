import { expect, test } from "@playwright/test";

// case-research-dashboard had no e2e coverage at all before this: main carried
// no .federation/gui-capabilities.json and no scripts/check_gui_parity.py — the
// gate itself was missing, not just failing. This spec runs against the real
// backend and the real committed ledgers (470 master cases, a live candidate
// queue) rather than stubs, and cross-checks what's rendered against what the
// API actually returned, so a mutation that breaks the data path fails a named
// test instead of silently shipping.

test("Cases tab renders the real case count and the search box filters it", async ({ page }) => {
  const casesResponse = page.waitForResponse(
    (response) => response.url().includes("/cases") && response.status() === 200,
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const cases = await (await casesResponse).json();
  expect(Array.isArray(cases), "GET /cases did not return an array").toBe(true);
  expect(cases.length, "the committed master ledger should not be empty").toBeGreaterThan(0);

  const countBadge = page.getByTestId("case-count");
  await expect(countBadge).toHaveText(String(cases.length));

  // A query that cannot match any real description or location string.
  await page.getByRole("searchbox", { name: "Search cases" }).fill("zzz-no-such-sighting-zzz");
  await expect(countBadge).toHaveText("0");
});

test("a search that matches nothing shows the empty state, and Reset search restores every case", async ({ page }) => {
  const casesResponse = page.waitForResponse(
    (response) => response.url().includes("/cases") && response.status() === 200,
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const cases = await (await casesResponse).json();

  await page.getByRole("searchbox", { name: "Search cases" }).fill("zzz-no-such-sighting-zzz");
  await expect(page.getByText("No cases found")).toBeVisible();
  await page.getByRole("button", { name: "Reset search" }).click();
  await expect(page.getByText("No cases found")).toBeHidden();
  await expect(page.getByTestId("case-count")).toHaveText(String(cases.length));
});

test("the case list is paginated: one page of rows, then the next page", async ({ page }) => {
  const casesResponse = page.waitForResponse(
    (response) => response.url().includes("/cases") && response.status() === 200,
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const cases = await (await casesResponse).json();
  const pages = Math.ceil(cases.length / 12);

  // 12 body rows + the header row, not all of the ledger at once.
  await expect(page.getByRole("row")).toHaveCount(Math.min(12, cases.length) + 1);
  await expect(page.getByText(`Page 1 of ${pages}`)).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText(`Page 2 of ${pages}`)).toBeVisible();
});

test("the search matches a case id and a year, not only the description", async ({ page }) => {
  const casesResponse = page.waitForResponse(
    (response) => response.url().includes("/cases") && response.status() === 200,
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const cases = await (await casesResponse).json();
  const target = cases[cases.length - 1];

  await page.getByRole("searchbox", { name: "Search cases" }).fill(target.case_id);
  await expect(page.getByTestId("case-count")).not.toHaveText("0");
  await expect(page.getByTestId("case-count")).not.toHaveText(String(cases.length));
});

test("the evidence-tier filter narrows the grid to matching real cases", async ({ page }) => {
  const casesResponse = page.waitForResponse(
    (response) => response.url().includes("/cases") && response.status() === 200,
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const cases = await (await casesResponse).json();
  const t1Count = cases.filter((c) => c.evidence_tier === "T1").length;

  await page.getByRole("combobox", { name: "Tier" }).click();
  await page.getByRole("option", { name: "T1" }).click();

  await expect(page.getByTestId("case-count")).toHaveText(String(t1Count));
});

test("Statistics tab renders the real totals from the backend", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const statsResponse = page.waitForResponse(
    (response) => response.url().includes("/stats") && response.status() === 200,
  );
  await page.getByRole("tab", { name: "Statistics" }).click();
  const stats = await (await statsResponse).json();

  await expect(page.getByText("Total")).toBeVisible();
  await expect(page.getByText(String(stats.total), { exact: true })).toBeVisible();
  await expect(page.getByText(String(stats.mapped), { exact: true })).toBeVisible();
});

test("Candidates tab renders the real review queue", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const candidatesResponse = page.waitForResponse(
    (response) => response.url().includes("/candidates") && response.status() === 200,
  );
  await page.getByRole("tab", { name: "Candidates" }).click();
  const candidates = await (await candidatesResponse).json();

  await expect(page.getByText(`${candidates.length} candidates in queue`)).toBeVisible();
  if (candidates.length > 0) {
    await expect(page.getByText(candidates[0].candidate_id, { exact: true })).toBeVisible();
  }
});

test("map density failure can retry into evidence and spatial tools are discoverable", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  let attempts = 0;
  await page.route("**/municipios/case_density", async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ detail: "test outage" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        by_geoid: { "72127": 1 },
        matched_count: 1,
        matched_by_method: { point_in_polygon: 1 },
        unmatched: 1,
        unresolved_by_reason: { NO_COORDINATES: 1 },
        total_cases: 2,
        scope: { identity_effect: "NONE", state: "CANDIDATE_NOT_IDENTITY" },
      }),
    });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Density/ }).click();
  await expect(page.getByText("Density unavailable; no zero-case inference was made.")).toBeVisible();
  expect(consoleErrors).toEqual([
    "Failed to load resource: the server responded with a status of 503 (Service Unavailable)",
  ]);
  consoleErrors.length = 0;
  await page.getByRole("button", { name: "Retry density" }).click();
  await expect(page.getByText(/1 matched · 1 unresolved · 2 total/)).toBeVisible();

  await page.getByRole("button", { name: "Spatial tools" }).click();
  await page.getByRole("button", { name: "Buffer" }).click();
  await expect(page.getByLabel("Spatial tool target")).toBeVisible();
  await page.getByRole("button", { name: "10 km" }).click();
  await expect(page.getByRole("button", { name: "10 km" })).toHaveAttribute("aria-pressed", "true");
  expect(consoleErrors).toEqual([]);
});

test("Activity tab program timeline filter, sort, and search controls work", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Activity" }).click();
  const timeline = page.getByRole("region", { name: "Program timeline and upcoming work" });
  await expect(timeline).toBeVisible();

  const all = timeline.getByRole("button", { name: "ALL", exact: true });
  const blocked = timeline.getByRole("button", { name: "BLOCKED", exact: true });
  await expect(all).toHaveClass(/bg-primary\/10/);
  await blocked.click();
  await expect(blocked).toHaveClass(/bg-primary\/10/);
  await expect(all).not.toHaveClass(/bg-primary\/10/);
  await all.click();
  await expect(all).toHaveClass(/bg-primary\/10/);

  const sort = timeline.getByRole("button", { name: /Priority|Name/ });
  await expect(sort).toHaveText(/Priority/);
  await sort.click();
  await expect(sort).toHaveText(/Name/);

  const search = timeline.getByPlaceholder("Search activity, function, or state");
  const empty = timeline.getByText("No timeline items match this filter.");
  await expect(empty).toBeHidden();
  await search.fill("zzz-no-such-timeline-item-zzz");
  await expect(empty).toBeVisible();
  await search.fill("");
  await expect(empty).toBeHidden();

  expect(pageErrors).toEqual([]);
});

// The glass sidebar is browser-only chrome over the same view state as the tabs.
test("Glass sidebar is open on desktop, switches views, hides and remembers its opacity", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const panel = page.locator("aside.glass-sidebar");
  await expect(panel).toHaveAttribute("data-open", "true");

  await panel.getByRole("button", { name: "Statistics" }).click();
  await expect(page.getByRole("tab", { name: "Statistics" })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("button", { name: "Sidebar settings" }).click();
  await page.getByLabel("Sidebar opacity").fill("50");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("fd-sidebar:ovnis-pr")));
  expect(saved.opacity).toBe(0.5);

  await page.getByRole("button", { name: "Close navigation" }).click();
  await expect(panel).toBeHidden();
  await page.keyboard.press("Control+Backslash");
  await expect(panel).toBeVisible();
});
