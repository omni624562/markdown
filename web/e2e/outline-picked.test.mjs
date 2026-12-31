/**
 * 大綱：點最後幾個標題時畫面已經捲到底、那一段到不了最上面，照位置算會標成上一個標題；
 * 點了哪一個就標哪一個，直到自己捲動畫面為止。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

const doc = Array.from({ length: 40 }, (_, i) => `## 第 ${i + 1} 節\n\n內容。\n`).join("\n");
const current = (page) => page.locator("#outline-list a[aria-current=location]").textContent();

test("點最後一個標題：標的是它，不是上一個；自己捲動之後照位置標", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1200, height: 700 } });
  await setText(page, doc);
  if (!(await page.locator("#outline-list").isVisible())) await page.click("#side-tab-outline");
  await page.locator("#outline-list a", { hasText: /^第 40 節$/ }).click();
  await page.waitForFunction(() => document.querySelector("#outline-list a[aria-current=location]")?.textContent === "第 40 節");
  // 滑鼠只是移過大綱、再等一下，也不會跳回上一個。
  await page.locator("#outline-list a", { hasText: /^第 39 節$/ }).hover();
  await page.waitForTimeout(400);
  assert.equal(await current(page), "第 40 節");
  // 點中間的標題照常。
  await page.locator("#outline-list a", { hasText: /^第 10 節$/ }).click();
  await page.waitForFunction(() => document.querySelector("#outline-list a[aria-current=location]")?.textContent === "第 10 節");
  // 再點最後一個，然後自己往上捲：照畫面的位置標，不再是剛點的。
  await page.locator("#outline-list a", { hasText: /^第 40 節$/ }).click();
  await page.waitForFunction(() => document.querySelector("#outline-list a[aria-current=location]")?.textContent === "第 40 節");
  await page.locator(".cm-content").hover();
  await page.mouse.wheel(0, -200);
  await page.waitForFunction(() => document.querySelector("#outline-list a[aria-current=location]")?.textContent !== "第 40 節");
  assert.deepEqual(errors, []);
  await context.close();
});
