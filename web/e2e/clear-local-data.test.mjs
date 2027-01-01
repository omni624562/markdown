/**
 * 「清除這台電腦上的資料…」、中斷 Azure DevOps 連線時一起清除、換了伺服器或帳號時自動清掉上一個連線留下的內容
 * （app/local-data.ts）。使用者的設定、沒存的草稿不能被清掉。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, runCommand, setText, settingsService } from "./helpers.mjs";

const ACCOUNT = { url: "https://ado.test/c", name: "王小明" };
const MB = 1024 * 1024;
const desktop = (more = {}) => ({
  ado_account: ACCOUNT,
  ado_work_items: [[]],
  ado_work_items_due: [[]],
  local_data_sizes: { offline: 128 * MB, attachments: 36 * MB, history: 84 * MB },
  local_data_clear: { offline: 0, attachments: 0, history: 0 },
  ...more,
});
/** 放一些記住的資料進去：伺服器來的、助理的對話、使用者自己的（不能清）。 */
const seed = (page, owner = "https://ado.test/c|王小明") =>
  page.evaluate((owner) => {
    const put = (k, v) => localStorage.setItem(`md-editor:${k}`, v);
    put("work-items-known", JSON.stringify([{ id: 1, title: "登入頁改版" }]));
    put("teams-mail", JSON.stringify({ 李大同: { mail: "datong@contoso.test", at: 1 } }));
    put("known:https://ado.test/c|people", JSON.stringify(["李大同", "陳美玲"]));
    put("offline-kept", JSON.stringify([{ key: "ado:1" }, { key: "ado:2" }, { key: "ado:3" }]));
    put("assistant-chats", JSON.stringify({ "c:/users/me/notes": { at: 1, items: [] } }));
    put("wiki-shortcuts", JSON.stringify(["我的捷徑"]));
    if (owner) put("data-owner", owner);
  }, owner);
const stored = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("md-editor:")).map((k) => k.slice(10)));
const cleared = async (page) => (await calls(page)).filter((c) => c.cmd === "local_data_clear").map((c) => c.args.what);
const rows = (page) =>
  page.locator("dialog.clear-data .clear-row").evaluateAll((els) =>
    els.map((el) => [el.querySelector("b").textContent, el.querySelector("input").checked, el.querySelector(".clear-size").textContent]),
  );

test("清除這台電腦上的資料：列出各種資料與大小，預設不清文件的歷史；清完記住的清單和對話沒了，設定和草稿還在", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await setText(page, "# 還沒存的筆記\n");
  await seed(page);
  await runCommand(page, "清除這台電腦上的資料");
  const dialog = page.locator("dialog.clear-data[open]");
  await dialog.waitFor();
  const list = await rows(page);
  assert.deepEqual(list.map((r) => [r[0], r[1]]), [
    ["看過的工作項目與 Wiki 頁面", true],
    ["記住的清單與同事資料", true],
    ["下載的附件", true],
    ["助理的對話", true],
    ["文件的歷史", false],
  ]);
  assert.equal(list[0][2], "128 MB");
  assert.equal(list[2][2], "36 MB");
  assert.equal(list[4][2], "84 MB");
  assert.match(await dialog.innerText(), /包含標成「保留離線」的 3 頁/);
  const go = dialog.locator(".btn-danger");
  assert.match(await go.textContent(), /^清除 164(\.\d)? MB$/);
  // 全部取消勾選：沒有東西可以清。
  for (const box of await dialog.locator(".clear-row input").all()) await box.uncheck();
  assert.equal(await go.isDisabled(), true);
  for (const box of (await dialog.locator(".clear-row input").all()).slice(0, 4)) await box.check();
  // 清完會重新載入介面。
  await Promise.all([page.waitForEvent("load"), go.click()]);
  await page.locator(".cm-content").waitFor();
  const keys = await stored(page);
  for (const gone of ["work-items-known", "teams-mail", "known:https://ado.test/c|people", "offline-kept", "assistant-chats"]) {
    assert.equal(keys.includes(gone), false, `${gone} 清掉了`);
  }
  for (const kept of ["wiki-shortcuts", "settings"]) assert.ok(keys.includes(kept) || kept === "settings", `${kept} 還在`);
  assert.ok(keys.includes("wiki-shortcuts"));
  // 沒存的內容還在。
  assert.match(await page.locator(".cm-content").innerText(), /還沒存的筆記/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("清除時送給原生端的是選的那幾種；勾了文件的歷史才清歷史", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await setText(page, "筆記\n");
  await runCommand(page, "清除這台電腦上的資料");
  const dialog = page.locator("dialog.clear-data[open]");
  await dialog.waitFor();
  await dialog.locator('input[name="attachments"]').uncheck();
  await dialog.locator('input[name="history"]').check();
  // 重新載入後假原生端的記錄會清空：在送出的當下記下來。
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (cmd, args) => {
      if (cmd === "local_data_clear") sessionStorage.setItem("cleared", JSON.stringify(args.what));
      return invoke(cmd, args);
    };
  });
  await Promise.all([page.waitForEvent("load"), dialog.locator(".btn-danger").click()]);
  assert.deepEqual(JSON.parse(await page.evaluate(() => sessionStorage.getItem("cleared"))), { offline: true, attachments: false, history: true });
  assert.deepEqual(errors, []);
  await context.close();
});

async function disconnect(page) {
  await runCommand(page, "設定");
  await settingsService(page, "Azure DevOps");
  await page.click("#setting-ado-connect");
  const dialog = page.locator("dialog.clear-data[open]");
  await dialog.waitFor();
  return dialog;
}

test("中斷 Azure DevOps 連線：預設一起清除存下的內容與助理的對話（不含文件的歷史）", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ load_settings: JSON.stringify({ adoMembers: ["李大同"], adoDefaultProject: "產品" }) }) });
  await setText(page, "筆記\n");
  await seed(page);
  await page.evaluate(() => {
    const put = (k, v) => localStorage.setItem(`md-editor:${k}`, typeof v === "string" ? v : JSON.stringify(v));
    put("wiki-shortcuts", [{ workItem: 42, kind: "Task", title: "登入頁改版" }, { wiki: "w1", wikiName: "產品.wiki", path: "/安裝" }, { file: "C:\\Users\\me\\記事.txt" }]);
    put("focus", { id: 42, title: "登入頁改版", start: 1 });
    put("sprint-review-areas:產品", ["產品\\前端"]);
    // 別的專案裡還開著的 Wiki 編輯分頁，和一份自己的筆記。
    const meta = (id, more) => ({ id, name: `${id}.md`, kind: "markdown", path: null, baseline: null, fileBacked: false, ...more });
    put("tabs@C:\\Users\\me\\別的專案", { activeId: "wk", docs: [meta("wk", { wiki: { projectId: "p", wikiId: "w1", wikiName: "產品.wiki", path: "/安裝", etag: "1" } }), meta("mine")] });
    for (const k of ["draft:wk", "wiki-base:wk", "draft:mine"]) put(k, "內容");
  });
  const dialog = await disconnect(page);
  assert.match(await dialog.innerText(), /同時清除這台電腦上存下的工作項目、Wiki 與同事資料（164(\.\d)? MB）/);
  assert.equal(await dialog.locator('input[name="clear"]').isChecked(), true);
  const chats = dialog.locator('input[name="chats"]');
  assert.equal(await chats.isChecked(), true);
  assert.match(await dialog.innerText(), /其他專案裡還開著 1 個 Wiki 編輯分頁/);
  // 不清資料時對話也不清。
  await dialog.locator('input[name="clear"]').uncheck();
  assert.deepEqual([await chats.isChecked(), await chats.isDisabled()], [false, true]);
  await dialog.locator('input[name="clear"]').check();
  assert.deepEqual([await chats.isChecked(), await chats.isDisabled()], [true, false]);
  await page.evaluate(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (cmd, args) => {
      if (["local_data_clear", "ado_disconnect", "save_settings"].includes(cmd)) sessionStorage.setItem(cmd, args?.json ?? JSON.stringify(args?.what ?? true));
      return invoke(cmd, args);
    };
  });
  await Promise.all([page.waitForEvent("load"), dialog.locator(".btn-danger").click()]);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("ado_disconnect")), "true");
  assert.deepEqual(JSON.parse(await page.evaluate(() => sessionStorage.getItem("local_data_clear"))), { offline: true, attachments: true, history: false });
  const saved = JSON.parse(await page.evaluate(() => sessionStorage.getItem("save_settings")));
  assert.deepEqual([saved.adoMembers, saved.adoDefaultProject], [[], ""]);
  const keys = await stored(page);
  assert.equal(keys.includes("work-items-known"), false);
  assert.equal(keys.includes("teams-mail"), false);
  for (const gone of ["assistant-chats", "focus", "sprint-review-areas:產品", "draft:wk", "wiki-base:wk"]) assert.equal(keys.includes(gone), false, `${gone} 清掉了`);
  // 自己的筆記、本機檔案的捷徑留著。
  assert.ok(keys.includes("draft:mine"));
  const left = await page.evaluate(() => [localStorage.getItem("md-editor:wiki-shortcuts"), localStorage.getItem("md-editor:tabs@C:\\Users\\me\\別的專案")].map((x) => JSON.parse(x)));
  assert.deepEqual(left[0].map((x) => x.file), ["C:\\Users\\me\\記事.txt"]);
  assert.deepEqual(left[1].docs.map((d) => d.id), ["mine"]);
  assert.equal(left[1].activeId, "mine");
  assert.deepEqual(errors, []);
  await context.close();
});

test("中斷連線時取消勾選：只中斷，不清除；按取消什麼都不做", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await setText(page, "筆記\n");
  await seed(page);
  let dialog = await disconnect(page);
  await dialog.locator(".btn", { hasText: "取消" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal((await calls(page)).some((c) => c.cmd === "ado_disconnect"), false);
  await page.click("#setting-ado-connect");
  dialog = page.locator("dialog.clear-data[open]");
  await dialog.locator('input[name="clear"]').uncheck();
  await dialog.locator(".btn-danger").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_disconnect"));
  await page.waitForTimeout(300);
  assert.deepEqual(await cleared(page), []);
  assert.ok((await stored(page)).includes("work-items-known"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("換了伺服器或帳號：啟動時清掉上一個連線存下的內容；同一個連線不清", async () => {
  // 上次是另一台伺服器。
  const { page, context, errors } = await open({ desktop: desktop() });
  await seed(page, "https://tfs/other|李大同");
  await page.reload();
  await page.locator(".cm-content").waitFor();
  await page.waitForFunction(() => localStorage.getItem("md-editor:data-owner") === "https://ado.test/c|王小明", null, { timeout: 15000 });
  await page.locator(".cm-content").waitFor();
  const keys = await stored(page);
  assert.equal(keys.includes("work-items-known"), false, "上一個連線的清單清掉了");
  assert.ok(keys.includes("assistant-chats"));
  // 再啟動一次：已經是同一個連線，不再清。
  await page.evaluate(() => localStorage.setItem("md-editor:work-items-known", "[]"));
  await page.reload();
  await page.locator(".cm-content").waitFor();
  await page.waitForTimeout(800);
  assert.ok((await stored(page)).includes("work-items-known"));
  assert.deepEqual(errors, []);
  await context.close();
});
