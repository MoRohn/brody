import { test, expect } from "@playwright/test";
import { strToU8, zipSync } from "fflate";

test("offline review shows both contract locations and separates archive migration", async ({ page }) => {
  const files = {
    "display.ts": "export type Cents = number;\nexport function display(n: Cents) {\n  return '$' + (n / 100).toFixed(2);\n}",
    "invoice.ts":
      "import {display,type Cents} from './display';\nconst charge: Cents = 12500;\nexport const amount = display(charge / 100);",
    "archive.ts":
      "export const confidentialityYears = 10;\nconst dataKey = await crypto.subtle.wrapKey('raw', key, recipient, 'RSA-OAEP');",
  };
  const buffer = Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([p, s]) => [p, strToU8(s)]))));
  await page.goto("/");
  await page.getByRole("tab", { name: "ZIP archive" }).click();
  await page
    .locator('input[aria-label="Select ZIP archive"]')
    .setInputFiles({ name: "invoice.zip", mimeType: "application/zip", buffer });
  await page.getByRole("button", { name: "Analyze", exact: true }).click();
  await page.waitForURL(/\/p\/prj_/);
  await expect(page.getByRole("heading", { name: "Engineering review" })).toBeVisible({ timeout: 60000 });
  const base = new URL(page.url()).pathname.replace(/\/review$/, "").replace(/\/$/, "");
  await page.goto(`${base}/review`);
  await page.getByLabel("Filter findings by text").fill("Double conversion");
  const article = page.locator("article");
  await expect(article).toContainText("displays $1.25");
  await article.getByText("Evidence, alternatives and verification").click();
  await expect(article.locator("details")).toContainText("Static check passed");
  await expect(article.locator("details")).toContainText("display.ts");
  await expect(article.locator("details")).toContainText("invoice.ts");
  await page.goto(`${base}/security`);
  await page.getByText("Prioritize public-key protection of data keys").click();
  await expect(page.getByText(/A KEM alone cannot wrap/)).toBeVisible();
  await expect(page.getByText(/Declared confidentiality period of 10 years/)).toBeVisible();
});
