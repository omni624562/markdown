/**
 * 助理的輸入框（app/assistant-composer.ts）：下緣只有「＋」與送出；沒打開的選項不佔位置；
 * 釘選的動作一直排在輸入框上方（動作列），還沒開始對話時多一行提示。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\旅遊";
const desktop = {
  startup_target: { kind: "folder", path: ROOT, name: "旅遊" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT], claudeWebSearch: true }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0, limit: 10 },
};

test("助理輸入框：下緣只有「＋」與送出；動作列一直在、提示在對話還是空的時候顯示；「＋」選單有附加、估算、開關與寫作動作", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("# 行程\n");
  await page.keyboard.press("Control+Shift+L");
  const panel = page.locator("#assistant-panel");
  await panel.locator("textarea").waitFor();
  assert.deepEqual(await panel.locator(".assistant-quick button:visible").evaluateAll((bs) => bs.map((b) => b.className)), [
    "assistant-plus",
    "btn icon-only btn-primary assistant-send",
  ]);
  // 目前的文件是預設打開的；上網查、深入思考沒打開，不佔位置。
  assert.deepEqual(await panel.locator(".assistant-chip").allTextContents(), ["行程"]);
  assert.deepEqual(await panel.locator(".assistant-row button:not(.assistant-row-caret)").allTextContents(), ["摘要", "改寫", "翻譯", "審稿", "更多…"]);

  await panel.locator("#assistant-plus").click();
  const menu = page.locator("#assistant-plus-popover");
  // 選單打開時才填項目：等第一項出現再讀。
  await menu.getByRole("menuitem", { name: "圖片或 PDF…" }).waitFor();
  const items = await menu.getByRole("menuitem").allTextContents();
  assert.ok(items.some((s) => s.includes("圖片或 PDF")), items.join("|"));
  assert.ok(items.some((s) => s.includes("比較兩份文件")), items.join("|"));
  // 後面是寫作動作子選單裡的分區（改文字、整理、產出）。
  assert.deepEqual((await menu.locator(".menu-head").allTextContents()).slice(0, 5), ["附加", "這一題要送", "改文字", "整理", "產出"]);
  assert.ok(!items.some((s) => s.includes("估算")), "估計的費用在送出鈕旁邊，不在選單裡");
  assert.ok(items.some((s) => s.includes("寫作動作")), items.join("|"));
  const toggles = menu.getByRole("menuitemcheckbox");
  assert.deepEqual(await toggles.allTextContents(), ["目前的文件", "上網查", "問整個專案", "深入思考"]);
  assert.equal(await menu.getByRole("menuitemcheckbox", { name: "目前的文件" }).getAttribute("aria-checked"), "true");
  // 關掉目前的文件：標籤跟著拿掉；選單不關，打勾跟著換，可以接著打開回來。
  const doc = menu.getByRole("menuitemcheckbox", { name: "目前的文件" });
  await doc.click();
  assert.equal(await panel.locator(".assistant-chip").count(), 0);
  assert.ok(await menu.isVisible(), "按開關不關掉選單");
  assert.equal(await doc.getAttribute("aria-checked"), "false");
  await doc.click();
  await panel.locator(".assistant-chip", { hasText: "行程" }).waitFor();
  assert.equal(await doc.getAttribute("aria-checked"), "true");
  // 按 Esc 關掉。
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });

  // 送出後對話開始：提示收起來，動作列還在。
  const hint = panel.locator(".assistant-suggest");
  assert.ok(await hint.isVisible());
  await panel.locator("textarea").fill("這個行程順嗎？");
  await panel.locator("textarea").press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  assert.equal(await hint.isVisible(), false);
  assert.ok(await panel.locator(".assistant-row").isVisible());
  // 新對話：提示又出現。
  await panel.getByRole("button", { name: "新對話" }).click();
  await hint.waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("動作列：選單裡按 📌 就排到輸入框上方（照釘的順序），再按一次拿掉；記在設定裡", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("# 行程\n");
  await page.keyboard.press("Control+Shift+L");
  const panel = page.locator("#assistant-panel");
  await panel.locator("textarea").waitFor();
  const row = () => panel.locator(".assistant-row-list button:not(.assistant-row-caret)").allTextContents();

  await panel.locator("#assistant-write").click();
  const menu = page.locator("#assistant-write-popover");
  const pin = (name) => menu.locator(":scope > button", { hasText: name }).locator(".menu-action");
  await pin("轉成流程圖").waitFor({ state: "attached" });
  // 沒釘的滑鼠移上去才出現；釘了的一直看得到。
  assert.equal(await pin("轉成流程圖").getAttribute("aria-pressed"), "false");
  assert.equal(await pin("摘要").getAttribute("aria-pressed"), "true");
  await menu.locator(":scope > button", { hasText: "轉成流程圖" }).hover();
  await pin("轉成流程圖").click();
  // 按 📌 不會執行動作，選單也不會關。
  assert.equal(await pin("轉成流程圖").getAttribute("aria-pressed"), "true");
  assert.ok(await menu.isVisible());
  await menu.locator(":scope > button", { hasText: "摘要" }).hover();
  await pin("摘要").click();
  await page.keyboard.press("Escape");
  assert.deepEqual(await row(), ["改寫", "翻譯", "審稿", "轉成流程圖"]);
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "assistant_send"))).length, 0);
  const saved = await page.evaluate(() => {
    const c = window.__fake.calls.filter((x) => x.cmd === "save_settings").at(-1);
    return JSON.parse(c.args.json).assistantPinned;
  });
  assert.deepEqual(saved, ["rewrite", "translate", "review", "diagram"]);

  // 「＋」的寫作動作是同一份清單、同一個釘選狀態。
  await panel.locator("#assistant-plus").click();
  await page.locator("#assistant-plus-popover").getByRole("menuitem", { name: "寫作動作" }).click();
  const sub = page.locator(".menu", { hasText: "轉成流程圖" }).last();
  assert.equal(await sub.locator("button", { hasText: "轉成流程圖" }).locator(".menu-action").getAttribute("aria-pressed"), "true");
  assert.deepEqual(errors, []);
  await context.close();
});

test("回答進行中，送出鈕變成「停止」而且一直可以按：按了就取消這次回答", async () => {
  const { page, context, errors } = await open({ desktop });
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("# 行程\n");
  await page.keyboard.press("Control+Shift+L");
  const panel = page.locator("#assistant-panel");
  const input = panel.locator("textarea");
  await input.waitFor();
  await input.fill("這份文件在講什麼？");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const send = panel.locator(".assistant-send");
  assert.equal(await send.getAttribute("aria-label"), "停止");
  // 選取一變（送出後清空輸入框就會），0.2 秒後重畫提示；以前這一步把「停止」停用了（看起來還是可以按）。
  await page.evaluate(() => document.dispatchEvent(new Event("selectionchange")));
  await page.waitForTimeout(500);
  assert.equal(await send.isDisabled(), false, "回答進行中「停止」可以按");
  await send.click();
  const id = (await calls(page)).find((c) => c.cmd === "assistant_send").args.id;
  assert.deepEqual((await calls(page)).filter((c) => c.cmd === "assistant_cancel").map((c) => c.args), [{ id }]);
  await panel.locator(".assistant-msg, .assistant-bubble", { hasText: "已停止" }).first().waitFor();
  // 停下來之後變回送出。
  assert.equal(await send.getAttribute("aria-label"), "送出（Enter）");
  assert.deepEqual(errors, []);
  await context.close();
});
