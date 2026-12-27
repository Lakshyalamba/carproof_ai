import { inspectPdf } from "../server/pdf-parser";
import { test, expect } from "@playwright/test";
import { testPdf } from "../scripts/test-pdf";
const url = "http://127.0.0.1:3216";
test("verified session, review, buyer correction and deletion", async ({
  page,
  context,
  request,
}) => {
  expect((await request.get(url + "/api/cases")).status()).toBe(401);
  await context.addCookies([
    { name: "fixture", value: "buyer", url, httpOnly: true },
  ]);
  await page.goto(url);
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  await button("Create case").first().click();
  for (const [label, value] of Object.entries({
    "Case name": "Synthetic review",
    Make: "Maruti Suzuki",
    Model: "Swift",
    Year: "2019",
    Variant: "Petrol",
  }))
    await page.getByRole("dialog").getByLabel(label).fill(value);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create case" })
    .click();
  await button(/^Documents/).click();
  await page.getByLabel("PDF file").setInputFiles({
    name: "service.pdf",
    mimeType: "application/pdf",
    buffer: await testPdf(
      1,
      "Synthetic service 2025-06-14 MH02AB1234 odometer 58000 km",
    ),
  });
  await button("Upload evidence").click();
  await expect(page.getByText(/Upload received/)).toBeVisible();
  await expect(page.getByText(/58,000 km/).first()).toBeVisible();
  await button(/Review page/).click();
  await expect(
    page.getByRole("img", { name: "service.pdf · page 1" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await button("Correct fields").click();
  await page.getByLabel("Odometer (km)").fill("59000");
  await button("Save corrections").click();
  await expect(page.getByText(/Mileage entered by buyer/)).toBeVisible();
  await button(/^Overview$/).click();
  const intelligence = page.getByRole("region", {
    name: "Vehicle intelligence",
  });
  await intelligence
    .getByText("Readings excluded from progression", { exact: true })
    .click();
  await expect(
    intelligence.getByText(/Buyer-entered mileage · 59,000 km/),
  ).toBeVisible();
  await expect(
    intelligence.getByText(/No supported, dated total odometer/),
  ).toBeVisible();
  await button(/^Buyer Report$/).click();
  await expect(button("Preview printable report")).toBeVisible();
  await page
    .getByRole("textbox", { name: /Private note/ })
    .first()
    .fill("PRIVATE_SENTINEL");
  const printed = (await inspectPdf(await page.pdf({ format: "A4" })))
    .map((p) => p.text)
    .join(" ");
  expect(printed).toContain("Swift");
  expect(printed).not.toContain("PRIVATE_SENTINEL");
  expect(printed).not.toMatch(/59,?000 km/);
  const id = new URL(page.url()).searchParams.get("case");
  expect(id).toBeTruthy();
  expect((await request.get(url + "/api/cases/" + id)).status()).toBe(401);
  await button(/^Documents/).click();
  await button("Delete document").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete document", exact: true })
    .click();
  await expect(page.getByText("service.pdf", { exact: true })).toHaveCount(0);
  await button(/^Overview$/).click();
  await expect(
    intelligence.getByText(/No supported, dated total odometer/),
  ).toBeVisible();
  await expect(
    intelligence.getByText("Readings excluded from progression", {
      exact: true,
    }),
  ).toHaveCount(0);
  await button("Delete case").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete case", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your investigations" }),
  ).toBeVisible();
  expect((await context.request.get(url + "/api/cases/" + id)).status()).toBe(
    404,
  );
});

test("switching cases cancels the previous detail request", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "fixture", value: "buyer", url, httpOnly: true },
  ]);
  const ids: string[] = [];
  const headers = { Origin: url };
  try {
    for (const model of ["First vehicle", "Second vehicle"]) {
      const response = await context.request.post(url + "/api/cases", {
        headers,
        data: {
          name: model,
          make: "Synthetic",
          model,
          year: 2019,
          variant: "Petrol",
        },
      });
      expect(response.ok()).toBeTruthy();
      ids.push((await response.json()).id);
    }
    let release!: () => void;
    let intercepted!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      intercepted = resolve;
    });
    await page.route(url + "/api/cases/" + ids[0], async (route) => {
      const response = await route.fetch();
      intercepted();
      await held;
      await route.fulfill({ response });
    });
    await page.goto(url + "/?case=" + ids[0]);
    try {
      await started;
      const failed = page.waitForEvent(
        "requestfailed",
        (req) => req.url() === url + "/api/cases/" + ids[0],
      );
      await page
        .getByRole("navigation", { name: "Vehicle cases" })
        .getByRole("button", { name: /Second vehicle/ })
        .click();
      await failed;
      await expect(
        page.getByRole("heading", { name: /Synthetic Second vehicle/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: /Synthetic First vehicle/ }),
      ).toHaveCount(0);
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
    }
  } finally {
    for (const id of ids)
      await context.request.delete(url + "/api/cases/" + id, { headers });
  }
});

test("populated case dashboard keeps the case title and action in the visible row", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "fixture", value: "buyer", url, httpOnly: true },
  ]);
  const headers = { Origin: url };
  const response = await context.request.post(url + "/api/cases", {
    headers,
    data: {
      name: "Synthetic inspection",
      make: "Maruti Suzuki",
      model: "Swift",
      year: 2019,
      variant: "Petrol",
    },
  });
  expect(response.ok()).toBeTruthy();
  const { id } = await response.json();
  try {
    await page.goto(url + "/#cases");
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const row = page.getByRole("button", {
        name: /Synthetic inspection.*Open investigation/,
      });
      await expect(
        row.getByRole("heading", { name: "Synthetic inspection" }),
      ).toBeVisible();
      const bounds = await row.boundingBox();
      expect(bounds?.height).toBeLessThan(220);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
  } finally {
    await context.request.delete(url + "/api/cases/" + id, { headers });
  }
});

test("owned comparison, service review and private cost export boundaries", async ({
  page,
  context,
  browser,
  request,
}, info) => {
  await context.addCookies([
    { name: "fixture", value: "buyer", url, httpOnly: true },
  ]);
  const other = await browser.newContext();
  await other.addCookies([
    { name: "fixture", value: "other", url, httpOnly: true },
  ]);
  const headers = { Origin: url };
  const ids: string[] = [];
  const cases = url + "/api/cases";
  try {
    for (const [name, variant] of [
      ["Synthetic petrol review", "Petrol"],
      ["Synthetic diesel comparison", "Diesel"],
    ]) {
      const response = await context.request.post(cases, {
        headers,
        data: {
          name,
          make: "Maruti Suzuki",
          model: "Swift",
          year: 2019,
          variant,
        },
      });
      expect(response.ok()).toBeTruthy();
      ids.push((await response.json()).id);
    }
    const [id, otherId] = ids;
    const endpoint = cases + "/" + id;
    for (const origin of [undefined, "https://untrusted.invalid"])
      expect(
        (
          await context.request.put(endpoint + "/purchase-plan", {
            headers: origin ? { Origin: origin } : undefined,
            data: { currency: "USD", amounts: { asking: "123" } },
          })
        ).status(),
      ).toBe(403);
    const compare = cases + "/compare?ids=" + ids.join(",");
    expect((await request.get(compare)).status()).toBe(401);
    expect((await other.request.get(compare)).status()).toBe(404);
    expect((await other.request.get(endpoint + "/export")).status()).toBe(404);
    expect(
      (
        await other.request.put(endpoint + "/purchase-plan", {
          headers,
          data: { currency: "USD", amounts: {} },
        })
      ).status(),
    ).toBe(404);
    expect(
      (
        await other.request.put(endpoint + "/service-confirmations/unknown", {
          headers,
          data: { confirmed: true },
        })
      ).status(),
    ).toBe(404);
    await page.goto(url + "/?case=" + id);
    const button = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    await button(/^Documents/).click();
    await page.getByLabel("Document type").selectOption("service");
    const pdf = await testPdf(
      1,
      "Synthetic paid invoice\nService date: 2025-01-31\nRegistration: MH02AB1234\nOdometer: 38000 km\nCompleted work: replaced engine oil",
    );
    await page.getByLabel("PDF file").setInputFiles({
      name: "synthetic-service.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await button("Upload evidence").click();
    await expect(page.getByText(/38,000 km/).first()).toBeVisible();
    await button("Overview").click();
    await page
      .getByText("Service history and maintenance", { exact: true })
      .click();
    await expect(page.getByText(/Not assessable/).first()).toBeVisible();
    await expect(page.getByText(/Documented completed service/)).toBeVisible();
    await button("Confirm service as buyer").click();
    await expect(page.getByText(/Buyer-confirmed service/)).toBeVisible();
    await page.reload();
    await page
      .getByText("Service history and maintenance", { exact: true })
      .click();
    await expect(page.getByText(/Buyer-confirmed service/)).toBeVisible();
    await button("Buyer Report").click();
    await page.getByText("Purchase cost planning", { exact: true }).click();
    await page.getByLabel("Asking price").fill("12345.67");
    await page.getByLabel("Immediate maintenance").fill("100.23");
    await expect(
      page.getByText(/Estimated purchase budget:.*12,445.90/),
    ).toBeVisible();
    await button("Save private estimates").click();
    await expect(page.getByText("Private estimates saved.")).toBeVisible();
    await page
      .getByRole("textbox", { name: /Private note/ })
      .first()
      .fill("PRIVATE_SENTINEL");
    await button("Save follow-up").first().click();
    await expect(
      page.getByText("Progress saved", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("textbox", { name: /Private note/ }).first(),
    ).toHaveValue("PRIVATE_SENTINEL");
    await expect(
      page.getByLabel("Include saved cost summary in print"),
    ).toBeVisible();
    const extractReport = async () => {
      const pdf = await page.pdf({ format: "A4" });
      return { pdf, pages: (await inspectPdf(pdf)).map((p) => p.text) };
    };
    const initial = await extractReport();
    expect(initial.pages.join(" ")).toMatch(
      /synthetic-service\.pdf\s*·\s*page 1/,
    );
    expect(initial.pages.join(" ")).not.toMatch(/PRIVATE_SENTINEL|12,445\.90/);
    await page.getByLabel("Include saved cost summary in print").check();
    const opted = await extractReport();
    expect(opted.pages.join(" ")).toMatch(/12,445\.90/);
    expect(opted.pages.join(" ")).not.toMatch(/PRIVATE_SENTINEL/);
    await info.attach("private-report-redacted", {
      body: initial.pdf,
      contentType: "application/pdf",
    });
    const response = await context.request.get(endpoint + "/export");
    expect(response.headers()["content-disposition"]).toContain("attachment");
    const exported = await response.json();
    expect(exported.schemaVersion).toBe(1);
    expect(exported.service[0].status).toBe("documented-completed");
    expect(JSON.stringify(exported)).not.toMatch(
      /12,445\.90|12345|PRIVATE_SENTINEL|MH02AB1234|synthetic-service\.pdf/,
    );
    await page.goto(url + "/#cases");
    await button("Compare cases").click();
    await page.getByLabel("Synthetic petrol review", { exact: true }).check();
    await page
      .getByLabel("Synthetic diesel comparison", { exact: true })
      .check();
    const comparison = page.getByRole("region", { name: "Vehicle comparison" });
    await expect(comparison.getByText(/38,000 km/)).toBeVisible();
    await expect(comparison.getByText(/12,445\.90/)).toBeVisible();
    expect(
      (await context.request.delete(cases + "/" + otherId, { headers })).ok(),
    ).toBeTruthy();
    await button("Refresh comparison").click();
    await expect(comparison.getByText(/not found/i)).toBeVisible();
    await expect(comparison.getByText(/38,000 km/)).toHaveCount(0);
  } finally {
    for (const id of ids)
      await context.request.delete(cases + "/" + id, { headers });
    await other.close();
  }
});
