import { expect, test } from "@playwright/test";
import { zipDirectory } from "./zip";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";

const SHOTS = process.env.SCREENSHOT_DIR;

test("the executive deck: a pipeline step, a page with a live preview, and three downloads", async ({ page, browser }) => {
  const zip = path.join(os.tmpdir(), `deck-shop-${Date.now()}.zip`);
  zipDirectory(path.resolve("fixtures/sample-shop"), zip);
  await page.goto("/");
  await page.getByRole("tab", { name: "ZIP archive" }).click();
  await page.locator('input[aria-label="Select ZIP archive"]').setInputFiles(zip);
  await page.getByRole("button", { name: "Analyze", exact: true }).click();
  await page.waitForURL(/\/p\/prj_/);
  await expect(page.getByRole("heading", { name: "Engineering review" })).toBeVisible({ timeout: 90_000 });
  const base = page.url().replace(/\/$/, "");

  // The analysis includes the deck stage, and it finished.
  const id = base.split("/p/")[1];
  const res = await page.request.get(`/api/projects/${id}`);
  const stages = (await res.json()).project.job.stages as { key: string; status: string; detail?: string }[];
  const deck = stages.find((s) => s.key === "deck")!;
  expect(deck.status).toBe("done");
  expect(deck.detail).toMatch(/14 slides/);

  // The Executive Deck page previews the real deck and offers three downloads.
  await page.getByRole("link", { name: "Executive Deck" }).click();
  await expect(page.getByRole("heading", { name: "Executive summary deck" })).toBeVisible();
  const frame = page.frameLocator('iframe[title="Executive summary deck preview"]');
  await expect(frame.locator(".slide.on svg text").first()).toBeVisible({ timeout: 20_000 });
  await expect(frame.locator("#count")).toHaveText("1 / 14");
  await frame.locator(".slide.on svg").click(); // focus the preview so it receives the keys
  await page.keyboard.press("ArrowRight");
  await expect(frame.locator("#count")).toHaveText("2 / 14");
  await expect(frame.locator(".slide.on")).toContainText(/for the business/i);
  await page.keyboard.press("o");
  await expect(frame.locator(".slide").first()).toBeVisible();
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, "deck-page.png") }); }

  const download = async (format: string, testId: string, stem = "executive-summary") => {
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
    const file = path.join(os.tmpdir(), `deck-${Date.now()}-${d.suggestedFilename()}`);
    await d.saveAs(file);
    expect(d.suggestedFilename()).toMatch(new RegExp(`-${stem}\\.${format}$`));
    return fs.readFileSync(file);
  };
  const pptx = await download("pptx", "dl-deck-pptx");
  const parts = Object.keys(unzipSync(new Uint8Array(pptx)));
  expect(parts.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(14);
  const pdf = await download("pdf", "dl-deck-pdf");
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  const html = await download("html", "dl-deck-html");
  expect(html.toString()).toContain("Executive summary");

  await page.getByRole("button", { name: /Decision brief/ }).click();
  await expect(frame.locator("#count")).toHaveText("1 / 5");
  await expect(page.getByTestId("deck-outline").getByRole("button")).toHaveCount(5);
  await page.getByTestId("deck-outline").getByRole("button").nth(3).click();
  await expect(frame.locator(".slide.on")).toContainText("Evidence to bring back");
  await expect(page.getByTestId("deck-hero-pptx")).toHaveAttribute("href", /brief=1/);
  const decision = await download("html", "dl-deck-html", "decision-brief");
  expect(decision.toString().match(/<section class="slide"/g)).toHaveLength(5);
  await page.getByRole("button", { name: "Full deck" }).click();
  await expect(frame.locator("#count")).toHaveText("1 / 14");

  // With JavaScript off (or blocked) the deck must still be readable: every slide is shown, one under the other.
  const bare = await browser.newContext({ javaScriptEnabled: false });
  const plain = await bare.newPage();
  await plain.setViewportSize({ width: 1280, height: 800 });
  await plain.goto(new URL(`/api/projects/${id}/deck?format=html&download=0`, page.url()).toString());
  await expect(plain.locator(".slide svg")).toHaveCount(14);
  await expect(plain.locator(".slide").first()).toBeVisible();
  await expect(plain.locator(".slide").nth(13)).toBeVisible();
  await bare.close();

  // The Reports page offers the same three, and the report itself has not changed.
  await page.getByRole("link", { name: "Reports", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Executive Summary Deck" })).toBeVisible();
  await expect(page.getByTestId("dl-deck-pptx")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Repository Intelligence Report" })).toBeVisible();
  const md = await (await page.request.get(`/api/projects/${id}/export?format=md&scope=full`)).text();
  expect(md).toContain("## 1. Executive Summary");
  expect(md.toLowerCase()).not.toContain("executive deck");
});
