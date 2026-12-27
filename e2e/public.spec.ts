import { test, expect, type Page } from "@playwright/test";
import { inspectPdf } from "../server/pdf-parser";

async function rendered(page: Page, name: string, scan: boolean) {
  const image = page.getByRole("img", { name });
  await expect(image).toBeVisible();
  const pixels = await image.evaluate((element: HTMLCanvasElement) => {
    const { width, height } = element;
    const rgba = element
      .getContext("2d")!
      .getImageData(0, 0, width, height).data;
    let ink = 0,
      header = 0,
      reading = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] < 200 || rgba[i] > 130) continue;
      ink++;
      const x = ((i / 4) % width) / width,
        y = Math.floor(i / 4 / width) / height;
      if (y < 0.09 && rgba[i + 1] > rgba[i] + 20) header++;
      if (y > 0.38 && y < 0.42 && x > 0.27 && x < 0.5) reading++;
    }
    return {
      ink,
      header: header / (height * width),
      reading,
      width: element.getBoundingClientRect().width,
    };
  });
  expect(pixels.width).toBeGreaterThan(250);
  expect(pixels.ink).toBeGreaterThan(500);
  if (scan) {
    expect(pixels.header).toBeGreaterThan(0.05);
    expect(pixels.reading).toBeGreaterThan(100);
  } else expect(pixels.header).toBeLessThan(0.01);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/demo?case=mileage");
  await expect(
    page.getByRole("heading", { name: /mileage records disagree/i }),
  ).toBeVisible();
});
test("timeline and original evidence", async ({ page, request }) => {
  await page.reload();
  await expect(page.getByText("Evidence timeline")).toBeVisible();
  await expect(page.getByText("38,000 km").first()).toBeVisible();
  await page
    .getByRole("button", {
      name: /View source page: scanned-invoice.pdf, page 2/,
    })
    .click();
  await rendered(page, "scanned-invoice.pdf · page 2", true);
  const select = page.getByLabel("Evidence page");
  await select.selectOption("mileage-listing:1");
  await rendered(page, "listing.pdf · page 1", false);
  const response = await request.get("/api/documents/mileage-listing/file");
  expect((await inspectPdf(await response.body()))[0].text).toMatch(/42,?000/);
  await page.keyboard.press("Escape");
  await expect(select).toBeHidden();
});
test("unavailable evidence retains a retry path", async ({ page }, info) => {
  const url = "**/api/documents/mileage-service/file";
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await held;
    await route.fulfill({ status: 503 });
  });
  await page.getByRole("button", { name: /View source page: scanned/ }).click();
  try {
    await expect(
      page.getByRole("dialog").locator('[aria-busy="true"]'),
    ).toHaveCount(1);
    if (info.project.name === "desktop")
      await expect(page.getByText(/Loading source page/)).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole("alert")).toContainText("Unable to display");
  await page.unroute(url);
  await page.getByRole("button", { name: "Retry preview" }).click();
  await rendered(page, "scanned-invoice.pdf · page 2", true);
});
test("read-only answers respect component scope", async ({ page, request }) => {
  expect((await request.delete("/api/cases/mileage")).status()).toBe(403);
  await page.getByRole("button", { name: "Maintenance Q&A" }).click();
  await expect(page.getByText(/Sample answers use synthetic/)).toBeVisible();
  const ask = async (question: string) => {
    await page.getByLabel("Question", { exact: true }).fill(question);
    await page.getByRole("button", { name: "Ask CarProof" }).click();
  };
  await ask("What maintenance might be due?");
  await expect(page.getByText(/10,000 km/).first()).toBeVisible();
  await ask("When is timing belt maintenance due?");
  await expect(
    page.getByText(/do not cover the requested component/),
  ).toBeVisible();
  await expect(page.getByText(/10,000 km/)).toHaveCount(0);
});
test("buyer report and Chromium print", async ({ page }, info) => {
  const sellerQuestion =
    "The older invoice shows 58,000 km, but the listing says 42,000 km. Can you explain the difference and provide a dated odometer photo or an updated service record?";
  const invoiceSource = "Source: scanned-invoice.pdf · page 2";
  const listingSource = "Source: listing.pdf · page 1";
  const printableText = (pages: Awaited<ReturnType<typeof inspectPdf>>) =>
    pages
      .map((p) => p.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

  await page.getByRole("button", { name: "Buyer Report", exact: true }).click();
  const item = page
    .locator("article.report-item")
    .filter({
      has: page.getByRole("heading", { name: sellerQuestion, exact: true }),
    });
  await expect(item).toHaveCount(1);
  await expect(
    item.getByRole("heading", { name: sellerQuestion, exact: true }),
  ).toBeVisible();
  await expect(
    item.getByRole("button", { name: /Open scanned-invoice.pdf/ }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Preview printable report" }).click();
  await page.evaluate(() => {
    window.print = () => {
      document.title = "Print invoked";
    };
  });
  await page.getByRole("button", { name: "Print / save PDF" }).click();
  await expect(page).toHaveTitle("Print invoked");
  const pdf = await page.pdf({
    format: "A4",
    path: info.outputPath("buyer.pdf"),
  });
  const pages = await inspectPdf(pdf);
  const text = printableText(pages);
  for (const expected of [
    "Swift",
    sellerQuestion,
    invoiceSource,
    listingSource,
    "Document coverage",
  ])
    expect(text).toContain(expected);
  expect(text).not.toMatch(/99,999 km|timing belt|10,000 km/i);

  if (info.project.name === "desktop") {
    // Repeat the complete seller follow-up in this synthetic tab to stress pagination.
    const copies = 12;
    await item.evaluate((article, count) => {
      for (let i = 0; i < count; i++) article.after(article.cloneNode(true));
    }, copies);
    const expectedCopies = copies + 1;
    await expect(item).toHaveCount(expectedCopies);
    const long = await inspectPdf(
      await page.pdf({
        format: "A4",
        path: info.outputPath("buyer-stress.pdf"),
      }),
    );
    expect(long.length).toBeGreaterThan(pages.length);
    expect(long.every((p) => p.text.trim().length > 0)).toBeTruthy();
    // Chromium can wrap the sentence at different words across platforms.
    const printed = printableText(long);
    for (const expected of [sellerQuestion, invoiceSource, listingSource])
      expect(printed.split(expected)).toHaveLength(expectedCopies + 1);
    expect(printed).not.toMatch(/99,999 km|timing belt|10,000 km/i);
  }
});

test("case navigation, document review and PDF controls fit responsive layouts", async ({
  page,
}, info) => {
  const widths = info.project.name === "phone" ? [390] : [1440, 1280, 768];
  const viewportFits = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 768 ? 1024 : 900 });
    await page.getByRole("button", { name: /^Documents/ }).click();
    await expect(
      page.getByRole("heading", { name: "Sample source files" }),
    ).toBeVisible();
    await viewportFits();
    await page
      .getByRole("button", { name: "Open PDF", exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("img", { name: "scanned-invoice.pdf · page 1" }),
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "Rendered page 1" }),
    ).toBeVisible();
    await page.getByLabel("Page zoom").selectOption("2");
    await viewportFits();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Open PDF", exact: true }).first(),
    ).toBeFocused();
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "The mileage records disagree." }),
    ).toBeVisible();
    await viewportFits();
  }
});

test("vehicle intelligence exposes sourced progression, evidence gaps and the existing checklist", async ({
  page,
}) => {
  const intelligence = page.getByRole("region", {
    name: "Vehicle intelligence",
  });
  await expect(
    intelligence.getByRole("img", { name: /Recorded mileage points/ }),
  ).toBeVisible();
  await expect(intelligence.getByText(/16,000 km lower/)).toBeVisible();
  await intelligence
    .getByRole("button", { name: "Open evidence · p. 2" })
    .first()
    .click();
  await expect(
    page.getByRole("img", { name: "scanned-invoice.pdf · page 2" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await intelligence
    .getByText("Evidence completeness", { exact: true })
    .click();
  await expect(
    intelligence.getByText("Outside assessment", { exact: true }).first(),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  await intelligence
    .getByRole("button", { name: "Open investigation checklist" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Questions for the seller" }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Private note/ })).toHaveCount(
    0,
  );
});

test("public export is fixture-only and comparison and planning are unavailable", async ({
  page,
  request,
}) => {
  expect(
    (await request.get("/api/cases/compare?ids=mileage,private-id")).status(),
  ).toBe(404);
  expect((await request.get("/api/cases/private-id/export")).status()).toBe(
    404,
  );
  expect(
    (
      await request.put("/api/cases/mileage/purchase-plan", {
        data: { currency: "USD", amounts: {} },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.put("/api/cases/mileage/service-confirmations/unknown", {
        data: { confirmed: true },
      })
    ).status(),
  ).toBe(403);
  await page.getByRole("button", { name: "Buyer Report", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Export investigation JSON" }),
  ).toBeVisible();
  await expect(
    page.getByText("Purchase cost planning", { exact: true }),
  ).toHaveCount(0);
  const response = await request.get("/api/cases/mileage/export");
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  expect(data.schemaVersion).toBe(1);
  expect(
    data.mileage.flatMap((group: { observations: { km: number }[] }) =>
      group.observations.map((observation) => observation.km),
    ),
  ).toEqual(expect.arrayContaining([58000, 42000]));
  expect(JSON.stringify(data)).not.toMatch(/purchasePlan|upload\/|"excerpt"/);
});

test("leaving maintenance cancels a pending source preview", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Maintenance Q&A" }).click();
  await page.getByRole("button", { name: "Ask CarProof" }).click();
  const source = page
    .getByRole("button", { name: /View supporting source/ })
    .first();
  await expect(source).toBeVisible();
  let release!: () => void;
  let watched!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    watched = resolve;
  });
  const matcher = "**/api/cases/mileage/answers/*/references/*";
  await page.route(matcher, async (route) => {
    watched();
    await held;
    await route.abort().catch(() => {});
  });
  try {
    await source.click();
    await started;
    const cancelled = page.waitForEvent("requestfailed", (req) =>
      req.url().includes("/references/"),
    );
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await cancelled;
    await expect(
      page.getByRole("dialog", { name: "Maintenance source" }),
    ).toHaveCount(0);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});
