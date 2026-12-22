/**
 * 助理的回答放進工作項目（app/assistant-put.ts、app/work-item-edit.ts）：中間開著工作項目時，回答下面的「插入」「加到最後」
 * 換成「放進工作項目 ▾」，列出說明、驗收條件、留言；游標移到選項上那個區塊框起來；選了打開那個區塊的編輯、
 * 回答加在最後，按「儲存」才寫回。回答裡有說明、驗收條件好幾段時只放那個區塊的那一段。也可以把按鈕拖到區塊上。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const ITEM = {
  id: 42,
  title: "客服值班輪值",
  state: "New",
  kind: "User Story",
  project: "產品",
  assignedTo: null,
  changed: "2026-12-18T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "李大同",
  area: "產品",
  iteration: "產品\\Sprint 49",
  tags: [],
  description: "<ul><li>值班時段內有固定的人看監控。</li></ul>",
  details: null,
  rev: 1,
  relations: [],
  attachments: [],
  comments: [],
};
async function askQuestion(page) {
  const input = page.locator("#assistant-panel textarea");
  await input.fill("說明值班的目的");
  await input.press("Enter");
}

const ANSWER = "**值班的目的**\n\n1. 即時處理：出錯時第一時間處理。\n2. 單一窗口：其他團隊知道該找誰。";

async function setup(ask = askQuestion, answerText = ANSWER) {
  const opened = await open({
    viewport: { width: 1400, height: 900 },
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品" },
      list_dir: { $by: "path", values: { [ROOT]: [] } },
      list_files: [[]],
      scan_docs: [[]],
      load_settings: JSON.stringify({
        assistantProjects: [ROOT],
        assistantConfirmed: [ROOT],
        localModelEnabled: true,
        localModelUrl: "http://llm.test:8000/v1",
        localModelName: "gemma",
        localModelAdo: true,
      }),
      assistant_key_status: true,
      assistant_usage: { month: "2026-12", usd: 0, limit: 10 },
      local_model_key_status: false,
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: { $by: "id", values: { 42: ITEM } },
      ado_work_item_update: { ...ITEM, rev: 2 },
    },
  });
  const { page } = opened;
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ado-hero h1"));
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").waitFor();
  await ask(page);
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  await page.evaluate((text) => {
    const call = window.__fake.calls.find((c) => c.cmd === "local_model_send");
    window.__fake.emit("assistant-run", { kind: "delta", id: call.args.id, text });
    window.__fake.emit("assistant-run", { kind: "done", id: call.args.id, usd: 0, monthUsd: 0, stop: null, local: true });
  }, answerText);
  const answer = page.locator("#assistant-panel .assistant-assistant").last();
  await answer.locator(".assistant-tools .assistant-put").waitFor();
  return { ...opened, answer };
}

test("開著工作項目：「放進工作項目 ▾」代替「插入」；選「加到說明最後」打開編輯、放進去，按儲存才寫回", async () => {
  const { page, context, errors, answer } = await setup();
  const tools = answer.locator(":scope > .assistant-tools");
  assert.equal(await tools.getByRole("button", { name: "插入到游標處" }).isVisible(), false);
  assert.equal(await tools.getByRole("button", { name: "加到文件最後" }).isVisible(), false);
  await tools.locator(".assistant-put").click();
  const menu = page.locator(".assistant-put + * , [id^='assistant-put-'][id$='-popover']").last();
  await menu.getByRole("menuitem").first().waitFor();
  const labels = await menu.getByRole("menuitem").allTextContents();
  assert.deepEqual(labels, ["加到「工作項目說明」最後", "取代「工作項目說明」", "填入「驗收條件」（現在是空的）", "當成留言"]);
  // 游標移到選項上：那個區塊框起來。
  await menu.getByRole("menuitem", { name: "填入「驗收條件」（現在是空的）" }).hover();
  assert.equal(await page.locator('.ado-sec[data-kind="details"]').evaluate((s) => s.classList.contains("answer-target")), true);
  await menu.getByRole("menuitem", { name: "加到「工作項目說明」最後" }).click();
  assert.equal(await page.locator(".ado-sec.answer-target").count(), 0);
  const editor = page.locator('.ado-sec[data-kind="desc"] .ado-edit');
  await editor.waitFor();
  await page.waitForFunction(() => document.querySelector('.ado-sec[data-kind="desc"] .cm-content')?.textContent.includes("即時處理"));
  // 和自己打的字一樣，不另外標顏色。
  assert.equal(await page.locator(".cm-answer-added, .ado-edit-note.from-assistant").count(), 0);
  const text = await editor.locator(".cm-content").textContent();
  assert.match(text, /值班時段內有固定的人看監控。.*值班的目的/s);
  // 還沒儲存：沒有寫回。
  assert.equal((await calls(page)).filter((c) => c.cmd === "ado_work_item_update").length, 0);
  await editor.getByRole("button", { name: "儲存" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const [update] = (await calls(page)).filter((c) => c.cmd === "ado_work_item_update");
  assert.match(JSON.stringify(update.args), /值班時段內有固定的人看監控.*即時處理/s);
  assert.deepEqual(errors, []);
  await context.close();
});

test("把「放進工作項目」拖到驗收條件上：打開編輯、放進去；回到文件時換回「插入」", async () => {
  const { page, context, errors, answer } = await setup();
  const put = answer.locator(":scope > .assistant-tools .assistant-put");
  await put.dragTo(page.locator('.ado-sec[data-kind="details"]'));
  const editor = page.locator('.ado-sec[data-kind="details"] .ado-edit');
  await editor.waitFor();
  await page.waitForFunction(() => document.querySelector('.ado-sec[data-kind="details"] .cm-content')?.textContent.includes("單一窗口"));
  // 回到文件：工作項目不在中間了，「插入」回來。
  await page.getByRole("button", { name: "回到文件" }).click();
  await page.waitForFunction(() => !document.querySelector(".ado-hero")?.getClientRects().length);
  await answer.hover();
  await answer.locator(":scope > .assistant-tools").getByRole("button", { name: "插入到游標處" }).waitFor();
  assert.equal(await put.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("寫作動作「寫驗收條件」：回答下面直接寫「放進「驗收條件」」，選單裡驗收條件排第一個", async () => {
  const criteria = "- 值班表公布在團隊頁面，每個時段都有一位負責人。\n- 監控告警在 5 分鐘內有人回應。";
  const write = async (page) => {
    await page.locator("#assistant-plus").click();
    await page.locator("#assistant-plus-popover").getByRole("menuitem", { name: "寫作動作" }).click();
    const sub = page.locator(".menu", { hasText: "寫驗收條件" }).last();
    // 產出區有「寫工作項目說明」「寫驗收條件」。
    await sub.locator("button", { hasText: "寫工作項目說明" }).waitFor();
    await sub.locator("button", { hasText: "寫驗收條件" }).first().click();
  };
  const { page, context, errors, answer } = await setup(write, criteria);
  const sent = JSON.stringify((await calls(page)).find((c) => c.cmd === "local_model_send").args);
  assert.match(sent, /驗收條件/);
  const put = answer.locator(":scope > .assistant-tools .assistant-put");
  assert.equal((await put.textContent()).trim(), "放進「驗收條件」");
  await put.click();
  const menu = page.locator("[id^='assistant-put-'][id$='-popover']").last();
  await menu.getByRole("menuitem").first().waitFor();
  const labels = await menu.getByRole("menuitem").allTextContents();
  assert.deepEqual(labels, ["填入「驗收條件」（現在是空的）", "加到「工作項目說明」最後", "取代「工作項目說明」", "當成留言"]);
  await menu.getByRole("menuitem").first().click();
  await page.waitForFunction(() => document.querySelector('.ado-sec[data-kind="details"] .cm-content')?.textContent.includes("5 分鐘內"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("回答裡有說明和驗收條件：填入驗收條件只放那一段；選取回答拖到打開的編輯框，保留條列、只放一次", async () => {
  const both = "### 要做的事\n- 排值班表\n  - 每週一更新\n\n### 驗收條件\n- 每個時段都有一位負責人。\n- 告警 5 分鐘內有人回應。";
  const { page, context, errors, answer } = await setup(askQuestion, both);
  const put = answer.locator(":scope > .assistant-tools .assistant-put");
  await put.click();
  const menu = page.locator("[id^='assistant-put-'][id$='-popover']").last();
  await menu.getByRole("menuitem").first().waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), [
    "加到「工作項目說明」最後：只放回答裡的「工作項目說明」",
    "取代「工作項目說明」：只放回答裡的「工作項目說明」",
    "填入「驗收條件」（現在是空的）：只放回答裡的「驗收條件」",
    "當成留言",
  ]);
  await menu.getByRole("menuitem", { name: /填入「驗收條件」/ }).click();
  const details = page.locator('.ado-sec[data-kind="details"] .cm-content');
  await page.waitForFunction(() => document.querySelector('.ado-sec[data-kind="details"] .cm-content')?.textContent.includes("5 分鐘內"));
  // 比較編輯器裡的文字本身（畫面上「- 」會畫成「•」、「### 」會藏起來）。
  const lines = (c) => {
    const tile = c.cmView ?? c.cmTile;
    return (tile?.view ?? tile?.root?.view).state.doc.toString();
  };
  const criteria = await details.evaluate(lines);
  assert.equal(criteria, "- 每個時段都有一位負責人。\n- 告警 5 分鐘內有人回應。");

  // 選取回答的「要做的事」那一段（標題加多層條列），拖到已經打開的說明編輯框上。
  await page.locator('.ado-sec[data-kind="desc"]').getByRole("button", { name: "編輯" }).click();
  const desc = page.locator('.ado-sec[data-kind="desc"] .cm-content');
  await desc.waitFor();
  await page.evaluate(() => {
    const body = document.querySelector("#assistant-panel .assistant-assistant:last-of-type .assistant-text, #assistant-panel .assistant-assistant:last-of-type .markdown-body") ?? document.querySelector("#assistant-panel .assistant-assistant:last-of-type");
    const h = [...body.querySelectorAll("h3")].find((e) => e.textContent.includes("要做的事"));
    const list = h.nextElementSibling;
    const range = document.createRange();
    range.setStartBefore(h);
    range.setEndAfter(list);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const dt = new DataTransfer();
    dt.setData("text/plain", getSelection().toString());
    h.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    const target = document.querySelector('.ado-sec[data-kind="desc"] .cm-content');
    const r = target.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: r.top + 5 };
    target.dispatchEvent(new DragEvent("dragover", at));
    target.dispatchEvent(new DragEvent("drop", at));
    h.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
  });
  await page.waitForFunction(() => document.querySelector('.ado-sec[data-kind="desc"] .cm-content')?.textContent.includes("每週一更新"));
  const text = await desc.evaluate(lines);
  assert.match(text, /### 要做的事\n\n- 排值班表\n {2,4}- 每週一更新/);
  assert.equal(text.split("每週一更新").length - 1, 1);
  assert.deepEqual(errors, []);
  await context.close();
});
