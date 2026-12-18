/**
 * 助理的「轉成工作項目草稿」（app/assistant-workitem.ts、workitem-draft.ts）：選一段文字執行動作，回答下面出現草稿卡片，
 * 按「建立工作項目…」在新分頁打開草稿（app/work-item-draft.ts），標題與內容已經填好；使用者按「建立」之前不會呼叫建立工作項目的原生指令。
 * 送給 AI 的只有選取的文字與固定的提示：沒有文件的其他部分、之前的對話、Azure DevOps 的任何資料。
 * 沒連線 Azure DevOps 時草稿照樣產生，按鈕變灰並說明；回答沒照格式時整段當內容、標題留空。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open, runCommand, setText } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\會議紀錄";
const SELECTED = "王小明：備份排程要改到凌晨，白天會拖慢 NAS。";
const DOC = `${SELECTED}\n\n這一段沒有選取，不應該送出。`;
const ANSWER = "# 把 NAS 備份排程改到凌晨\n\n## 背景\n\n- 白天備份會拖慢 NAS\n\n## 要做的事\n\n- 把排程改到凌晨兩點\n\n## 驗收條件\n\n- 白天不再執行備份\n";
/** Azure DevOps 這邊的資料：一個字都不應該出現在送給 AI 的內容裡。 */
const ADO = {
  ado_account: { url: "https://ado.test/c", name: "李大同" },
  ado_work_item_filters: { projects: ["Contoso"], kinds: ["Task", "Bug"] },
  ado_work_item_create: { id: 4321, kind: "Task", title: "把 NAS 備份排程改到凌晨", state: "New", webUrl: "https://ado.test/c/Contoso/_workitems/edit/4321" },
};
const ADO_WORDS = ["李大同", "Contoso", "ado.test", "Task", "Bug"];
const desktop = (extra = {}, settings = {}) => ({
  startup_target: { kind: "folder", path: ROOT, name: "會議紀錄" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT], ...settings }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-11", usd: 0, limit: 10 },
  ...extra,
});
const sends = async (page) => (await calls(page)).filter((c) => c.cmd === "assistant_send").map((c) => c.args);
const sent = (page, n) => page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "assistant_send").length === n, n);
const creates = async (page) => (await calls(page)).filter((c) => c.cmd === "ado_work_item_create");
async function reply(page, text) {
  const [{ id }] = (await sends(page)).slice(-1);
  await page.evaluate(
    ([id, text]) => {
      window.__fake.emit("assistant-run", { kind: "delta", id, text });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0.01, monthUsd: 0.01, stop: null });
    },
    [id, text],
  );
}
/** 打好文件、選取第一行。 */
async function selectFirstLine(page) {
  await setText(page, DOC);
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+End");
}
/** 從助理的「更多…」選單執行。 */
async function runFromPanel(page) {
  await page.keyboard.press("Control+Shift+L");
  const panel = page.locator("#assistant-panel");
  await panel.waitFor();
  await panel.locator("#assistant-write").click();
  await page.locator("#assistant-write-popover > button", { hasText: "轉成工作項目草稿" }).click();
  return panel;
}

test("選取文字 → 草稿 → 「建立工作項目…」在新分頁打開預填的草稿；按「建立」才建立；送給 AI 的只有選取的文字", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ADO) });
  await selectFirstLine(page);
  // 先問一題：之後的草稿不帶這段對話。
  await page.keyboard.press("Control+Shift+L");
  const panel = page.locator("#assistant-panel");
  const input = panel.locator("textarea");
  await input.waitFor();
  await input.fill("之前的問題");
  await input.press("Enter");
  await sent(page, 1);
  await reply(page, "之前的回答");
  await panel.locator(".assistant-redo").waitFor();

  await panel.locator("#assistant-plus").click();
  const plus = page.locator("#assistant-plus-popover");
  await plus.locator(":scope > button", { hasText: "寫作動作" }).hover();
  await page.locator("[popover]:popover-open button", { hasText: "轉成工作項目草稿" }).last().click();
  await sent(page, 2);

  // 送出的內容：一則訊息，選取的文字加上固定的提示；沒有文件其他部分、之前的對話、附件、上網查。
  const { request } = (await sends(page))[1];
  assert.equal(request.messages.length, 1);
  const [message] = request.messages;
  assert.deepEqual(Object.keys(message).sort(), ["content", "role"]);
  assert.ok(message.content.startsWith(`<selection>\n${SELECTED}\n</selection>\n\n請把這段內容`), message.content);
  assert.match(message.content, /第一行是「# 」加上標題/);
  assert.equal(message.content.split("\n\n").length, 2, "只有選取的文字和提示兩段");
  assert.doesNotMatch(message.content, /沒有選取|之前的/);
  assert.equal(request.webSearch, false);
  assert.deepEqual(request.webFetch, []);
  const all = JSON.stringify(request);
  for (const word of ADO_WORDS) assert.ok(!all.includes(word), `送給 AI 的內容裡不應該有「${word}」`);
  assert.match(await panel.locator(".assistant-user").last().textContent(), /只送出選取的 \d+ 個字/);

  await reply(page, ANSWER);
  const card = panel.locator(".assistant-workitem");
  await card.waitFor();
  assert.equal(await card.locator("h4").textContent(), "工作項目草稿");
  assert.match(await card.locator(".assistant-workitem-title").textContent(), /把 NAS 備份排程改到凌晨$/);
  assert.match(await card.locator(".assistant-actions small").textContent(), /按「建立」之前不會建立任何東西/);
  // 草稿照一般的回答顯示，可以複製、插入。
  const answer = panel.locator(".assistant-assistant").last();
  assert.equal(await answer.locator(".assistant-answer h1").textContent(), "把 NAS 備份排程改到凌晨");
  assert.deepEqual(await answer.locator(".assistant-tools > button").evaluateAll((l) => l.map((b) => b.textContent.trim())), ["複製", "插入", "加到最後", "重新產生"]);
  assert.deepEqual(await creates(page), [], "草稿產生後還沒有建立任何東西");

  const create = card.locator(".assistant-workitem-create");
  assert.equal(await create.isDisabled(), false);
  await create.click();
  const dialog = page.locator(".issue-body .wi-draft");
  await dialog.waitFor();
  assert.equal(await dialog.locator(".wi-draft-title").inputValue(), "把 NAS 備份排程改到凌晨");
  const body = await dialog.locator("textarea").inputValue();
  assert.ok(body.startsWith("## 背景\n\n- 白天備份會拖慢 NAS"), body);
  assert.match(body, /## 驗收條件\n\n- 白天不再執行備份$/);
  assert.doesNotMatch(body, /^# /m, "標題不重複放進內容");
  // 內容排版好顯示在草稿下面（像建好的工作項目），不是原始的 Markdown。
  assert.equal(await page.locator(".issue-body > h2", { hasText: "驗收條件" }).count(), 1);
  // 專案、類型由使用者選（表單自己向 Azure DevOps 讀）；到這裡還沒有建立。
  await page.waitForFunction(() => document.querySelector(".wi-draft select")?.value === "Contoso");
  assert.deepEqual(await creates(page), [], "打開草稿不會建立");
  assert.equal((await sends(page)).length, 2, "打開草稿不會再送東西給 AI");
  // 再按一次「建立工作項目…」：切回同一個草稿分頁，不會開第二個。
  await create.click();
  assert.equal(await page.locator(".wi-draft").count(), 1);

  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_create"));
  const [made] = await creates(page);
  const input2 = made.args.item;
  assert.equal(input2.title, "把 NAS 備份排程改到凌晨");
  assert.equal(input2.project, "Contoso");
  assert.match(input2.description, /<h2[^>]*>[\s\S]*?背景[\s\S]*?<\/h2>/);
  await page.waitForFunction(() => /已建立 Task 4321/.test(document.querySelector(".assistant-workitem .assistant-actions small")?.textContent ?? ""));
  assert.equal(await create.isDisabled(), true, "建立過了，不要讓人以為還要再按一次");
  // 草稿分頁換成建好的工作項目。
  await page.waitForFunction(() => !document.querySelector(".wi-draft"));
  assert.equal((await sends(page)).length, 2, "建立之後也沒有把 Azure DevOps 的結果送給 AI");
  assert.deepEqual(errors, []);
  await context.close();
});

test("編輯區右鍵選單、指令面板也有入口；沒選取時送目前的文件", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ADO) });
  await selectFirstLine(page);
  await page.locator(".cm-content .cm-line").first().click({ button: "right", position: { x: 30, y: 8 } });
  const menu = page.locator("#context-anchor-popover");
  // 在「助理」子選單裡（和改寫、翻譯同一組），第一層不另外佔一項。
  assert.equal(await menu.locator(":scope > button", { hasText: "轉成工作項目草稿" }).count(), 0);
  await menu.locator(":scope > button.has-submenu", { hasText: "助理" }).click();
  await menu.locator(".submenu:popover-open").getByText("轉成工作項目草稿", { exact: true }).click();
  await sent(page, 1);
  assert.ok((await sends(page))[0].request.messages[0].content.startsWith(`<selection>\n${SELECTED}\n</selection>`));
  await reply(page, ANSWER);
  await page.locator("#assistant-panel .assistant-workitem").waitFor();

  // 沒有選取：送目前的文件（放在訊息裡，不是可以標出處的區塊），一樣只有一則訊息。
  await page.locator(".cm-content").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Control+Home");
  await runCommand(page, "助理：轉成工作項目草稿");
  await sent(page, 2);
  const { request } = (await sends(page))[1];
  assert.equal(request.messages.length, 1);
  assert.deepEqual(Object.keys(request.messages[0]).sort(), ["content", "role"]);
  assert.match(request.messages[0].content, /^<document name="[^"]*">\n王小明：備份排程[\s\S]*不應該送出。\n<\/document>\n\n請把這段內容/);
  for (const word of ADO_WORDS) assert.ok(!JSON.stringify(request).includes(word), word);
  assert.match(await page.locator("#assistant-panel .assistant-user").last().textContent(), /只送出「.+」的內容/);
  assert.deepEqual(await creates(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("沒有連線 Azure DevOps：草稿照樣產生，「建立工作項目…」變灰並說明", async () => {
  const { page, context, errors } = await open({ desktop: desktop() });
  await selectFirstLine(page);
  const panel = await runFromPanel(page);
  await sent(page, 1);
  await reply(page, ANSWER);
  const card = panel.locator(".assistant-workitem");
  await card.waitFor();
  assert.match(await card.locator(".assistant-workitem-title").textContent(), /把 NAS 備份排程改到凌晨$/);
  const create = card.locator(".assistant-workitem-create");
  assert.equal(await create.isDisabled(), true);
  assert.match(await create.getAttribute("title"), /連線 Azure DevOps 之後才能建立/);
  assert.match(await card.locator(".assistant-actions small").textContent(), /還沒連線 Azure DevOps.*草稿可以先複製或插入文件/);
  // 草稿可以插入文件。
  await page.locator(".cm-content").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Control+End");
  await panel.locator(".assistant-assistant .assistant-tools > button", { hasText: "加到最後" }).click();
  await page.waitForFunction(() => document.querySelector(".cm-content").textContent.includes("驗收條件"));
  assert.equal(await page.locator(".wi-draft").count(), 0);
  assert.deepEqual(await creates(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("回答沒照格式：整段放進內容，標題留空讓使用者填；沒填標題不會建立", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ADO) });
  await selectFirstLine(page);
  const panel = await runFromPanel(page);
  await sent(page, 1);
  const loose = "好的，整理如下：\n\n- 把備份排程改到凌晨兩點\n- 白天不再執行備份";
  await reply(page, loose);
  const card = panel.locator(".assistant-workitem");
  await card.waitFor();
  assert.match(await card.locator(".assistant-workitem-title").textContent(), /回答裡找不到標題.*標題請在表單裡自己填/);
  await card.locator(".assistant-workitem-create").click();
  const dialog = page.locator(".issue-body .wi-draft");
  await dialog.waitFor();
  assert.equal(await dialog.locator(".wi-draft-title").inputValue(), "");
  assert.equal(await dialog.locator("textarea").inputValue(), loose);
  await page.waitForFunction(() => !document.querySelector(".wi-draft button[type=submit]").disabled);
  await dialog.getByRole("button", { name: "建立", exact: true }).click();
  await dialog.locator(".wi-create-error:not([hidden])").waitFor();
  assert.equal(await dialog.locator(".wi-create-error").textContent(), "請輸入標題。");
  assert.deepEqual(await creates(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("不能送時不送出：專案還沒允許、沒有東西可以轉", async () => {
  const { page, context, errors } = await open({ desktop: desktop(ADO, { assistantProjects: [] }) });
  await selectFirstLine(page);
  await runCommand(page, "助理：轉成工作項目草稿");
  const panel = page.locator("#assistant-panel");
  await panel.waitFor();
  await panel.locator(".assistant-notice:not([hidden])").waitFor();
  assert.match(await panel.locator(".assistant-notice").textContent(), /「會議紀錄」還沒允許使用 AI/);
  await page.waitForTimeout(300);
  assert.equal((await sends(page)).length, 0);

  // 允許之後，空白的文件沒有東西可以轉：提示，不送出。
  await panel.locator(".assistant-notice").getByRole("button", { name: "允許這個專案使用 AI" }).click();
  await page.waitForFunction(() => document.querySelector(".assistant-notice")?.hidden);
  await setText(page, "");
  await runCommand(page, "助理：轉成工作項目草稿");
  await page.locator(".toast", { hasText: "請先選取要轉成工作項目的文字" }).waitFor();
  assert.equal((await sends(page)).length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});
