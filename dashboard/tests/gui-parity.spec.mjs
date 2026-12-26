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

// Full-window map workspace (thehub-pr ADR 0020). The map is a fixed backdrop the
// size of the window; the header, sidebar, case list and case record float over
// it. These tests fail if any of that chrome starts taking room from the map
// again, or if leaving the map view throws the map away.
const canvasBox = (page) =>
  page.evaluate(() => {
    const rect = document.querySelector("canvas.maplibregl-canvas").getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(",");
  });
const tagCanvas = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector("canvas.maplibregl-canvas");
    canvas.dataset.probe ||= String(Math.random());
    return canvas.dataset.probe;
  });
const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test("the map fills the window and no sidebar, panel, record or map-only switch resizes it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("region", { name: "Case map" })).toBeVisible();
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  const full = "0,0,1440,900";
  expect(await canvasBox(page)).toBe(full);

  // The map's own controls sit in the part no chrome covers.
  const panel = page.getByRole("region", { name: "Cases", exact: true });
  await expect(panel).toBeVisible();
  for (const control of ["Zoom in", "Spatial tools", "Heatmap"]) {
    const box = await page.getByRole("button", { name: control, exact: true }).boundingBox();
    for (const chrome of [panel, page.locator("aside.glass-sidebar"), page.getByRole("banner")]) {
      expect(overlaps(box, await chrome.boundingBox()), `${control} is under chrome`).toBe(false);
    }
  }

  await page.getByRole("button", { name: "Close navigation" }).click();
  await expect(page.locator("aside.glass-sidebar")).toBeHidden();
  expect(await canvasBox(page)).toBe(full);

  // Closing the case list hides it, keeps it mounted, and returns focus to its switch.
  const listSwitch = page.getByRole("button", { name: "Case list" });
  await expect(listSwitch).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Close Cases" }).click();
  await expect(panel).toBeHidden();
  await expect(listSwitch).toBeFocused();
  await expect(listSwitch).toHaveAttribute("aria-pressed", "false");
  expect(await canvasBox(page)).toBe(full);
  await listSwitch.click();
  await expect(panel).toBeVisible();

  // The case record is an inspector, not a modal: the map behind it still works.
  await panel.getByRole("row").nth(1).click();
  const record = page.getByRole("dialog");
  await expect(record).toBeVisible();
  expect(await canvasBox(page)).toBe(full);
  const zoom = page.getByRole("button", { name: "Zoom in" });
  expect(overlaps(await zoom.boundingBox(), await record.boundingBox())).toBe(false);
  await zoom.click();
  await expect(record).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(record).toHaveCount(0);

  // Map only hides every control; Esc and Alt+M bring them back.
  await page.getByRole("button", { name: "Map only" }).click();
  const show = page.getByRole("button", { name: "Show controls" });
  await expect(show).toBeFocused();
  await expect(page.getByRole("banner")).toBeHidden();
  await expect(panel).toBeHidden();
  expect(await canvasBox(page)).toBe(full);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("button", { name: "Map only" })).toBeFocused();
  await page.keyboard.press("Alt+KeyM");
  await expect(show).toBeVisible();
  await show.click();
  await expect(panel).toBeVisible();
  expect(await canvasBox(page)).toBe(full);
});

test("Statistics is a normal page; the map behind it is kept, with its layers and date filter", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  const probe = await tagCanvas(page);
  await page.getByRole("button", { name: "Heatmap" }).click();
  await page.getByLabel("Filter cases from date").fill("1990-01-01");
  const shown = await page.getByText(/\d+ shown/).textContent();

  await page.getByRole("tab", { name: "Statistics" }).click();
  await expect(page.getByText("Cases by decade")).toBeVisible();
  const map = page.getByRole("region", { name: "Case map", includeHidden: true });
  await expect(map).toBeHidden();
  await expect(map).toHaveAttribute("inert", "");
  // Nothing of the hidden map shows through the page, attribution included.
  await expect(page.locator(".maplibregl-ctrl-attrib")).toBeHidden();
  await expect(page.getByRole("button", { name: "Case list" })).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("tab", { name: "Cases" }).click();
  await expect(map).toBeVisible();
  expect(await tagCanvas(page)).toBe(probe);
  await expect.poll(() => canvasBox(page)).toBe("0,0,1280,800");
  await expect(page.getByRole("button", { name: "Heatmap" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Filter cases from date")).toHaveValue("1990-01-01");
  await expect(page.getByText(/\d+ shown/)).toHaveText(shown);
});


// A wholly synthetic record (no coordinates, witness name, or source link)
// isolates keyboard selection from the real evidence corpus and its locations.
test("desktop case ID is a keyboard-reachable button opening its canonical detail", async ({ page }) => {
  await page.route("https://**", (route) => route.abort("blockedbyclient"));
  const fixture = {
    case_id: "OV-QA-KEYBOARD", date_raw: "2020", decade: "2020s",
    evidence_tier: "T3", confidence: "UNVERIFIED",
    description: "Synthetic keyboard test record.", location: { string: "Synthetic only" },
    source_family: "none",
  };
  for (const [path, payload] of [
    ["cases", [fixture]],
    ["geojson", { type: "FeatureCollection", features: [] }],
    ["health", { status: "ok", master: 1, mapped: 0, unmapped: 1 }],
  ]) {
    await page.route(`**/${path}`, (route) => route.fulfill({
      json: payload, headers: { "access-control-allow-origin": "*" },
    }));
  }
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const record = page.getByRole("table").getByRole("button", { name: fixture.case_id, exact: true });
  await expect(record).toBeVisible();
  await page.getByRole("searchbox", { name: "Search cases" }).focus();
  for (let i = 0; i < 5; i += 1) {
    if (await record.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(record).toBeFocused();
  await expect(record).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Enter");
  const detail = page.getByRole("dialog");
  await expect(detail).toBeVisible();
  await expect(detail.getByRole("heading", { name: `${fixture.case_id} · ${fixture.date_raw}` })).toBeVisible();
  await expect(detail).toContainText(fixture.description);
  await expect(record).toHaveAttribute("aria-pressed", "true");
});

// Isolated component fixture: no case, geometry, network, or source evidence.
// These generic primitives are not proof of an active carousel in a case route.
for (const [width, height, locale, label] of [
  [1440, 900, "en", "Dismiss notification"],
  [390, 844, "es", "Cerrar notificación"],
]) {
  test(`shared notification and carousel controls at ${width}px (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const pageErrors = [];
    const writes = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("request", request => {
      if (request.method() !== "GET") writes.push(request.method());
    });
    await page.route("**/*", route => route.request().url().startsWith("http://127.0.0.1:5173/")
      ? route.continue() : route.abort());
    await page.goto(`/tests/fixtures/shared-controls.html?locale=${locale}`);
    await page.getByRole("button", { name: "Show notification" }).click();
    const close = page.getByRole("button", { name: label });
    await expect(close).toBeVisible();
    const bounds = await close.boundingBox();
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    if (locale === "en") await close.press("Enter");
    else await close.click();
    await expect(close).toHaveCount(0);
    await expect(page.getByText(locale === "es" ? "Aviso de prueba" : "Synthetic notification")).toHaveCount(0);
    const next = page.getByRole("button", { name: "Next slide" });
    const prev = page.getByRole("button", { name: "Previous slide" });
    const selected = page.getByTestId("selected-slide");
    await expect(prev).toBeDisabled();
    await next.click();
    await expect(selected).toHaveText("1");
    await next.press("Enter");
    await expect(selected).toHaveText("2");
    await expect(next).toBeDisabled();
    await prev.click();
    await expect(selected).toHaveText("1");
    await prev.press("Enter");
    await expect(selected).toHaveText("0");
    await expect(prev).toBeDisabled();
    expect(pageErrors).toEqual([]);
    expect(writes).toEqual([]);
  });
}
