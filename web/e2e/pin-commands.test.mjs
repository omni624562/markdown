/**
 * 釘選指令：「☰」選單裡的指令可以釘到標題列（「☰」的右邊）：按項目右邊的圖釘（或鍵盤 →）直接釘上去、再按一下取消，
 * 按右鍵、「釘選常用指令…」的表格也可以，結果一樣。跟著專案的指令（在 Codex 開啟這個專案）沒開專案時不顯示，
 * 提示寫出是哪個專案。舊版釘在「檔案」面板上方的指令（設定的 `filesHeadCommands`）升級後搬到標題列；
 * 檔案面板上方只剩新增檔案等三個按鈕，一直顯示。「在 Codex 開啟」「在 Claude Code 開啟」用不同的圖示。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const PROJECT = { path: ROOT, label: "產品筆記", name: null, color: "blue", group: null, pinned: false, lastOpened: 0 };
const DESKTOP = {
  projects_list: [[PROJECT]],
  reopen_folder: { path: ROOT, name: "產品筆記" },
  list_dir: [[{ name: "週報.md", path: `${ROOT}\\週報.md`, isDir: false }]],
  ai_apps_installed: { codex: true, claude: true },
};

async function openProject(page) {
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ai_apps_installed"));
  await page.locator(".empty-state .start-recent-item", { hasText: "產品筆記" }).click();
  await page.waitForFunction(() => document.querySelector("#folder-name").textContent === "產品筆記");
}

/** 「☰」→「專案」，在名稱是 `title` 的項目上按右鍵，回傳跳出來的選單。 */
async function rightClickInProjectMenu(page, title) {
  await page.evaluate(() => document.querySelector("#main-menu").click());
  const menu = page.locator("#main-menu-popover");
  await menu.locator(":scope > button", { hasText: "專案" }).click();
  const sub = menu.locator(":scope > .submenu:popover-open");
  await sub.locator(":scope > button", { hasText: title }).click({ button: "right" });
  const pin = page.locator("#pin-menu-anchor-popover");
  await pin.waitFor();
  return pin;
}

const shown = (page, sel) => page.locator(sel).first().isVisible();

/** 標題列上釘選的指令（照畫面由左到右）。 */
const titlePins = (page) => page.evaluate(() => [...document.querySelectorAll("#title-pins .title-pin")].map((b) => b.dataset.command));
/** 最後一次存下來的設定。 */
const saved = async (page) => {
  const list = (await calls(page)).filter((c) => c.cmd === "save_settings");
  return list.length ? JSON.parse(list.at(-1).args.json) : null;
};

test("右鍵釘到標題列：提示寫出哪個專案，按了在 Codex 開啟這個專案；檔案面板上方只有新增檔案等按鈕，一直顯示", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await openProject(page);
  const pin = await rightClickInProjectMenu(page, "在 Codex 開啟這個專案");
  // 只剩一個位置：沒有「釘到檔案面板上方」。
  assert.deepEqual(await pin.locator("button").allTextContents(), ["釘到標題列", "釘選常用指令…"]);
  await pin.getByRole("menuitem", { name: "釘到標題列" }).click();
  const button = page.locator("#title-pins .title-pin[data-command='open-in-codex']");
  await button.waitFor();
  assert.equal(await button.getAttribute("aria-label"), "在 Codex 開啟「產品筆記」");
  assert.equal(await button.getAttribute("title"), "在 Codex 開啟「產品筆記」");
  // 檔案面板上方沒有釘上去的按鈕；新增檔案等三個按鈕一直顯示，滑鼠在面板外、面板上看到的都一樣（不會出現、消失或移動）。
  assert.equal(await page.locator("#files-head .head-pin, #files-head .head-pin-sep").count(), 0);
  assert.deepEqual(await page.locator("#files-head button").evaluateAll((list) => list.map((b) => b.id)), ["tree-new-file", "tree-new-folder", "tree-refresh"]);
  await page.locator(".cm-content").focus();
  await page.mouse.move(900, 500);
  assert.equal(await shown(page, "#tree-new-file"), true);
  const before = await page.locator("#tree-new-file").boundingBox();
  await page.hover("#panel-files .side-body");
  assert.equal(await shown(page, "#tree-new-file"), true);
  assert.deepEqual(await page.locator("#tree-new-file").boundingBox(), before, "滑鼠移到面板上，按鈕不會移動");
  // 滑鼠移到按鈕上，提示還是寫著專案名稱。
  await button.hover();
  assert.equal(await button.getAttribute("title"), "在 Codex 開啟「產品筆記」");
  await button.click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "project_open_codex"));
  assert.deepEqual((await calls(page)).find((c) => c.cmd === "project_open_codex").args, { path: ROOT });
  assert.deepEqual(errors, []);
  await context.close();
});

test("標題列上跟著專案的按鈕：關閉專案後不見，再開啟又出現；右鍵可以移除", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await openProject(page);
  await (await rightClickInProjectMenu(page, "在 Claude Code 開啟這個專案")).getByRole("menuitem", { name: "釘到標題列" }).click();
  const button = page.locator("#title-pins .title-pin[data-command='open-in-claude']");
  await button.waitFor();
  // 已經釘了：右鍵選單換成移除。
  const again = await rightClickInProjectMenu(page, "在 Claude Code 開啟這個專案");
  assert.deepEqual(await again.locator("button").allTextContents(), ["從標題列移除", "釘選常用指令…"]);
  await page.keyboard.press("Escape");

  // 起始頁蓋在編輯區上：直接用快速鍵開指令面板。
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("關閉專案");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#files-head").hidden);
  assert.equal(await button.isVisible(), false, "沒開專案時看不到");
  await page.locator("#files-empty .files-project-list li > button", { hasText: "產品筆記" }).click();
  await button.waitFor();

  // 標題列按鈕的右鍵選單：只有「從標題列移除」，下面的項目照舊。
  await button.click({ button: "right" });
  const menu = page.locator("#title-pin-anchor-popover");
  await menu.waitFor();
  assert.deepEqual(await menu.locator("button").allTextContents(), ["從標題列移除", "標題列：新增按鈕…", "釘選常用指令…"]);
  await menu.getByRole("menuitem", { name: "從標題列移除" }).click();
  await page.waitForFunction(() => !document.querySelector("#title-pins .title-pin"));
  assert.deepEqual((await saved(page)).activityCommands, []);
  await page.locator(".cm-content").focus();
  await page.mouse.move(900, 500);
  assert.equal(await shown(page, "#tree-new-file"), true, "沒釘按鈕時也一直顯示");
  assert.deepEqual(errors, []);
  await context.close();
});

test("右鍵釘到標題列；Codex、Claude Code 的圖示不一樣", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await openProject(page);
  await (await rightClickInProjectMenu(page, "在 Codex 開啟這個專案")).getByRole("menuitem", { name: "釘到標題列" }).click();
  await page.locator(".title-pin[data-command='open-in-codex']").waitFor();

  await page.evaluate(() => document.querySelector("#main-menu").click());
  const menu = page.locator("#main-menu-popover");
  await menu.locator(":scope > button", { hasText: "專案" }).click();
  const sub = menu.locator(":scope > .submenu:popover-open");
  const iconOf = (title) => sub.locator(":scope > button", { hasText: title }).locator("svg").first().getAttribute("data-icon");
  const codex = await iconOf("在 Codex 開啟這個專案");
  const claude = await iconOf("在 Claude Code 開啟這個專案");
  assert.ok(codex && claude && codex !== claude, `${codex} ${claude}`);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  await context.close();
});

/** 「☰」→「專案」子選單。 */
async function projectMenu(page) {
  await page.evaluate(() => document.querySelector("#main-menu").click());
  const menu = page.locator("#main-menu-popover");
  await menu.locator(":scope > button", { hasText: "專案" }).click();
  const sub = menu.locator(":scope > .submenu:popover-open");
  await sub.waitFor();
  return sub;
}

/** 關掉「☰」選單（Esc 一次關一層）。 */
async function closeMainMenu(page) {
  for (let i = 0; i < 3 && (await page.locator("#main-menu-popover:popover-open").count()); i++) await page.keyboard.press("Escape");
  await page.locator("#main-menu-popover").waitFor({ state: "hidden" });
}

test("選單項目右邊的圖釘：滑鼠移上去才出現，按一下直接釘到標題列（不會執行指令、沒有子選單、選單還開著），再按一下取消；釘了之後圖釘一直顯示；鍵盤按 → 也一樣", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await openProject(page);
  let sub = await projectMenu(page);
  const item = sub.locator(":scope > button", { hasText: "在 Codex 開啟這個專案" });
  const pin = item.locator(".menu-pin");
  // 滑鼠不在上面：看不到；移上去：出現。
  await sub.locator(":scope > button", { hasText: "專案總覽" }).hover();
  assert.equal(await pin.evaluate((el) => getComputedStyle(el).opacity), "0");
  await item.hover();
  await page.waitForFunction((el) => getComputedStyle(el).opacity === "1", await pin.elementHandle());
  assert.equal(await pin.getAttribute("title"), "釘到標題列（也可以按 →）");
  // 滑鼠停在圖釘上不會展開什麼，也不會釘上去；按一下才釘。
  await pin.hover();
  await page.waitForTimeout(400);
  assert.deepEqual(await titlePins(page), []);
  await pin.click();
  const button = page.locator("#title-pins .title-pin[data-command='open-in-codex']");
  await button.waitFor();
  // 直接釘上去：沒有只有一個選項的子選單；主選單和「專案」子選單都還開著，圖釘換成已釘的樣子。
  assert.equal(await page.locator(".pin-submenu").count(), 0);
  assert.equal(await page.locator("#pin-menu-anchor-popover").count(), 0);
  assert.equal(await sub.isVisible(), true);
  assert.equal(await pin.evaluate((el) => el.classList.contains("pinned")), true);
  assert.equal(await pin.getAttribute("title"), "從標題列移除（也可以按 →）");
  assert.deepEqual((await saved(page)).activityCommands, ["open-in-codex"]);
  // 再按一下：取消釘選。
  await pin.click();
  await button.waitFor({ state: "detached" });
  assert.equal(await pin.evaluate((el) => el.classList.contains("pinned")), false);
  assert.equal(await pin.getAttribute("title"), "釘到標題列（也可以按 →）");
  assert.equal(await sub.isVisible(), true);
  assert.deepEqual((await saved(page)).activityCommands, []);
  await pin.click();
  await button.waitFor();
  assert.equal((await calls(page)).filter((c) => c.cmd === "project_open_codex").length, 0, "按圖釘不會執行指令");
  await closeMainMenu(page);

  // 已經釘了：重新打開選單，圖釘一直顯示（強調色），滑鼠不在上面也看得到。
  sub = await projectMenu(page);
  const again = sub.locator(":scope > button", { hasText: "在 Codex 開啟這個專案" });
  const pinned = again.locator(".menu-pin.pinned");
  await sub.locator(":scope > button", { hasText: "專案總覽" }).hover();
  assert.equal(await pinned.evaluate((el) => getComputedStyle(el).opacity), "1");
  // 鍵盤：焦點在項目上按 → 取消釘選，再按一次釘回去；焦點留在項目上，選單還開著，不會執行指令。
  await again.focus();
  await page.keyboard.press("ArrowRight");
  await button.waitFor({ state: "detached" });
  assert.equal(await again.locator(".menu-pin").evaluate((el) => el.classList.contains("pinned")), false);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.startsWith("在 Codex 開啟這個專案")), true);
  assert.equal(await sub.isVisible(), true);
  await page.keyboard.press("ArrowRight");
  await button.waitFor();
  assert.equal(await again.locator(".menu-pin").evaluate((el) => el.classList.contains("pinned")), true);
  assert.equal(await page.locator(".pin-submenu").count(), 0);
  assert.equal((await calls(page)).filter((c) => c.cmd === "project_open_codex").length, 0, "按 → 不會執行指令");
  await closeMainMenu(page);
  // 從右鍵看是同一個狀態：已經釘了的是移除。
  const menu = await rightClickInProjectMenu(page, "在 Codex 開啟這個專案");
  assert.deepEqual(await menu.locator("button").allTextContents(), ["從標題列移除", "釘選常用指令…"]);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  await context.close();
});

test("「☰」→「釘選常用指令…」：只有標題列一欄可以勾；已經釘的排在最上面；取消勾選就從標題列拿掉", async () => {
  const { page, context, errors } = await open({ desktop: DESKTOP });
  await openProject(page);
  await page.evaluate(() => document.querySelector("#main-menu").click());
  await page.locator("#main-menu-popover > button", { hasText: "釘選常用指令…" }).click();
  const dialog = page.locator("dialog.pin-manager[open]");
  await dialog.waitFor();
  const row = (id) => dialog.locator(`tr[data-command='${id}']`).first();
  const box = (id) => row(id).locator("input[type=checkbox]");
  // 表頭：指令、標題列（幾個）；沒有「檔案面板上方」那一欄，每一列只有一個勾選框。
  assert.deepEqual(await dialog.locator(".pin-manager-head td").allTextContents(), ["指令", "標題列（0）"]);
  assert.doesNotMatch(await dialog.textContent(), /檔案面板上方/);
  await dialog.locator("input[type=search]").fill("Codex");
  assert.equal(await box("open-in-codex").count(), 1);
  assert.equal(await box("open-in-codex").getAttribute("aria-label"), "把「在 Codex 開啟這個專案」釘到標題列");
  await box("open-in-codex").check();
  await page.locator(".title-pin[data-command='open-in-codex']").waitFor();
  assert.equal(await page.locator("#files-head .head-pin").count(), 0);
  // 勾了之後焦點留在同一個勾選框（表格重畫了）。
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), "open-in-codex");
  // 清掉搜尋：已經釘的排在最上面。
  await dialog.locator("input[type=search]").fill("");
  assert.equal(await dialog.locator(".pin-manager-body h3").first().textContent(), "已經釘的");
  assert.equal(await dialog.locator(".pin-manager-body table:not(.pin-manager-head)").first().locator("tr").first().getAttribute("data-command"), "open-in-codex");
  await box("open-in-claude").check();
  await box("new-project").check();
  assert.match(await dialog.locator(".pin-manager-head").textContent(), /標題列（3）/);
  assert.deepEqual(await titlePins(page), ["open-in-codex", "open-in-claude", "new-project"]);
  assert.equal(await box("switch-project").isDisabled(), false);
  // 取消勾選：從標題列拿掉。
  await box("open-in-codex").uncheck();
  await page.waitForFunction(() => !document.querySelector(".title-pin[data-command='open-in-codex']"));
  assert.match(await dialog.locator(".pin-manager-head").textContent(), /標題列（2）/);
  assert.deepEqual((await saved(page)).activityCommands, ["open-in-claude", "new-project"]);
  await dialog.getByRole("button", { name: "關閉" }).click();
  await dialog.waitFor({ state: "detached" });
  // 選單的圖釘看到的是同一個狀態：對話框裡勾的已經釘了，取消的沒有。
  const sub = await projectMenu(page);
  const pinnedIn = (title) => sub.locator(":scope > button", { hasText: title }).locator(".menu-pin").evaluate((el) => el.classList.contains("pinned"));
  assert.equal(await pinnedIn("在 Claude Code 開啟這個專案"), true);
  assert.equal(await pinnedIn("在 Codex 開啟這個專案"), false);
  await closeMainMenu(page);
  assert.deepEqual(errors, []);
  await context.close();
});

/** 20 個（標題列的上限）不看 Git 狀態就能釘的指令。 */
const FULL = [
  "new", "open", "quick-open", "save", "save-as", "export-html", "export-pdf", "rename-doc", "find", "settings",
  "toggle-outline", "activity-customize", "activity-add", "insert-symbol", "pin-manage", "new-project", "switch-project", "open-in-claude", "close-folder", "palette",
];

test("標題列滿了（20 個）：對話框裡沒勾的不能勾，選單的圖釘、右鍵都釘不上去並說明原因；取消一個之後就可以", async () => {
  const { page, context, errors } = await open({ desktop: { ...DESKTOP, load_settings: JSON.stringify({ activityCommands: FULL }) } });
  await openProject(page);
  // 選單的圖釘：釘不上去，圖釘不變，說明上限。
  const sub = await projectMenu(page);
  const item = sub.locator(":scope > button", { hasText: "在 Codex 開啟這個專案" });
  await item.hover();
  await item.locator(".menu-pin").click();
  await page.locator(".toast", { hasText: "標題列最多釘 20 個按鈕。" }).waitFor();
  assert.equal(await item.locator(".menu-pin").evaluate((el) => el.classList.contains("pinned")), false);
  assert.equal(await page.locator(".title-pin[data-command='open-in-codex']").count(), 0);
  await closeMainMenu(page);
  // 右鍵：一樣釘不上去。
  await (await rightClickInProjectMenu(page, "在 Codex 開啟這個專案")).getByRole("menuitem", { name: "釘到標題列" }).click();
  assert.equal(await page.locator(".title-pin[data-command='open-in-codex']").count(), 0);
  assert.equal(await saved(page), null, "沒有改到設定");

  // 對話框：沒勾的變灰，提示寫出上限；已經勾的可以取消。
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("釘選常用指令");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.pin-manager[open]");
  await dialog.waitFor();
  const box = (id) => dialog.locator(`tr[data-command='${id}']`).first().locator("input[type=checkbox]");
  assert.match(await dialog.locator(".pin-manager-head").textContent(), /標題列（20）/);
  assert.equal(await box("open-in-codex").isDisabled(), true);
  assert.equal(await box("open-in-codex").getAttribute("title"), "標題列最多放 20 個，先取消其他的才能勾");
  assert.equal(await box("find").isDisabled(), false);
  await box("find").uncheck();
  assert.match(await dialog.locator(".pin-manager-head").textContent(), /標題列（19）/);
  assert.equal(await box("open-in-codex").isDisabled(), false);
  await box("open-in-codex").check();
  await page.locator(".title-pin[data-command='open-in-codex']").waitFor({ state: "attached" });
  assert.deepEqual((await saved(page)).activityCommands, [...FULL.filter((id) => id !== "find"), "open-in-codex"]);
  await dialog.getByRole("button", { name: "關閉" }).click();
  assert.deepEqual(errors, []);
  await context.close();
});

test("舊設定裡釘在檔案面板上方的指令：升級後出現在標題列（接在原本釘的後面、不重複），不會跳出設定有問題；之後存檔不再寫出舊的鍵", async () => {
  const old = { activityCommands: ["find", "open-in-codex"], filesHeadCommands: ["open-in-codex", "open-in-claude", "new-project"] };
  const { page, context, errors } = await open({ desktop: { ...DESKTOP, load_settings: JSON.stringify(old) } });
  await openProject(page);
  await page.locator("#title-pins .title-pin[data-command='open-in-claude']").waitFor();
  assert.deepEqual(await titlePins(page), ["find", "open-in-codex", "open-in-claude", "new-project"]);
  for (const id of ["find", "open-in-codex", "open-in-claude", "new-project"]) {
    assert.equal(await page.locator(`#title-pins .title-pin[data-command='${id}']`).isVisible(), true, id);
  }
  // 檔案面板上方不再有釘上去的按鈕；設定檔沒有被當成壞掉。
  assert.equal(await page.locator("#files-head .head-pin, #files-head .head-pin-sep").count(), 0);
  assert.equal(await page.locator(".toast").count(), 0);
  // 搬過來的按鈕照樣能用，提示寫出專案名稱。
  const claude = page.locator("#title-pins .title-pin[data-command='open-in-claude']");
  assert.equal(await claude.getAttribute("aria-label"), "在 Claude Code 開啟「產品筆記」");
  await claude.click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "project_open_claude"));
  // 「釘選常用指令…」看到的是搬過之後的結果。
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog[open] input").first().fill("釘選常用指令");
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.pin-manager[open]");
  await dialog.waitFor();
  assert.match(await dialog.locator(".pin-manager-head").textContent(), /標題列（4）/);
  await dialog.getByRole("button", { name: "關閉" }).click();
  await dialog.waitFor({ state: "detached" });
  // 還沒改過設定：沒有寫檔。移除一個之後存下來的設定沒有舊的鍵，搬過來的其他幾個還在。
  assert.equal(await saved(page), null);
  await page.locator("#title-pins .title-pin[data-command='new-project']").click({ button: "right" });
  await page.locator("#title-pin-anchor-popover").getByRole("menuitem", { name: "從標題列移除" }).click();
  await page.waitForFunction(() => !document.querySelector("#title-pins .title-pin[data-command='new-project']"));
  const after = await saved(page);
  assert.deepEqual(after.activityCommands, ["find", "open-in-codex", "open-in-claude"]);
  assert.equal("filesHeadCommands" in after, false);
  assert.deepEqual(errors, []);
  await context.close();
});
