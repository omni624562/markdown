/**
 * 左側圖示列的捷徑自己取名稱：右鍵「改名…」開對話框（名稱、圖示上的字），只改捷徑上顯示的，檔案本身不改名；
 * 「恢復成檔名」改過才有；「☰」→「管理左側捷徑…」一次改名、排序、移除。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

const TEST = "C:\\Users\\me\\筆記\\Test.txt";
const WEEKLY = "C:\\Users\\me\\筆記\\週報.md";
const PAGE = { wiki: "w1", wikiName: "產品", path: "/產品/安裝說明" };
const ITEM = { workItem: 7, kind: "Bug", title: "登入頁面跑版" };

const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts") ?? "[]"));
const tiles = (page) => page.locator(".activity-wiki .activity-wiki-page");
const badges = (page) => tiles(page).evaluateAll((list) => list.map((b) => b.querySelector(".wiki-badge").textContent));

async function openWith(list) {
  const opened = await open({ desktop: { scan_docs: [[]] } });
  await opened.page.evaluate((l) => localStorage.setItem("md-editor:wiki-shortcuts", JSON.stringify(l)), list);
  await opened.page.reload();
  await tiles(opened.page).first().waitFor();
  return opened;
}

async function shortcutMenu(page, index) {
  await tiles(page).nth(index).click({ button: "right" });
  const menu = page.locator("#wiki-shortcut-anchor-popover");
  await menu.waitFor();
  return menu;
}

test("右鍵「改名…」：名稱與圖示上的字跟著改，滑鼠提示是名稱、檔名、完整路徑；「恢復成檔名」改過才有", async () => {
  const { page, context, errors } = await openWith([{ file: TEST }, { file: WEEKLY }]);
  assert.deepEqual(await badges(page), ["Te", "週"]);
  let menu = await shortcutMenu(page, 0);
  assert.deepEqual(await menu.locator("button").allTextContents(), ["開啟", "在檔案總管中顯示", "改名…", "管理左側捷徑…", "從左側圖示列移除"]);
  await menu.locator("button", { hasText: "改名…" }).click();
  const dialog = page.locator("dialog.shortcut-rename");
  await dialog.waitFor();
  assert.equal(await dialog.locator(".shortcut-rename-where").textContent(), TEST);
  // 開在捷徑的右邊，箭頭對著捷徑；不超出視窗。
  const spot = await page.evaluate(() => {
    const d = document.querySelector("dialog.shortcut-rename").getBoundingClientRect();
    const t = document.querySelectorAll(".activity-wiki .activity-wiki-page")[0].getBoundingClientRect();
    const arrow = parseFloat(getComputedStyle(document.querySelector("dialog.shortcut-rename")).getPropertyValue("--arrow"));
    return { gap: d.left - t.right, arrowAt: d.top + arrow - (t.top + t.height / 2), inside: d.top >= 0 && d.bottom <= innerHeight && d.right <= innerWidth };
  });
  assert.ok(spot.gap > 0 && spot.gap < 20, JSON.stringify(spot));
  assert.ok(Math.abs(spot.arrowAt) <= 1, JSON.stringify(spot));
  assert.equal(spot.inside, true);
  assert.equal(await dialog.evaluate((d) => d.classList.contains("shortcut-rename-near")), true);
  assert.equal(await dialog.locator(".shortcut-rename-restore").isHidden(), true, "還沒改過：沒有「恢復成檔名」");
  assert.equal(await page.locator("#shortcut-rename-name").getAttribute("placeholder"), "Test.txt");
  // 打字時圖示跟著名稱（灰字也是）。
  await page.fill("#shortcut-rename-name", "待辦清單");
  assert.equal(await dialog.locator(".shortcut-rename-sample").textContent(), "待");
  assert.equal(await page.locator("#shortcut-rename-mark").getAttribute("placeholder"), "待");
  await dialog.locator("button", { hasText: /^改名$/ }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await saved(page), [{ file: TEST, label: "待辦清單" }, { file: WEEKLY }]);
  assert.deepEqual(await badges(page), ["待", "週"]);
  assert.equal(await tiles(page).nth(0).getAttribute("title"), ["待辦清單", "Test.txt", TEST].join("\n"));
  assert.equal(await tiles(page).nth(0).getAttribute("aria-label"), "待辦清單");
  assert.equal(await tiles(page).nth(0).locator(".file-ext").textContent(), "txt", "副檔名的小標籤留著");

  // 圖示上的字自己改：最多 2 個字。
  menu = await shortcutMenu(page, 0);
  await menu.locator("button", { hasText: "改名…" }).click();
  assert.equal(await page.inputValue("#shortcut-rename-name"), "待辦清單");
  await page.fill("#shortcut-rename-mark", "清單X");
  assert.equal(await dialog.locator(".shortcut-rename-sample").textContent(), "清單");
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await saved(page))[0], { file: TEST, label: "待辦清單", mark: "清單" });
  assert.deepEqual(await badges(page), ["清單", "週"]);

  // 改過才有「恢復成檔名」：名稱與圖示上的字都恢復。
  menu = await shortcutMenu(page, 0);
  await menu.locator("button", { hasText: "恢復成檔名" }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts"))[0].label === undefined);
  assert.deepEqual(await saved(page), [{ file: TEST }, { file: WEEKLY }]);
  assert.deepEqual(await badges(page), ["Te", "週"]);
  assert.equal(await tiles(page).nth(0).getAttribute("title"), TEST);
  // 點卡片外面：取消，不改。
  menu = await shortcutMenu(page, 0);
  await menu.locator("button", { hasText: "改名…" }).click();
  await page.fill("#shortcut-rename-name", "不要存");
  await page.mouse.click(700, 500);
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await saved(page), [{ file: TEST }, { file: WEEKLY }]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("視窗很矮、捷徑在下緣：改名的卡片往上移，留在視窗內，箭頭還是對著捷徑", async () => {
  const { page, context, errors } = await openWith([{ file: TEST }, { file: WEEKLY }]);
  await page.setViewportSize({ width: 900, height: 360 });
  const last = tiles(page).nth(1);
  const menu = await shortcutMenu(page, 1);
  await menu.locator("button", { hasText: "改名…" }).click();
  const dialog = page.locator("dialog.shortcut-rename");
  await dialog.waitFor();
  const r = await page.evaluate(() => {
    const d = document.querySelector("dialog.shortcut-rename");
    const box = d.getBoundingClientRect();
    const t = document.querySelectorAll(".activity-wiki .activity-wiki-page")[1].getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, h: innerHeight, arrowAt: box.top + parseFloat(getComputedStyle(d).getPropertyValue("--arrow")) - (t.top + t.height / 2) };
  });
  assert.ok(r.top >= 0 && r.bottom <= r.h, JSON.stringify(r));
  assert.ok(Math.abs(r.arrowAt) <= 1, JSON.stringify(r));
  assert.ok(await last.isVisible());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("「☰」→「管理左側捷徑…」：每一列直接改名、Alt+↓ 排序、× 移除；Wiki 頁面、工作項目也能改名", async () => {
  const { page, context, errors } = await openWith([{ file: TEST, label: "待辦清單" }, PAGE, ITEM]);
  await page.click("#main-menu");
  await page.locator("[role=menuitem]", { hasText: "管理左側捷徑…" }).click();
  const dialog = page.locator("dialog.shortcut-manager");
  await dialog.waitFor();
  const rows = dialog.locator(".shortcut-manager-row");
  assert.equal(await rows.count(), 3);
  assert.deepEqual(await rows.locator("input").evaluateAll((l) => l.map((i) => [i.value, i.placeholder])), [
    ["待辦清單", "Test.txt"],
    ["", "安裝說明"],
    ["", "Bug 7：登入頁面跑版"],
  ]);
  assert.deepEqual(await rows.locator(".shortcut-manager-origin").allTextContents(), ["Test.txt", "Wiki：產品", "Bug 7"]);
  // Wiki 頁面改名：按 Enter 就存，圖示列跟著換。
  await rows.nth(1).locator("input").fill("產品首頁");
  await rows.nth(1).locator("input").press("Enter");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts"))[1].label === "產品首頁");
  assert.deepEqual(await badges(page), ["待", "產", "登"]);
  assert.equal(await tiles(page).nth(1).getAttribute("title"), ["產品首頁", "安裝說明", "產品 › 產品"].join("\n"));
  // Alt+↓：往下移一格，游標跟著那一列。
  await rows.nth(0).locator("input").press("Alt+ArrowDown");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts"))[1].file !== undefined);
  assert.deepEqual((await saved(page)).map((s) => s.label ?? s.title), ["產品首頁", "待辦清單", "登入頁面跑版"]);
  assert.equal(await page.evaluate(() => document.activeElement.value), "待辦清單");
  // 名稱留空：用原本的名稱。
  await rows.nth(1).locator("input").fill("");
  await rows.nth(1).locator("input").press("Enter");
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts"))[1].label);
  // ×：從圖示列移除。
  await rows.nth(2).locator(".shortcut-manager-remove").click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts")).length === 2);
  assert.equal(await rows.count(), 2);
  assert.deepEqual(await saved(page), [{ ...PAGE, label: "產品首頁" }, { file: TEST }]);
  await dialog.locator("button", { hasText: "關閉" }).click();
  assert.deepEqual(errors, []);
  await context.close();
});

test("名稱只有兩個字（「常用」）：圖示上兩個字都放，字小一點", async () => {
  const { page, context, errors } = await openWith([{ file: TEST }]);
  const menu = await shortcutMenu(page, 0);
  await menu.locator("button", { hasText: "改名…" }).click();
  await page.fill("#shortcut-rename-name", "常用");
  assert.equal(await page.locator(".shortcut-rename-sample").textContent(), "常用");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("md-editor:wiki-shortcuts"))[0].label === "常用");
  assert.deepEqual(await saved(page), [{ file: TEST, label: "常用" }]);
  assert.deepEqual(await badges(page), ["常用"]);
  const fit = await tiles(page).nth(0).locator(".wiki-badge").evaluate((b) => [b.classList.contains("mark-wide"), b.scrollWidth <= b.clientWidth]);
  assert.deepEqual(fit, [true, true]);
  assert.deepEqual(errors, []);
  await context.close();
});
