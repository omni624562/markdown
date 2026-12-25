/**
 * 畫面外框的幾個小地方：起始頁用 Tab 走得到按鈕、很窄的視窗看得到一共幾個分頁、設定找不到時有說明且認得常見的說法、
 * 關閉沒存的分頁先切過去再問、全部取代之後寫取代了幾處、「開始使用」整列可以點、很矮的視窗對話框只有清單捲動、
 * 展開空的資料夾寫「（空的）」。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand } from "./helpers.mjs";

test("起始頁：在空白的編輯區按 Tab 移到起始頁的第一個按鈕，文件裡不會多一個 Tab 字元", async () => {
  const { page, context, errors } = await open({});
  await page.locator(".start-page").waitFor();
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => ({
    inStart: !!document.activeElement?.closest(".start-page"),
    tag: document.activeElement?.tagName,
    tab: document.querySelector(".cm-content").textContent.includes("\t"),
  }));
  assert.deepEqual(focused, { inStart: true, tag: "BUTTON", tab: false });
  assert.equal(await page.locator(".start-page").isVisible(), true, "起始頁還在");
  // 開始寫了之後，Tab 照常是縮排。
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("內容");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".cm-editor")), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("很窄的視窗只顯示目前的分頁：「所有分頁」按鈕寫出一共幾個，按了可以切換", async () => {
  const { page, context, errors } = await open({ viewport: { width: 640, height: 700 } });
  for (const name of ["甲", "乙", "丙"]) {
    await page.locator(".cm-content").focus();
    await page.keyboard.insertText(`# ${name}`);
    if (name !== "丙") await page.keyboard.press("Control+Alt+N");
  }
  await page.waitForFunction(() => document.querySelectorAll("#tab-bar .tab:not(.tab-blank)").length === 3);
  const more = page.locator("#tab-bar .tab-more");
  await more.waitFor();
  assert.equal((await more.textContent()).trim(), "3");
  await more.click();
  const menu = page.locator(".tab-more-menu:popover-open");
  await menu.waitFor();
  assert.equal(await menu.locator("button").count(), 3);
  await menu.locator("button", { hasText: "甲" }).click();
  await page.waitForFunction(() => document.querySelector('#tab-bar .tab[aria-selected="true"]')?.textContent.includes("甲"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("設定的搜尋：找不到時寫出來；「自動儲存」「主題」「dark」「font」這些說法也找得到", async () => {
  const { page, context, errors } = await open({});
  await runCommand(page, "設定");
  const dialog = page.locator("dialog.settings[open]");
  const search = dialog.locator(".settings-search");
  const rows = () => dialog.locator(".settings-row:visible").count();
  await search.fill("這個設定不存在");
  const none = dialog.locator(".settings-none");
  await none.waitFor();
  assert.match(await none.textContent(), /找不到符合「這個設定不存在」的設定/);
  assert.equal(await rows(), 0);
  for (const [word, label] of [["自動儲存", "自動存檔"], ["主題", "配色"], ["dark", "深色"], ["font", "字型"]]) {
    await search.fill(word);
    assert.equal(await none.isVisible(), false, word);
    assert.ok((await dialog.locator(".settings-row:visible", { hasText: label }).count()) > 0, `${word} → ${label}`);
  }
  await search.fill("");
  assert.equal(await none.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("指令面板：打「儲存」找得到「存檔」", async () => {
  const { page, context, errors } = await open({});
  await page.keyboard.press("Control+Shift+P");
  const dialog = page.locator("dialog.palette[open]");
  await dialog.locator("input").fill("儲存");
  await dialog.locator("[role=option]", { hasText: "存檔" }).first().waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("關閉一個沒存、不在畫面上的分頁：先切過去再問，問的就是畫面上這一份", async () => {
  const { page, context, errors } = await open({});
  for (const name of ["甲", "乙"]) {
    await page.locator(".cm-content").focus();
    await page.keyboard.insertText(`# ${name}`);
    if (name === "甲") await page.keyboard.press("Control+Alt+N");
  }
  await page.waitForFunction(() => document.querySelectorAll("#tab-bar .tab:not(.tab-blank)").length === 2);
  await runCommand(page, "關閉所有分頁");
  const dialog = page.locator("dialog[open].choice");
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /「甲」/);
  assert.match(await page.locator('#tab-bar .tab[aria-selected="true"]').textContent(), /甲/, "問的那一份在畫面上");
  await dialog.getByRole("button", { name: "取消" }).click();
  assert.equal(await page.locator("#tab-bar .tab:not(.tab-blank)").count(), 2, "取消就都不關");
  assert.deepEqual(errors, []);
  await context.close();
});

test("全部取代之後寫「已取代 N 處」，不是紅色的「沒有結果」；「取代」「全部取代」是寫字的按鈕", async () => {
  const { page, context, errors } = await open({});
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("王小明負責，王小明確認，王小明簽名。");
  await page.keyboard.press("Control+F");
  const panel = page.locator(".find-panel");
  await panel.locator("input[name=search]").fill("王小明");
  await panel.locator("input[name=replace]").fill("李大同");
  assert.equal((await panel.locator('button[name="replace"]').textContent()).trim(), "取代");
  const all = panel.locator('button[name="replaceAll"]');
  assert.equal((await all.textContent()).trim(), "全部取代");
  await all.click();
  const count = panel.locator(".find-count");
  await page.waitForFunction(() => document.querySelector(".find-count")?.textContent === "已取代 3 處");
  assert.equal(await count.evaluate((el) => el.classList.contains("find-none")), false);
  assert.match(await page.locator(".cm-content").textContent(), /李大同負責，李大同確認，李大同簽名。/);
  // 改了要找的字：回到平常的結果數。
  await panel.locator("input[name=search]").fill("李大同");
  await page.waitForFunction(() => /3/.test(document.querySelector(".find-count")?.textContent ?? "") && !document.querySelector(".find-count").textContent.includes("已取代"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("「開始使用」清單：還沒做的那一列整列可以點", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  const row = page.locator('.start-checklist [data-step="shortcuts"]');
  await row.waitFor();
  await page.waitForFunction(() => !document.querySelector(".start-checklist-wait"));
  assert.equal(await row.evaluate((el) => getComputedStyle(el).cursor), "pointer");
  await row.locator(".start-checklist-text").click();
  await page.locator("dialog.shortcuts-dialog[open]").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("很矮的視窗：快速鍵、釘選常用指令的對話框只有清單捲動，「關閉」留在畫面裡", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1280, height: 480 } });
  // 起始頁在很矮的視窗會蓋住編輯區：先寫一點字。
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("內容");
  for (const [command, sel, body] of [
    ["快速鍵一覽", "dialog.shortcuts-dialog[open]", ".shortcuts-body"],
    ["釘選常用指令", "dialog.pin-manager[open]", ".pin-manager-body"],
  ]) {
    await runCommand(page, command);
    const dialog = page.locator(sel);
    await dialog.waitFor();
    const info = await dialog.evaluate((d, bodySel) => {
      const close = [...d.querySelectorAll(".choice-actions button")].pop().getBoundingClientRect();
      const list = d.querySelector(bodySel);
      return { dialogScrolls: d.scrollHeight > d.clientHeight + 1, listScrolls: list.scrollHeight > list.clientHeight + 1, closeBottom: close.bottom, view: window.innerHeight };
    }, body);
    assert.equal(info.dialogScrolls, false, `${command}：對話框本身不捲動`);
    assert.equal(info.listScrolls, true, `${command}：清單自己捲動`);
    assert.ok(info.closeBottom <= info.view, `${command}：「關閉」在畫面裡（${info.closeBottom} <= ${info.view}）`);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("檔案面板：展開空的資料夾寫「（空的）」", async () => {
  const ROOT = { kind: "folder", path: "/notes", name: "notes" };
  const list_dir = {
    $by: "path",
    values: {
      "/notes": [
        { name: "空的資料夾", path: "/notes/空的資料夾", isDir: true },
        { name: "週報.md", path: "/notes/週報.md", isDir: false },
      ],
      "/notes/空的資料夾": [],
    },
  };
  const { page, context, errors } = await open({ desktop: { startup_target: ROOT, list_dir } });
  const folder = page.locator('.tree-row[data-dir="1"]', { hasText: "空的資料夾" });
  await folder.click();
  const empty = page.locator(".tree-empty-sub");
  await empty.waitFor();
  assert.equal(await empty.textContent(), "（空的）");
  assert.deepEqual(errors, []);
  await context.close();
});

test("第一次開啟時圖示旁邊的名稱：滑鼠一移動就收起來", async () => {
  const { page, context, errors } = await open({ desktop: {} });
  await page.locator(".activity-labels .activity-label-hint").waitFor();
  await page.mouse.move(400, 300);
  await page.mouse.move(520, 380, { steps: 4 });
  await page.locator(".activity-labels").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  await context.close();
});
