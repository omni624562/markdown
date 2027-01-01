/**
 * 助理用 Claude 時，專案資料夾以外的檔案（從「開啟檔案」打開的）不會自動送出：按了「附上專案外的…」、
 * 或在動作的對話框答應了才送；地端模型照舊（內容留在公司裡）。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\個人筆記";
const OUTSIDE = { path: "D:\\資料\\合約草稿.md", name: "合約草稿.md", text: "# 合約\n\n付款期限三十天。\n", encoding: "utf-8" };
const INSIDE = { path: `${ROOT}\\週報.md`, name: "週報.md", text: "# 週報\n\n本週完成登入頁。\n", encoding: "utf-8" };
const LOCAL = { localModelEnabled: true, localModelUrl: "http://llm.test:8000/v1", localModelName: "gemma" };
const CLAUDE = { claudeApiEnabled: true };
const desktop = (settings, file) => ({
  load_settings: JSON.stringify({ assistantProjects: [ROOT], assistantConfirmed: [ROOT], ...settings }),
  startup_target: { kind: "folder", path: ROOT, name: "個人筆記" },
  list_dir: [[]],
  scan_docs: [[]],
  list_files: [[]],
  open_file: file,
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0.42, limit: 10 },
});

async function start(settings, file) {
  const s = await open({ desktop: desktop(settings, file) });
  await s.page.waitForFunction(() => document.querySelector("#folder-name").textContent === "個人筆記");
  await s.page.keyboard.press("Control+O");
  await s.page.waitForFunction((n) => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === n, file.name);
  await s.page.keyboard.press("Control+Shift+L");
  await s.page.locator("#assistant-panel textarea:not(:disabled)").waitFor();
  return s;
}
async function ask(page, text) {
  await page.locator("#assistant-panel textarea").fill(text);
  await page.locator("#assistant-panel textarea").press("Enter");
}
async function request(page, cmd, n = 1) {
  await page.waitForFunction(([cmd, n]) => window.__fake.calls.filter((c) => c.cmd === cmd).length === n, [cmd, n]);
  return JSON.stringify((await calls(page)).filter((c) => c.cmd === cmd).at(-1).args.request);
}
const answer = (page, cmd) =>
  page.evaluate((cmd) => {
    const { id } = window.__fake.calls.filter((c) => c.cmd === cmd).at(-1).args;
    window.__fake.emit("assistant-run", { kind: "delta", id, text: "好的。" });
    window.__fake.emit("assistant-run", { kind: "done", id, usd: 0.01, monthUsd: 0.43, stop: null });
  }, cmd);

test("專案外的檔案：直接問時不附上文件與選取的文字；按「附上」之後才送，之後接著問也帶著", async () => {
  const { page, context, errors } = await start(CLAUDE, OUTSIDE);
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+A");
  const add = page.locator("#assistant-panel .assistant-chip-outside");
  await add.waitFor();
  assert.equal(await add.textContent(), "附上專案外的「合約草稿.md」");
  assert.equal(await page.locator("#assistant-panel .assistant-chip", { hasText: "選取" }).count(), 0);
  await ask(page, "三十天是工作天嗎？");
  assert.doesNotMatch(await request(page, "assistant_send"), /付款期限/);
  await answer(page, "assistant_send");

  await add.click();
  await page.locator("#assistant-panel .assistant-chip:has(.assistant-chip-x)", { hasText: "合約草稿.md" }).waitFor();
  await ask(page, "再看一次");
  assert.match(await request(page, "assistant_send", 2), /付款期限/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("動作要處理專案外的檔案：先問一次，取消就不送；答應後同一份文件不再問", async () => {
  const { page, context, errors } = await start(CLAUDE, OUTSIDE);
  const run = () => page.locator("#assistant-panel .assistant-row button", { hasText: "摘要" }).click();
  const dialog = page.locator("dialog.choice[open]");
  await run();
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /要把專案外的文件送給 Claude 嗎？.*「合約草稿\.md」不在允許 AI 的專案資料夾裡/);
  await dialog.getByRole("button", { name: "取消" }).click();
  await page.waitForTimeout(100);
  assert.equal((await calls(page)).filter((c) => c.cmd === "assistant_send").length, 0);
  await run();
  await dialog.getByRole("button", { name: "送出" }).click();
  assert.match(await request(page, "assistant_send"), /付款期限/);
  await answer(page, "assistant_send");
  await run();
  assert.match(await request(page, "assistant_send", 2), /付款期限/);
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("專案裡的檔案、地端模型：照舊附上，不多問", async () => {
  for (const [settings, file, cmd, text] of [
    [CLAUDE, INSIDE, "assistant_send", /完成登入頁/],
    [LOCAL, OUTSIDE, "local_model_send", /付款期限/],
  ]) {
    const { page, context, errors } = await start(settings, file);
    await page.locator("#assistant-panel .assistant-chip", { hasText: file.name }).waitFor();
    assert.equal(await page.locator("#assistant-panel .assistant-chip-outside").count(), 0);
    await ask(page, "重點是什麼？");
    assert.match(await request(page, cmd), text);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
