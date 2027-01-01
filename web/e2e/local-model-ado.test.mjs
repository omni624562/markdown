/**
 * 地端模型讀 Azure DevOps 的內容：設定「可以讀 Azure DevOps 的內容」打開時，正在看的工作項目可以問地端模型；
 * 沒打開時助理上方說明原因、可以直接打開設定；Claude API 一律不送。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const LOCAL = { localModelEnabled: true, localModelUrl: "http://llm.test:8000/v1", localModelName: "gemma" };
const item = {
  id: 42,
  title: "登入控制器的語系代碼正規化",
  state: "Active",
  kind: "Task",
  project: "產品",
  assignedTo: "王小明",
  changed: "2026-10-30T00:00:00Z",
  priority: 2,
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "李大同",
  area: "產品",
  iteration: "產品\\Sprint 12",
  tags: [],
  description: "<p>前端可能送出不同格式的語系代碼，需要先正規化再往後送。</p>",
  details: null,
  rev: 1,
  relations: [],
  attachments: [],
  comments: [],
};
const desktop = (settings) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品" },
  list_dir: { $by: "path", values: { [ROOT]: [] } },
  list_files: [[]],
  scan_docs: [[]],
  load_settings: JSON.stringify({ assistantProjects: [ROOT], assistantConfirmed: [ROOT], ...settings }),
  assistant_key_status: true,
  assistant_usage: { month: "2026-12", usd: 1.5, limit: 10 },
  local_model_key_status: false,
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_item: { $by: "id", values: { 42: item } },
});

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ado-hero h1"));
}

const sent = (page, cmd) => page.evaluate((cmd) => window.__fake.calls.filter((c) => c.cmd === cmd), cmd);

async function askAboutItem(settings) {
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: desktop(settings) });
  await openItem(page);
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor({ state: "attached" });
  if (await input.isEnabled()) {
    await input.fill("這個工作項目要做什麼？");
    await input.press("Enter");
  }
  return { page, context, errors };
}

test("允許之後：正在看的工作項目可以問地端模型，送出的內容是工作項目的文字", async () => {
  const { page, context, errors } = await askAboutItem({ ...LOCAL, localModelAdo: true });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  const [call] = await sent(page, "local_model_send");
  assert.match(JSON.stringify(call.args.request), /語系代碼，需要先正規化/);
  assert.equal((await sent(page, "assistant_send")).length, 0);
  // 最下面的說明寫送到地端模型，不是 Anthropic。
  assert.match(await page.locator("#assistant-panel .assistant-note").textContent(), /送到地端模型/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("還沒允許：不送，說明原因並可以打開地端模型的設定", async () => {
  const { page, context, errors } = await askAboutItem(LOCAL);
  const notice = page.locator("#assistant-panel .assistant-notice", { hasText: "地端模型還沒允許讀 Azure DevOps 的內容" });
  await notice.waitFor();
  assert.equal(await page.locator("#assistant-panel textarea").isDisabled(), true);
  assert.equal((await sent(page, "local_model_send")).length, 0);
  await notice.getByRole("button", { name: "打開設定" }).click();
  await page.locator('dialog[open] [data-key="localModelAdo"]').waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("Claude API：允許地端讀的設定打開了也不送", async () => {
  const { page, context, errors } = await askAboutItem({ claudeApiEnabled: true, localModelAdo: true });
  await page.locator("#assistant-panel .assistant-notice", { hasText: "Azure DevOps 的內容不會送給 Claude API" }).waitFor();
  assert.equal((await sent(page, "assistant_send")).length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("問題裡提到工作項目編號：先讀那一張，和問題一起送給地端模型", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: desktop({ ...LOCAL, localModelAdo: true }) });
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  await input.fill("#42 這張單子要做什麼？");
  await page.locator("#assistant-panel .assistant-chip", { hasText: "讀工作項目 #42" }).waitFor();
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  const [call] = await sent(page, "local_model_send");
  assert.match(JSON.stringify(call.args.request), /語系代碼，需要先正規化/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("問題裡提到工作項目編號、還沒允許讀 Azure DevOps：提示可以去設定，不讀", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: desktop(LOCAL) });
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  await input.fill("#42 這張單子要做什麼？");
  await page.locator("#assistant-panel .assistant-chip-add", { hasText: "讀工作項目要先在設定允許" }).waitFor();
  assert.equal((await sent(page, "ado_work_item")).length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("正在看工作項目：選取的文字可以用「翻譯」等動作，結果顯示在助理裡；「建議連結和標籤」不列出來", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: desktop({ ...LOCAL, localModelAdo: true }) });
  await openItem(page);
  await page.keyboard.press("Control+Shift+L");
  await page.locator("#assistant-panel textarea").waitFor();
  // 選取工作項目說明裡的一段。
  await page.evaluate(() => {
    const p = [...document.querySelectorAll(".issue-body p")].find((el) => el.textContent.includes("語系代碼，需要先正規化"));
    const range = document.createRange();
    range.selectNodeContents(p);
    const s = document.getSelection();
    s.removeAllRanges();
    s.addRange(range);
  });
  await page.locator("#assistant-panel .assistant-chip", { hasText: "選取" }).waitFor();
  await page.locator("#assistant-plus").click();
  await page.locator(".menu-item, [role=menuitem]", { hasText: "寫作動作" }).first().click();
  const items = await page.locator("[role=menuitem]").allTextContents();
  assert.ok(items.some((t) => t.includes("翻譯")), items.join());
  assert.ok(!items.some((t) => t.includes("建議連結和標籤")), items.join());
  // 翻譯是子選單：選語言。
  await page.locator("[role=menuitem]", { hasText: "翻譯" }).click();
  await page.getByRole("menuitemradio", { name: "繁體中文" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  const [call] = await sent(page, "local_model_send");
  assert.match(JSON.stringify(call.args.request), /<selection>[^<]*語系代碼，需要先正規化/);
  assert.match(JSON.stringify(call.args.request), /請把選取的文字翻成台灣用語的繁體中文/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("正在看工作項目：選取文字時浮出「✦ 助理」，和編輯區同一組動作；取消選取就收起來", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: desktop({ ...LOCAL, localModelAdo: true }) });
  await openItem(page);
  const para = page.locator(".issue-body p", { hasText: "語系代碼，需要先正規化" });
  await para.waitFor();
  const bar = page.locator(".view-selection-bar");
  // 三連擊選取整段：放開滑鼠後才出現，在選取範圍上方。
  await para.click({ clickCount: 3 });
  await bar.waitFor();
  const [b, p] = await Promise.all([bar.boundingBox(), para.boundingBox()]);
  assert.ok(b.y + b.height <= p.y + 1, `按鈕在選取範圍上方：${b.y + b.height} / ${p.y}`);
  await page.locator("#view-selection-assistant").click();
  const menu = page.locator("#view-selection-assistant-popover");
  await menu.waitFor();
  const items = await menu.locator(":scope > button").allTextContents();
  assert.deepEqual(items.slice(0, 4), ["改寫", "翻譯", "精簡", "改成條列"]);
  await menu.getByRole("menuitem", { name: "翻譯" }).click();
  await page.locator(".submenu:popover-open").getByRole("menuitemradio", { name: "英文", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  const [call] = await sent(page, "local_model_send");
  assert.match(JSON.stringify(call.args.request), /<selection>[^<]*語系代碼，需要先正規化/);
  assert.match(JSON.stringify(call.args.request), /請把選取的文字翻成英文/);
  // 助理打開了，回答在助理面板；點一下別的地方取消選取，按鈕收起來。
  await page.locator("#assistant-panel").waitFor();
  await para.click();
  await bar.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目不能送給助理（雲端的 Claude）：選取文字時不浮出「✦ 助理」", async () => {
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: desktop({ ...LOCAL, localModelAdo: true, assistantProvider: "claude", claudeApiEnabled: true }) });
  await openItem(page);
  const para = page.locator(".issue-body p", { hasText: "語系代碼，需要先正規化" });
  await para.click({ clickCount: 3 });
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".view-selection-bar:visible").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("助理開著時切到工作項目分頁：不用把分頁拖進來，讀好之後「目前的文件」就換成那張工作項目", async () => {
  const d = desktop({ ...LOCAL, localModelAdo: true });
  // 伺服器慢一點：讀好的時候早就沒有選取範圍的變化了。
  d.ado_work_item = { $delay: 1000, value: item };
  const { page, context, errors } = await open({ viewport: { width: 1400, height: 900 }, desktop: d });
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  await openItem(page);
  // 滑鼠沒有移進助理（以前要移進去才會更新）。
  await page.waitForFunction(() => document.querySelector("#assistant-panel .assistant-chip")?.textContent === "登入控制器的語系代碼正規化");
  assert.equal(await input.isEnabled(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("問過地端模型之後換成 Claude 接著問：之前的回答不送給 Claude，也說清楚", async () => {
  const { page, context, errors } = await open({
    viewport: { width: 1400, height: 900 },
    desktop: desktop({ ...LOCAL, localModelAdo: true, claudeApiEnabled: true, assistantProvider: "local" }),
  });
  await page.keyboard.press("Control+Shift+L");
  const input = page.locator("#assistant-panel textarea");
  await input.waitFor();
  await input.fill("#42 在做什麼？");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  await page.evaluate(() => {
    const id = __fake.calls.find((c) => c.cmd === "local_model_send").args.id;
    __fake.emit("assistant-run", { kind: "delta", id, text: "語系代碼要先正規化" });
    __fake.emit("assistant-run", { kind: "done", id, usd: 0, monthUsd: 0, stop: null, local: true });
  });
  await page.locator("#assistant-panel .assistant-redo").waitFor();
  await page.locator("#assistant-panel button[title^='模型：']").click();
  await page.locator(":popover-open button", { hasText: /Haiku|Sonnet|Opus/ }).first().click();
  await input.fill("接著說");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const [call] = await sent(page, "assistant_send");
  assert.equal(call.args.request.messages.length, 1);
  assert.doesNotMatch(JSON.stringify(call.args), /正規化|#42/);
  await page.locator("#assistant-panel .assistant-scope", { hasText: "之前問地端模型的內容不會送給 Claude" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

const ATT = "https://ado.test/c/_apis/wit/attachments/";
const attached = (name, id) => ({ name, url: ATT + id, size: 120, created: "2026-10-29T03:00:00Z", comment: null });

/** 有一個 Excel、一個文字檔附件的工作項目。 */
async function withAttachments(settings, extra = {}) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  zip.file("xl/workbook.xml", `<workbook ${ns}><sheets><sheet name="設備" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${ns}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>印表機</t></is></c><c r="B1"><v>12</v></c></row></sheetData></worksheet>`);
  const opened = await open({
    viewport: { width: 1400, height: 900 },
    desktop: {
      ...desktop(settings),
      ado_work_item: { $by: "id", values: { 42: { ...item, attachments: [attached("設備清單.xlsx", "x1"), attached("交付報告.md", "m1")] } } },
      ado_attachment_view: "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\設備清單.xlsx",
      read_office: { $base64: (await zip.generateAsync({ type: "nodebuffer" })).toString("base64") },
      ado_attachment_text: "# 交付報告\n\n第一版已經交付。\n",
      ...extra,
    },
  });
  await openItem(opened.page);
  return opened;
}

async function ask(page) {
  const input = page.locator("#assistant-panel textarea");
  await input.fill("請整理重點");
  await input.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  return JSON.stringify((await sent(page, "local_model_send")).at(-1).args.request);
}
const chip = (page, name) => page.locator("#assistant-panel .assistant-chip", { hasText: name });
const openSheet = async (page) => {
  await page.locator(".ado-att", { hasText: "設備清單.xlsx" }).click();
  await page.locator(".office-view .office-sheet table").last().waitFor();
  await page.keyboard.press("Control+Shift+L");
};

test("工作項目的 Excel 附件：允許之後可以問地端模型，送出的是表格的文字", async () => {
  const { page, context, errors } = await withAttachments({ ...LOCAL, localModelAdo: true });
  await openSheet(page);
  await chip(page, "設備清單.xlsx").waitFor();
  assert.match(await ask(page), /印表機\\+t12/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目的文字檔附件：閱讀時、修改時都可以問地端模型", async () => {
  const { page, context, errors } = await withAttachments({ ...LOCAL, localModelAdo: true });
  await page.locator(".ado-att", { hasText: "交付報告.md" }).locator(".ado-att-open, a, button").first().click();
  await page.locator(".issue-body", { hasText: "第一版已經交付" }).waitFor();
  await page.keyboard.press("Control+Shift+L");
  await chip(page, "交付報告.md").waitFor();
  assert.match(await ask(page), /第一版已經交付/);
  // 第一題答完。
  await page.evaluate(() => {
    const { id } = window.__fake.calls.find((c) => c.cmd === "local_model_send").args;
    window.__fake.emit("assistant-run", { kind: "delta", id, text: "已交付第一版。" });
    window.__fake.emit("assistant-run", { kind: "done", id, usd: 0, monthUsd: 0, stop: null, local: true, inputTokens: 10, outputTokens: 5 });
  });
  // 換成修改：送出的是編輯區裡現在的文字。
  await openItem(page);
  await page.locator(".ado-att", { hasText: "交付報告.md" }).locator(".ado-att-edit").click();
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("第一版已經交付"));
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("第二版下週交付。");
  await page.locator("#assistant-panel textarea:not(:disabled)").fill("第二版呢？");
  await page.locator("#assistant-panel textarea").press("Enter");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "local_model_send").length === 2);
  assert.match(JSON.stringify((await sent(page, "local_model_send"))[1].args.request), /第二版下週交付/);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [name, settings, reason] of [
  ["Claude API", { claudeApiEnabled: true, localModelAdo: true }, "Azure DevOps 的內容不會送給 Claude API"],
  ["還沒允許的地端模型", LOCAL, "地端模型還沒允許讀 Azure DevOps 的內容"],
]) {
  test(`工作項目的附件不送給${name}：Excel 檢視、正在修改的文字檔都說明原因`, async () => {
    const { page, context, errors } = await withAttachments(settings);
    const notice = page.locator("#assistant-panel .assistant-notice", { hasText: reason });
    await page.locator(".ado-att", { hasText: "交付報告.md" }).locator(".ado-att-edit").click();
    await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("第一版已經交付"));
    await page.keyboard.press("Control+Shift+L");
    await notice.waitFor();
    assert.equal(await page.locator("#assistant-panel textarea").isDisabled(), true);
    await page.keyboard.press("Control+Shift+L");
    await openItem(page);
    await openSheet(page);
    await notice.waitFor();
    assert.equal(await page.locator("#assistant-panel textarea").isDisabled(), true);
    assert.equal((await sent(page, "assistant_send")).length + (await sent(page, "local_model_send")).length, 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("在內建檢視改了 Excel 附件的格子：還沒存就問，送出的是改過的內容；復原後是原本的", async () => {
  const { page, context, errors } = await withAttachments({ ...LOCAL, localModelAdo: true });
  await openSheet(page);
  await chip(page, "設備清單.xlsx").waitFor();
  assert.match(await ask(page), /印表機\\+t12/);
  const done = () =>
    page.evaluate(() => {
      const { id } = window.__fake.calls.filter((c) => c.cmd === "local_model_send").at(-1).args;
      window.__fake.emit("assistant-run", { kind: "delta", id, text: "好的。" });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0, monthUsd: 0, stop: null, local: true, inputTokens: 1, outputTokens: 1 });
    });
  /** 再問一題，回傳這次附上的文件。 */
  const again = async (n) => {
    await done();
    await page.locator("#assistant-panel textarea:not(:disabled)").fill("再看一次");
    await page.locator("#assistant-panel textarea").press("Enter");
    await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "local_model_send").length === n, n);
    return JSON.stringify((await sent(page, "local_model_send")).at(-1).args.request.messages.at(-1));
  };
  const cell = page.locator(".office-view .office-sheet").last().locator('tbody tr td[data-c="1"]').first();
  await cell.click();
  await page.keyboard.insertText("35");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".office-view .sheet-save.sheet-dirty"));
  assert.match(await again(2), /印表機\\+t35/);
  await cell.click();
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => !document.querySelector(".office-view .sheet-save.sheet-dirty"));
  assert.match(await again(3), /印表機\\+t12/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("用地端模型比較過附件之後換成 Claude：「重新產生」不送出、說明原因，原來的回答還在", async () => {
  const path = `${ROOT}\\交付報告 舊版.md`;
  const info = { tasks: [], tags: [], links: [] };
  const { page, context, errors } = await withAttachments(
    { ...LOCAL, localModelAdo: true, claudeApiEnabled: true, assistantProvider: "local" },
    {
      scan_docs: [[{ path, rel: "交付報告 舊版.md", mtime: 1, info }]],
      list_files: [[{ path, rel: "交付報告 舊版.md" }]],
      read_docs: [["# 交付報告\n\n還沒交付。\n"]],
    },
  );
  await page.locator(".ado-att", { hasText: "交付報告.md" }).locator(".ado-att-edit").click();
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("第一版已經交付"));
  await runCommand(page, "助理：比較兩份文件");
  const dialog = page.locator("dialog.compare-dialog[open]");
  await dialog.locator(".compare-doc[data-side=old]").click();
  const list = page.locator("dialog.palette[open]").last();
  await list.locator("input").fill("舊版");
  await list.locator("[role=option]", { hasText: "舊版" }).first().waitFor();
  await page.keyboard.press("Enter");
  await dialog.locator("button.btn-primary:not(:disabled)").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "local_model_send"));
  await page.evaluate(() => {
    const { id } = window.__fake.calls.find((c) => c.cmd === "local_model_send").args;
    window.__fake.emit("assistant-run", { kind: "delta", id, text: "新的版本寫明已經交付。" });
    window.__fake.emit("assistant-run", { kind: "done", id, usd: 0, monthUsd: 0, stop: null, local: true });
  });
  const redo = page.locator("#assistant-panel .assistant-redo");
  await redo.waitFor();
  // 離開附件的分頁、換成 Claude：現在這一頁可以問，但比較的內容是 Azure DevOps 的。
  await page.keyboard.press("Control+N");
  await page.waitForFunction(() => !document.querySelector(".cm-content")?.textContent.includes("第一版已經交付"));
  await page.locator("#assistant-panel button[title^='模型：']").click();
  await page.locator(":popover-open button", { hasText: /Haiku|Sonnet|Opus/ }).first().click();
  await page.locator("#assistant-panel textarea:not(:disabled)").waitFor();
  await redo.click();
  await page.locator(".toast", { hasText: "Azure DevOps 的內容不會送給 Claude API" }).waitFor();
  assert.equal(await page.locator("#assistant-panel", { hasText: "新的版本寫明已經交付。" }).count(), 1);
  assert.equal((await sent(page, "assistant_send")).length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});
