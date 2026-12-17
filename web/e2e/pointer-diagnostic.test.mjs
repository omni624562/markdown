/**
 * 「說明：診斷游標閃爍…」（app/pointer-diagnostic.ts）：等幾秒讓使用者把滑鼠停到浮動格式列的「助理」上，
 * 記錄幾秒內滑鼠下面的元素、事件、畫面變動、編輯器的更新，整理成文字放到剪貼簿；紀錄裡沒有文件的內容。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand, setText } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\個人筆記";
const project = { path: ROOT, label: "個人筆記", name: null, color: "green", group: null, pinned: false, lastOpened: 0 };
const desktop = {
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] }),
  projects_list: [[project]],
  reopen_folder: { path: ROOT, name: "個人筆記" },
  list_dir: [[]],
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0.42, limit: 10 },
};

test("診斷游標閃爍：記錄滑鼠下面的元素與游標樣式、事件與編輯器的更新，複製到剪貼簿，不含文件內容", { timeout: 60_000 }, async () => {
  const { page, context, errors } = await open({ desktop });
  await page.evaluate(() => {
    window.__copied = null;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => void (window.__copied = text) } });
  });
  await page.locator(".empty-state .start-recent-item", { hasText: "個人筆記" }).click();
  await page.keyboard.press("Control+N");
  await page.locator(".cm-content").waitFor({ state: "visible" });
  await setText(page, "# 週報\n\n王小明負責準備備份資料。");
  await runCommand(page, "診斷游標");
  await page.locator(".toast", { hasText: "不要動" }).waitFor();
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+End");
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.locator(".cm-format-bubble .assistant-selection").hover();
  await page.waitForFunction(() => window.__copied, null, { timeout: 20_000 });
  const log = await page.evaluate(() => window.__copied);
  assert.match(log, /^oMarker /);
  assert.match(log, /\[editor\] dispatch=\d+ update=\d+ requestMeasure=\d+/);
  assert.match(log, /\[bubble\] seen=1 /);
  assert.match(log, /\[under pointer\]\n {2}\S+( < button\.btn\.assistant-selection)? cursor=pointer ×\d+/);
  assert.ok(!log.includes("王小明"), "不記文件內容");
  await page.locator(".toast", { hasText: "已複製診斷紀錄" }).waitFor();
  // 記錄完還原：編輯器照常運作。
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("完");
  assert.ok((await page.locator(".cm-content").textContent()).includes("完"));
  assert.deepEqual(errors, []);
  await context.close();
});
