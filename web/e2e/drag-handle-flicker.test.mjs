/**
 * 滑鼠停在浮動格式列的按鈕上：拖曳把手（app/live-drag.ts）已經藏起來，滑鼠每移動一下都不再重設它的 `hidden`。
 * Windows（WebView2）上每次重設都會讓手指游標閃一下（「說明：診斷游標閃爍…」記錄到的：每次滑鼠移動 1 次變動）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

test("滑鼠在浮動格式列的按鈕上移動：拖曳把手不會一直被重設（Windows 上游標會閃）", async () => {
  const { page, context, errors } = await open();
  await page.locator(".cm-content").waitFor({ state: "visible" });
  await setText(page, "# 週報\n\n王小明負責準備備份資料。\n\n李大同負責驗收。");
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  const button = page.locator(".cm-format-bubble button").first();
  await button.waitFor();
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => {
    window.__dragMutations = 0;
    const observer = new MutationObserver((records) => (window.__dragMutations += records.length));
    for (const el of document.querySelectorAll(".live-drag-handle, .preview-drag-handle")) observer.observe(el, { attributes: true });
  });
  for (let i = 1; i <= 6; i++) await page.mouse.move(box.x + box.width / 2 + (i % 2), box.y + box.height / 2);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__dragMutations), 0);
  assert.equal(await page.locator(".live-drag-handle").isHidden(), true);
  assert.deepEqual(errors, []);
  await context.close();
});
