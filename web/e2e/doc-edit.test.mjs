/**
 * Word 文件在內建檢視裡修改文字（app/doc-edit.ts、docx-edit.ts）：「修改文字」後直接打字、Enter 分段，
 * Ctrl+S 存回檔案（只改有編輯的段落，粗體等格式、表格照舊）；「完成」回到一般的檢視；還沒存就結束 oMarker 時先問。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";
import JSZip from "jszip";
import { open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const at = (name) => `${ROOT}\\${name}`;
const entry = (name) => ({ name, path: at(name), isDir: false });
const row = (page, name) => page.locator(`#file-tree .tree-row[data-path="${at(name).replace(/\\/g, "\\\\")}"]`);

async function wordFile() {
  const cell = (text) => new TableCell({ children: [new Paragraph(text)] });
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: "系統設計書", heading: HeadingLevel.HEADING_1 }),
          new Paragraph({ children: [new TextRun({ text: "粗體的說明", bold: true }), new TextRun("，一般文字。")] }),
          new Paragraph("第三段。"),
          new Table({ rows: [new TableRow({ children: [cell("代碼"), cell("說明")] }), new TableRow({ children: [cell("0000"), cell("交易成功")] })] }),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

const desktopFor = async (original) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
  list_dir: { $by: "path", values: { [ROOT]: [entry("系統設計書.docx")] } },
  read_office: { $base64: original.toString("base64") },
  save_sheet: { kind: "saved", hash: "h2" },
});

/** 存出來的 document.xml。 */
async function savedXml(page, n = 0) {
  const saved = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").map((c) => c.args));
  const zip = await JSZip.loadAsync(Buffer.from(saved[n].dataBase64, "base64"));
  return { args: saved[n], xml: await zip.file("word/document.xml").async("string") };
}

test("Word 文件可以修改文字：打字、Enter 分段、改表格，Ctrl+S 存回（格式照舊）；完成後一般的檢視是新的內容", async () => {
  const original = await wordFile();
  const { createHash } = await import("node:crypto");
  const { page, context, errors } = await open({ desktop: await desktopFor(original) });
  await row(page, "系統設計書.docx").click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator("h1").waitFor();
  await content.locator(".doc-edit-start").click();
  const editor = content.locator(".doc-editor");
  await editor.waitFor();
  assert.equal(await content.locator(".office-doc").isHidden(), true);
  const blocks = editor.locator("p");
  assert.deepEqual(await blocks.allTextContents(), ["系統設計書", "粗體的說明，一般文字。", "第三段。", "代碼", "說明", "0000", "交易成功"]);
  assert.equal(await blocks.first().getAttribute("class"), "doc-h1");
  const save = content.locator(".doc-save");
  assert.equal(await save.isDisabled(), true);

  // 第二段最後加字，Enter 新增一段。
  await blocks.nth(1).click();
  await page.keyboard.press("End");
  await page.keyboard.type("補充。");
  await page.keyboard.press("Enter");
  await page.keyboard.type("新的一段");
  assert.equal(await save.isDisabled(), false);
  assert.equal(await content.locator(".doc-save.sheet-dirty").count(), 1);
  // 表格裡的「交易成功」改成「交易完成」。
  await editor.locator("td p", { hasText: "交易成功" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("完成");
  // 粗體不能在這裡改。
  await page.keyboard.press("Control+b");

  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_sheet"));
  const { args, xml } = await savedXml(page);
  assert.equal(args.path, at("系統設計書.docx"));
  assert.equal(args.expected, createHash("sha256").update(original).digest("hex"));
  // 粗體的那段照舊，後面接著打的字在一般文字的那段裡。
  assert.match(xml, /<w:b\/>[\s\S]*?<w:t[^>]*>粗體的說明<\/w:t>/);
  assert.match(xml, /<w:t[^>]*>，一般文字。補充。<\/w:t>/);
  assert.match(xml, /<w:p>(?:<w:pPr\/>)?<w:r>(?:<w:rPr\/>)?<w:t xml:space="preserve">新的一段<\/w:t><\/w:r><\/w:p>/);
  assert.match(xml, /交易完成/);
  assert.doesNotMatch(xml, /交易成功/);
  assert.match(xml, /<w:pStyle w:val="Heading1"\/>/);
  await content.locator(".doc-save:not(.sheet-dirty)").waitFor();

  // 完成：回到一般的檢視，內容是存好的。
  await content.locator(".doc-edit-done").click();
  await content.locator(".office-doc p", { hasText: "新的一段" }).waitFor();
  assert.equal(await editor.count(), 0);
  assert.equal(await content.locator(".doc-edit-start").isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Word 文件還沒存時：按「完成」或結束 oMarker 先問，取消就留著；不儲存就放棄修改", async () => {
  const { page, context, errors } = await open({ desktop: await desktopFor(await wordFile()) });
  await row(page, "系統設計書.docx").click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator(".doc-edit-start").click();
  const editor = content.locator(".doc-editor");
  await editor.locator("p").nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.type("改過");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "set_unsaved_edits" && c.args.unsaved === true));
  // 結束 oMarker：先問，取消就不結束。
  await page.evaluate(() => window.__fake.emit("quit-requested"));
  const dialog = page.locator("dialog[open]", { hasText: "儲存「系統設計書.docx」的變更？" });
  await dialog.waitFor();
  await dialog.locator("button", { hasText: "取消" }).click();
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "quit_app"))).length, 0);
  // 完成：不儲存就回到一般的檢視，原本的內容不變。
  await content.locator(".doc-edit-done").click();
  await dialog.waitFor();
  await dialog.locator("button", { hasText: "不儲存" }).click();
  await content.locator(".office-doc").waitFor();
  assert.equal(await editor.count(), 0);
  assert.match(await content.locator(".office-doc").textContent(), /第三段。/);
  assert.doesNotMatch(await content.locator(".office-doc").textContent(), /改過/);
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet"))).length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目的 Word 附件也可以修改：存檔時上傳成同名的新附件並拿掉原本的", async () => {
  const OLD = "https://ado.test/c/_apis/wit/attachments/old1";
  const NEW = "https://ado.test/c/_apis/wit/attachments/new1";
  const detail = {
    id: 42,
    title: "修正登入",
    state: "Active",
    kind: "Task",
    project: "產品",
    assignedTo: "王小明",
    changed: "2026-10-30T00:00:00Z",
    priority: 2,
    webUrl: "https://ado.test/c/產品/_workitems/edit/42",
    createdBy: "王小明",
    area: "產品",
    iteration: "產品",
    tags: [],
    description: "<p>說明</p>",
    details: null,
    rev: 3,
    relations: [],
    attachments: [{ name: "系統設計書.docx", url: OLD, size: 4096, created: "2026-10-29T03:00:00Z", comment: null }],
    comments: [],
  };
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: detail,
      ado_attachment_view: "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\系統設計書.docx",
      read_office: { $base64: (await wordFile()).toString("base64") },
      ado_attachment_upload: NEW,
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  // 附件清單的鉛筆（修改內容）：開啟後直接進入修改，不用再按「修改文字」。
  await page.locator(".ado-att", { hasText: "系統設計書.docx" }).locator(".ado-att-edit").click();
  const content = page.locator(".office-view .office-view-content").last();
  await content.locator(".doc-editor").waitFor();
  assert.ok(await content.locator(".doc-edit-start").isHidden());
  await content.locator(".doc-editor p").nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.type("已確認。");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_attachment_upload"))).length, 1);
  const [update] = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args));
  assert.deepEqual(update.change.attachments, [NEW]);
  assert.equal(update.change.attachmentsRemove.length, 1);
  assert.equal(update.change.attachmentsRemove[0].split("?")[0], OLD);
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet"))).length, 0, "附件不存到電腦上的檔案");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Claude API 助理：問正在修改的 Word 文件，送出的是現在的文字（還沒存的也算）；不儲存之後回到原本的內容", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ...(await desktopFor(await wordFile())),
      load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] }),
      assistant_key_status: true,
      assistant_usage: { month: "2026-12", usd: 0, limit: 10 },
    },
  });
  /** 問一題，回傳送出的文件文字；接著把回答結束。 */
  const ask = async (n) => {
    const input = page.locator("#assistant-panel textarea:not(:disabled)");
    await input.fill("重點是什麼？");
    await input.press("Enter");
    await page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "assistant_send").length === n, n);
    return page.evaluate(() => {
      const { id, request } = window.__fake.calls.filter((c) => c.cmd === "assistant_send").at(-1).args;
      window.__fake.emit("assistant-run", { kind: "delta", id, text: "好的。" });
      window.__fake.emit("assistant-run", { kind: "done", id, usd: 0, monthUsd: 0, stop: null });
      return request.messages.findLast((m) => m.doc).doc.text;
    });
  };
  await row(page, "系統設計書.docx").click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator(".office-doc p").first().waitFor();
  await page.keyboard.press("Control+Shift+L");
  assert.match(await ask(1), /第三段。/);
  await content.locator(".doc-edit-start").click();
  await content.locator(".doc-editor p").nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.type("改過了。");
  assert.match(await ask(2), /第三段。改過了。\n/);
  await content.locator(".doc-edit-done").click();
  await page.locator("dialog[open]").getByRole("button", { name: "不儲存" }).click();
  await content.locator(".doc-editor").waitFor({ state: "detached" });
  assert.doesNotMatch(await ask(3), /改過了/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Word 文件：在段落開頭按 Backspace 併到上一段（那一段拿掉），Shift+Enter 是段落裡換行", async () => {
  const { page, context, errors } = await open({ desktop: await desktopFor(await wordFile()) });
  await row(page, "系統設計書.docx").click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator(".doc-edit-start").click();
  const blocks = content.locator(".doc-editor > p");
  await blocks.nth(2).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  assert.deepEqual(await blocks.allTextContents(), ["系統設計書", "粗體的說明，一般文字。第三段。"]);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("換行後");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_sheet"));
  const { xml } = await savedXml(page);
  assert.doesNotMatch(xml, /<w:t[^>]*>第三段。<\/w:t>/, "第三段整段拿掉");
  // 粗體的那段照舊；換行是同一段裡的 <w:br/>。
  assert.match(xml, /<w:p><w:r><w:rPr><w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">粗體的說明<\/w:t><\/w:r><w:r><w:t xml:space="preserve">，一般文字。<\/w:t><w:br\/><w:t xml:space="preserve">換行後第三段。<\/w:t><\/w:r><\/w:p>/);
  assert.deepEqual(errors, []);
  await context.close();
});
