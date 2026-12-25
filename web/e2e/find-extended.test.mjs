/**
 * 尋找列的延伸模式與「在所有分頁全部取代…」（ui/find-panel.ts、app/replace-in-tabs.ts）：
 * 延伸模式時 `\n`、`\t` 是換行與 Tab，沒開時照字面找；在所有分頁全部取代先問一次（列出每個分頁幾處），
 * 取代之後每個分頁都改好、標成有未存檔的變更，可以各自復原。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, setText } from "./helpers.mjs";

const text = (page) => page.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((l) => l.textContent).join("\n"));
const panel = (page) => page.locator(".find-panel");

test("延伸模式：\\n 是換行、\\t 是 Tab；沒開時照字面找", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await setText(page, "第一行\n第二行\n寫成 \\n 的字");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Control+F");
  const [search, replace] = [panel(page).locator("input[name=search]"), panel(page).locator("input[name=replace]")];
  await search.fill("\\n");
  await page.waitForFunction(() => document.querySelector(".find-panel .find-count")?.textContent === "1 個結果");
  await search.fill("第一行\\n");
  await page.waitForFunction(() => document.querySelector(".find-panel .find-count")?.textContent === "沒有結果");
  // Alt+E 打開延伸模式。
  await page.keyboard.press("Alt+E");
  assert.equal(await panel(page).locator("button[name=extended]").getAttribute("aria-pressed"), "true");
  await page.waitForFunction(() => document.querySelector(".find-panel .find-count")?.textContent === "1 個結果");
  await replace.fill("甲\\t乙 ");
  await panel(page).locator("button[name=replaceAll]").click();
  assert.equal(await text(page), "甲\t乙 第二行\n寫成 \\n 的字");
  // 結果數是取代之後才更新的：等它變過來（直接讀偶爾還是舊的「1 個結果」）。全部取代完寫的是取代了幾處。
  await page.waitForFunction(() => /已取代 1 處/.test(document.querySelector(".find-panel .find-count")?.textContent ?? ""));
  assert.deepEqual(errors, []);
  await context.close();
});

test("在所有分頁全部取代：先問（列出每個分頁幾處），改好每個分頁，可以各自復原", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await setText(page, "王小明寫的週報，王小明");
  await page.keyboard.press("Control+N");
  await setText(page, "李大同的筆記");
  await page.keyboard.press("Control+N");
  await setText(page, "請王小明確認");
  await page.keyboard.press("Control+F");
  await panel(page).locator("input[name=search]").fill("王小明");
  await panel(page).locator("input[name=replace]").fill("王大明");
  await panel(page).locator("button[name=replaceInTabs]").click();
  const dialog = page.locator("dialog.choice[open]");
  await dialog.waitFor();
  assert.match(await dialog.locator("p").textContent(), /在 2 個分頁共取代 3 處/);
  assert.match(await dialog.locator(".choice-code").textContent(), /（2 處）[\s\S]*（1 處）/);
  await dialog.getByRole("button", { name: "全部取代" }).click();
  await page.locator(".toast", { hasText: "已在 2 個分頁取代 3 處" }).waitFor();
  assert.equal(await text(page), "請王大明確認");
  // 第一個分頁（不在畫面上）也改好了，標成有未存檔的變更，可以復原。
  const tabs = page.locator("#tab-bar .tab");
  assert.equal(await tabs.count(), 3);
  await tabs.nth(0).click();
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("週報"));
  assert.equal(await text(page), "王大明寫的週報，王大明");
  await page.click(".cm-content");
  await page.keyboard.press("Control+Z");
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("王小明寫的週報"));
  await tabs.nth(1).click();
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("李大同"));
  assert.equal(await text(page), "李大同的筆記");
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有任何分頁找到：說明，不跳出對話框", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await setText(page, "內容");
  await page.keyboard.press("Control+F");
  await panel(page).locator("input[name=search]").fill("找不到的字");
  await panel(page).locator("button[name=replaceInTabs]").click();
  await page.locator(".toast", { hasText: "所有分頁都沒有找到「找不到的字」" }).waitFor();
  assert.equal(await page.locator("dialog.choice[open]").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
