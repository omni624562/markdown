/**
 * 設定一次只顯示一個分類（ui/settings-dialog.ts 的 #buildNav）：點左邊的分類，右邊只有那個分類；
 * 捲到底就是那個分類的結尾，不會接到下一個分類（不像 VS Code 接成一頁）。搜尋時列出所有分類裡符合的項目。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const selected = (page) => page.locator("dialog[open] [role=tab][aria-selected=true]").innerText();
const shownTitles = (page) => page.evaluate(() => [...document.querySelectorAll("dialog[open] .settings-body > section:not([hidden]) h3")].map((h) => h.textContent));

test("設定：一次只顯示一個分類，捲到底不會接到下一個；點分類換過去並回到最上面", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog.settings[open]");
  const body = dialog.locator(".settings-body");
  await body.waitFor();
  assert.equal(await selected(page), "編輯與輸入");
  assert.deepEqual(await shownTitles(page), ["編輯與輸入"]);

  // 用滾輪一直往下捲：還是「編輯與輸入」，左邊不會換，也看不到別的分類。
  await body.hover();
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 400);
  assert.equal(await selected(page), "編輯與輸入");
  assert.deepEqual(await shownTitles(page), ["編輯與輸入"]);
  const atEnd = await body.evaluate((b) => b.scrollTop + b.clientHeight >= b.scrollHeight - 2);
  assert.ok(atEnd, "捲到這個分類的結尾");

  // 點分類：只顯示那個分類，從最上面開始。
  await dialog.locator("[role=tab]", { hasText: "版面" }).click();
  assert.equal(await selected(page), "版面");
  assert.deepEqual(await shownTitles(page), ["版面"]);
  assert.equal(await body.evaluate((b) => b.scrollTop), 0);

  // 方向鍵換分類。
  await page.keyboard.press("ArrowDown");
  const next = await selected(page);
  assert.notEqual(next, "版面");
  assert.deepEqual(await shownTitles(page), [next]);

  // 搜尋：列出有結果的分類（可以不只一個）；清掉後回到原本那一個分類。
  await dialog.locator("input[type=search], header input").first().fill("字");
  await page.waitForFunction(() => document.querySelectorAll("dialog[open] .settings-body > section:not([hidden])").length > 1);
  await dialog.locator("input[type=search], header input").first().fill("");
  await page.waitForFunction(() => document.querySelectorAll("dialog[open] .settings-body > section:not([hidden])").length === 1);
  assert.deepEqual(await shownTitles(page), [next]);
  assert.deepEqual(errors, []);
  await context.close();
});
