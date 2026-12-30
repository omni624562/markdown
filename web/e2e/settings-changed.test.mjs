/**
 * 設定裡改過的選項（ui/settings-changed.ts）：控制項左邊有「恢復預設」，按一下把這一項恢復成預設值，通知上可以復原；
 * 沒改過的不標，整個功能的開關（Git、Azure DevOps…）也不標。搜尋「已修改」列出所有改過的選項。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

test("設定：改過的選項有「恢復預設」，按一下恢復成預設值，可以復原", async () => {
  const { page, context, errors } = await open({ desktop: { load_settings: JSON.stringify({ uiScale: "110", tabStyle: "line", githubEnabled: false }) }, newDocDefault: true });
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("設定");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.locator(".settings-body").waitFor();
  const marked = () => dialog.locator("section[data-current] .settings-row:has(> .settings-changed) label").allTextContents();

  // 沒改過的頁沒有任何標記。
  assert.deepEqual(await marked(), []);
  await dialog.locator("[role=tab]", { hasText: "版面" }).click();
  assert.deepEqual(await marked(), ["介面大小", "分頁樣式"]);
  // 標記在控制項左邊，同一行，沒有把控制項擠到下一行。
  const row = dialog.locator(".settings-row", { has: page.locator("#setting-uiScale") });
  const mark = await row.locator(".settings-changed").boundingBox();
  const control = await row.locator("#setting-uiScale").boundingBox();
  assert.ok(mark.x + mark.width <= control.x && Math.abs(mark.y + mark.height / 2 - (control.y + control.height / 2)) < 6, JSON.stringify({ mark, control }));
  assert.equal(await row.locator(".settings-changed").getAttribute("title"), null, "不放滑鼠提示");
  assert.equal((await row.locator(".settings-changed").innerText()).split("\n")[0], "恢復預設", "按鈕寫它會做什麼");
  // 右邊的欄位一樣寬：左邊對齊成一條線（下拉選單、數字都一樣）。
  const lefts = await dialog.locator("section[data-current] .settings-row > select").evaluateAll((list) => [...new Set(list.map((el) => Math.round(el.getBoundingClientRect().left)))]);
  assert.equal(lefts.length, 1, JSON.stringify(lefts));

  // 按一下：這一項回到預設值，標記消失，焦點留在這一項上；其他改過的不動。
  await row.locator(".settings-changed").click();
  assert.equal(await page.locator("#setting-uiScale").inputValue(), "100");
  assert.deepEqual(await marked(), ["分頁樣式"]);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "setting-uiScale");
  // 通知上可以復原。
  const note = page.locator(".toast", { hasText: "「介面大小」已恢復成預設值" });
  await note.getByRole("button", { name: "復原" }).click();
  assert.equal(await page.locator("#setting-uiScale").inputValue(), "110");
  assert.deepEqual(await marked(), ["介面大小", "分頁樣式"]);

  // 自己改一項：馬上標上；改回預設值就不標。
  await dialog.locator("#setting-docLineHeight").selectOption("relaxed");
  assert.deepEqual(await marked(), ["介面大小", "行距", "分頁樣式"]);
  await dialog.locator("#setting-docLineHeight").selectOption("normal");
  assert.deepEqual(await marked(), ["介面大小", "分頁樣式"]);

  // 搜尋「已修改」：列出所有改過的選項。
  await dialog.locator(".settings-search").fill("已修改");
  assert.deepEqual(await dialog.locator(".settings-row:visible label").allTextContents(), ["介面大小", "分頁樣式"]);
  await dialog.locator(".settings-search").fill("");

  // 整個功能的開關不標（關掉 GitHub 不算「改過的選項」）。
  await dialog.locator("[role=tab]", { hasText: "連線與 AI" }).click();
  await dialog.locator(".service-card", { hasText: "GitHub" }).getByRole("button", { name: "設定" }).click();
  assert.equal(await dialog.locator("#setting-githubEnabled").isChecked(), false);
  assert.deepEqual(await marked(), []);
  assert.deepEqual(errors, []);
  await context.close();
});
