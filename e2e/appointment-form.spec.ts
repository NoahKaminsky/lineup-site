import { test, expect } from "@playwright/test";

/** The front desk's New appointment form fits the screen. Opens it only; books nothing. */
test("New appointment: every box fits on the screen", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("lineup.test+owner@example.com");
  await page.locator('input[type="password"]').fill(process.env.TEST_SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  await page.goto("/studio/calendar");
  await page.getByRole("button", { name: /New appointment/ }).first().click();
  const width = page.viewportSize()!.width;
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Minutes")).toBeVisible({ timeout: 30_000 });
  // Once its slide-in finishes.
  await expect.poll(async () => { const b = (await dialog.boundingBox())!; return b.x + b.width <= width + 0.5; }).toBe(true);
  const box = (await dialog.boundingBox())!;
  for (const id of ["na-date", "na-start"]) expect((await page.locator(`#${id}`).boundingBox())!.width, `${id}: room for the whole value`).toBeGreaterThan(135);
  for (const el of await dialog.locator("input, select, textarea").all()) {
    if (!(await el.isVisible())) continue;
    const b = (await el.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(box.x);
    expect(b.x + b.width, (await el.getAttribute("id")) || "field").toBeLessThanOrEqual(box.x + box.width);
  }
  await page.screenshot({ path: `test-results/appointment-form-${test.info().project.name}.png` });
});
