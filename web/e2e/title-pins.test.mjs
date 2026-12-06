/**
 * 標題列左邊釘選的指令（app/title-pins.ts）：排在 ☰ 右邊、搜尋框左邊，左側圖示列不再有這一區。
 * 放不下的收進最右邊的「⋯」（選單留在視窗內，選得到最後一個）；窄視窗時整排藏起來，搜尋框優先；
 * 沒有釘選時標題列和原本一樣。按鈕不會拖曳視窗，按鈕右邊的空白可以。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open } from "./helpers.mjs";

/** 不看資料夾、Git 狀態，隨時都能用的指令。 */
const MANY = [
  "new", "open", "quick-open", "save", "save-as", "export-html", "export-pdf", "rename-doc",
  "find", "settings", "toggle-outline", "activity-customize", "show-changelog", "insert-symbol", "pin-manage",
];
const desktop = (activityCommands, more = {}) => ({
  custom_title_bar: true,
  window_control: false,
  load_settings: JSON.stringify({ activityCommands }),
  ...more,
});

const geometry = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el || !el.getClientRects().length) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    };
    const pins = [...document.querySelectorAll("#title-pins .title-pin")];
    return {
      menu: box(document.querySelector("#main-menu")),
      search: box(document.querySelector("#title-search")),
      actions: box(document.querySelector(".top-actions")),
      topbar: box(document.querySelector(".topbar")),
      bar: box(document.querySelector("#title-pins")),
      more: box(document.querySelector("#title-pins-more")),
      pins: pins.map((b) => ({ id: b.dataset.command, box: box(b) })),
      shown: pins.filter((b) => b.getClientRects().length).map((b) => b.dataset.command),
      inActivityBar: document.querySelectorAll(".activity-bar .activity-cmd, .activity-bar .activity-cmds, .activity-bar .title-pin").length,
    };
  });

/** 這一排在 ☰ 右邊、搜尋框左邊、標題列裡面，按鈕彼此不重疊。 */
function assertInRow(g) {
  const s = JSON.stringify(g);
  const boxes = [...g.pins.map((p) => p.box).filter(Boolean), ...(g.more ? [g.more] : [])];
  assert.ok(boxes.length > 0, s);
  for (const b of boxes) {
    assert.ok(b.left >= g.menu.right - 1, `在 ☰ 右邊 ${s}`);
    assert.ok(b.right <= g.search.left, `在搜尋框左邊 ${s}`);
    assert.ok(b.top >= g.topbar.top && b.bottom <= g.topbar.bottom, `不超出標題列 ${s}`);
  }
  for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].left >= boxes[i - 1].right, `不重疊 ${s}`);
}

const drags = (page) => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "window_control" && c.args?.action === "drag").length);

test("釘了 3 個指令：在標題列 ☰ 右邊、搜尋框左邊，左側圖示列沒有；點了會執行；按鈕不拖曳視窗、右邊的空白可以；拖曳調整順序", async () => {
  const { page, context, errors } = await open({ desktop: desktop(["find", "settings", "pin-manage"]) });
  await page.locator("#title-pins .title-pin").first().waitFor();
  const g = await geometry(page);
  assert.deepEqual(g.shown, ["find", "settings", "pin-manage"]);
  assert.equal(g.more, null, "放得下：沒有「⋯」");
  assert.equal(g.inActivityBar, 0, "左側圖示列沒有釘選的指令");
  assertInRow(g);
  const bar = page.locator("#title-pins");
  assert.equal(await bar.getAttribute("role"), "toolbar");
  assert.equal(await bar.getAttribute("aria-orientation"), "horizontal");
  assert.equal(await bar.getAttribute("aria-label"), "釘選的按鈕");
  const find = page.locator("#title-pins [data-command='find']");
  assert.match(await find.getAttribute("title"), /Ctrl\+F/i, "提示含快速鍵");
  assert.ok(await find.getAttribute("aria-label"));

  // 按鈕上按下不會拖曳視窗；這一排右邊到搜尋框之間的空白可以。
  const y = (g.topbar.top + g.topbar.bottom) / 2;
  const before = await drags(page);
  const first = g.pins[0].box;
  await page.mouse.move((first.left + first.right) / 2, y);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("Escape");
  assert.equal(await drags(page), before, "按鈕不觸發拖曳");
  await page.mouse.move((g.bar.right + g.search.left) / 2, y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "window_control" && c.args?.action === "drag").length > n, before);

  // ← → 在按鈕之間移動。
  await find.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.command), "settings");

  // 拖曳調整順序：把第一個拖到最後一個的右半。
  await find.dragTo(page.locator("#title-pins [data-command='pin-manage']"), { targetPosition: { x: 28, y: 16 } });
  await page.waitForFunction(() => [...document.querySelectorAll("#title-pins .title-pin")].map((b) => b.dataset.command).join() === "settings,pin-manage,find");

  // 右鍵：取消釘選。
  await find.click({ button: "right" });
  await page.locator("#title-pin-anchor-popover").getByRole("menuitem", { name: "從標題列移除" }).click();
  await page.waitForFunction(() => !document.querySelector("#title-pins [data-command='find']"));

  // 點一個會執行。
  await page.locator("#title-pins [data-command='pin-manage']").click();
  const dialog = page.locator("dialog.pin-manager[open]");
  await dialog.waitFor();
  assert.match(await dialog.locator(".pin-manager-head").textContent(), /標題列（2）/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("釘了很多個：放不下的收進「⋯」，選單裡選得到最後一個；很矮的視窗選單也留在視窗內；視窗變寬就多放幾個", async () => {
  const { page, context, errors } = await open({ desktop: desktop(MANY), viewport: { width: 1000, height: 260 } });
  await page.locator("#title-pins-more").waitFor();
  const g = await geometry(page);
  assert.equal(g.pins.length, MANY.length, "指令都認得");
  assert.ok(g.shown.length >= 1 && g.shown.length < MANY.length, `只放得下一部分 ${g.shown.length}`);
  assert.deepEqual(g.shown, MANY.slice(0, g.shown.length), "照順序放前面幾個");
  assert.ok(g.more, "有「⋯」");
  assertInRow(g);
  const last = g.pins.filter((p) => p.box).at(-1).box;
  assert.ok(g.more.left >= last.right, "「⋯」在最右邊");

  await page.locator("#title-pins-more").click();
  const menu = page.locator("#title-pins-more-popover");
  await menu.waitFor();
  const items = menu.getByRole("menuitem");
  assert.equal(await items.count(), MANY.length - g.shown.length, "其餘的都列在選單裡");
  const rect = await menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight };
  });
  assert.ok(rect.left >= 0 && rect.top >= 0 && rect.right <= rect.w && rect.bottom <= rect.h, `選單在視窗內 ${JSON.stringify(rect)}`);
  // 最後一個（釘選常用指令…）：捲得到、點得到、會執行。
  const lastItem = items.last();
  assert.match(await lastItem.textContent(), /釘選常用指令/);
  await lastItem.scrollIntoViewIfNeeded();
  const lr = await lastItem.boundingBox();
  assert.ok(lr.y >= rect.top - 1 && lr.y + lr.height <= rect.h + 1, `最後一項在視窗內 ${JSON.stringify(lr)}`);
  await lastItem.click();
  await page.locator("dialog.pin-manager[open]").waitFor();
  await page.keyboard.press("Escape");

  // 視窗變寬：多放幾個；仍然不重疊、不蓋到搜尋框。
  await page.setViewportSize({ width: 1600, height: 700 });
  await page.waitForFunction((n) => [...document.querySelectorAll("#title-pins .title-pin")].filter((b) => b.getClientRects().length).length > n, g.shown.length);
  assertInRow(await geometry(page));
  // 再變窄（搜尋框左邊至少留 200px）：收回去，和一開始放得下的一樣多。
  await page.setViewportSize({ width: 800, height: 700 });
  await page.waitForFunction((n) => [...document.querySelectorAll("#title-pins .title-pin")].filter((b) => b.getClientRects().length).length === n, g.shown.length);
  assertInRow(await geometry(page));
  assert.deepEqual(errors, []);
  await context.close();
});

test("窄視窗（600px）：這一排藏起來，搜尋框沒被擋；變寬後再出現", async () => {
  const { page, context, errors } = await open({ desktop: desktop(["find", "settings", "pin-manage"]), viewport: { width: 600, height: 700 } });
  await page.waitForFunction(() => document.querySelectorAll("#title-pins .title-pin").length === 3);
  const g = await geometry(page);
  assert.equal(g.bar, null, "整排藏起來");
  assert.deepEqual(g.shown, []);
  assert.ok(g.search.left >= g.menu.right && g.search.right <= g.actions.left, `搜尋框在 ☰ 與右上角按鈕之間 ${JSON.stringify(g)}`);
  assert.ok(g.search.left - g.menu.right <= 8, `搜尋框緊接在 ☰ 右邊 ${JSON.stringify(g)}`);
  // 搜尋框正中間點得到（沒有東西蓋在上面）。
  assert.equal(
    await page.evaluate(() => {
      const r = document.querySelector("#title-search").getBoundingClientRect();
      return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("#title-search");
    }),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.locator("#title-pins .title-pin").first().waitFor();
  const wide = await geometry(page);
  assert.deepEqual(wide.shown, ["find", "settings", "pin-manage"]);
  assertInRow(wide);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有釘選：標題列沒有多出任何元素佔位；指令用不到時（沒有 Git 儲存庫的 Git 歷史）也不顯示", async () => {
  for (const pinned of [[], ["git-history"]]) {
    const { page, context, errors } = await open({ desktop: desktop(pinned) });
    await page.waitForTimeout(300);
    const g = await geometry(page);
    assert.equal(g.bar, null, `這一排不佔空間 ${JSON.stringify(pinned)}`);
    assert.equal(g.more, null);
    assert.equal(g.inActivityBar, 0);
    // ☰ 右邊到搜尋框之間是空的（標題列本身，可以拖曳視窗）。
    const between = await page.evaluate(() => {
      const menu = document.querySelector("#main-menu").getBoundingClientRect();
      const search = document.querySelector("#title-search").getBoundingClientRect();
      const y = menu.top + menu.height / 2;
      const hits = new Set();
      for (let x = menu.right + 2; x < search.left - 2; x += 6) hits.add(document.elementFromPoint(x, y)?.className);
      return [...hits];
    });
    assert.deepEqual(between, ["topbar"]);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test("網頁版：存在瀏覽器裡的釘選也畫在標題列", async () => {
  const { page, context, errors } = await open({ settings: { activityCommands: ["find", "settings"] } });
  await page.locator("#title-pins .title-pin").first().waitFor();
  const g = await geometry(page);
  assert.deepEqual(g.shown, ["find", "settings"]);
  assertInRow(g);
  await page.locator("#title-pins [data-command='settings']").click();
  await page.locator("dialog[open]").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});
