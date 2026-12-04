/**
 * 一次跳過好幾版更新（例如穩定版）：更新視窗與「已更新到…」列出中間每一版的改動，不只最新那一版。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const current = { version: "1.0.0", build: 1, commit: null, updatable: true };
const LATEST = {
  build: 900,
  version: "1.2.0",
  commit: "",
  date: "2026-12-10",
  notes: "",
  changes: "### 新功能\n\n- 工作項目可以釘選。",
  history: [
    { version: "1.2.0", notes: "### 新功能\n\n- 工作項目可以釘選。" },
    { version: "1.1.0", notes: "### 修正\n\n- 存檔時不會跳回開頭。" },
    { version: "1.0.0", notes: "### 新功能\n\n- 這一版已經有了，不列。" },
  ],
  url: "",
  sha256: "",
  signature: "",
  size: 31457280,
};

test("有新版本：跳過兩版時，更新視窗列出兩版的改動（目前這一版的不列）", async () => {
  const { page, context, errors } = await open({
    desktop: { app_version: { ...current, date: "2026-11-18" }, update_check: { current, latest: LATEST } },
  });
  await page.keyboard.press("Control+,");
  const dialog = page.locator("dialog[open].settings");
  await dialog.waitFor();
  await dialog.locator("[role=tab]", { hasText: "關於" }).click();
  await dialog.locator("#setting-check-update").click();
  const release = page.locator("dialog.release[open]");
  await release.waitFor();
  assert.match(await release.locator(".release-sub").textContent(), /包含 1\.0\.0 之後 2 個版本的改動/);
  const text = await release.locator(".release-notes").textContent();
  assert.match(text, /工作項目可以釘選。/);
  assert.match(text, /存檔時不會跳回開頭。/);
  assert.doesNotMatch(text, /這一版已經有了/);
  assert.deepEqual(errors, []);
  await context.close();
});
