/**
 * 工作項目的 Excel 附件（.xlsx）可以在內建檢視裡修改：存檔時用同樣的檔名上傳成新的附件、拿掉原本的那一個
 * （Azure DevOps 的附件不能覆蓋）。原本的附件已經不在時，問要不要加入成新的附件。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { open } from "./helpers.mjs";

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const rels = (...items) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;

async function book() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="測試案例" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(rel("rId1", "worksheet", "worksheets/sheet1.xml")));
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>案例</t></is></c><c r="B1" t="inlineStr"><is><t>結果</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>登入</t></is></c><c r="B2" t="inlineStr"><is><t>未測</t></is></c></row>
  </sheetData></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

const OLD = "https://ado.test/c/_apis/wit/attachments/old1";
const NEW = "https://ado.test/c/_apis/wit/attachments/new1";
const NEWER = "https://ado.test/c/_apis/wit/attachments/new2";
const attachment = (url) => ({ name: "測試案例.xlsx", url, size: 4096, created: "2026-10-29T03:00:00Z", comment: null });
const DETAIL = {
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
  attachments: [attachment(OLD)],
  comments: [],
};

async function editAndSave(page, text) {
  const sheet = page.locator(".office-view .office-sheet").last();
  await sheet.locator("tbody tr").nth(1).locator('td[data-c="1"]').click();
  await page.keyboard.insertText(text);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+s");
}
const updates = (page) => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args));

test("工作項目的 Excel 附件：改好後存檔，上傳成同名的新附件並拿掉原本的；再存一次換掉剛上傳的；原本的不在時問", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_attachment_view: "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\測試案例.xlsx",
      read_office: { $base64: await book() },
      ado_attachment_upload: [NEW, NEWER, "https://ado.test/c/_apis/wit/attachments/new3"],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".ado-att", { hasText: "測試案例.xlsx" }).click();
  const sheet = page.locator(".office-view .office-sheet").last();
  await sheet.locator("table").waitFor();
  assert.equal(await sheet.getAttribute("data-editable"), "true", "工作項目的 .xlsx 附件可以修改");

  // 存檔：先確認原本的附件還在，上傳同名的檔案，掛上新的、拿掉原本的。
  await editAndSave(page, "通過");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  const uploads = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_attachment_upload").length);
  assert.equal(uploads, 1);
  // 原本的附件網址（後面可能帶著 ?fileName=，原生端比對時不看）。
  const [first] = await updates(page);
  assert.deepEqual([first.id, first.change.attachments, first.change.attachmentsRemove.map((u) => u.split("?")[0])], [42, [NEW], [OLD]]);
  await page.locator(".toast", { hasText: "已更新工作項目 42 的附件「測試案例.xlsx」" }).waitFor();
  assert.equal(await page.locator(".office-view .sheet-save.sheet-dirty").count(), 0, "存好了");

  // 再存一次：換掉的是剛上傳的那一個。
  await page.evaluate((d) => window.__fake.respond("ado_work_item", d), { ...DETAIL, attachments: [attachment(NEW)] });
  await editAndSave(page, "失敗");
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length === 2);
  assert.deepEqual((await updates(page))[1].change.attachmentsRemove, [NEW]);
  assert.deepEqual((await updates(page))[1].change.attachments, [NEWER]);

  // 原本的已經被別人換掉或刪除：問，取消就不上傳；選「加入成新的附件」只加入。
  await page.evaluate((d) => window.__fake.respond("ado_work_item", d), { ...DETAIL, attachments: [] });
  await editAndSave(page, "略過");
  const dialog = page.locator("dialog.choice[open]");
  await dialog.getByText("已經不在工作項目上了").waitFor();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal((await updates(page)).length, 2);
  assert.equal(await page.locator(".office-view .sheet-save.sheet-dirty").count(), 1, "沒存，還是改過的狀態");
  await page.keyboard.press("Control+s");
  await dialog.getByRole("button", { name: "加入成新的附件", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").length === 3);
  assert.deepEqual((await updates(page))[2].change.attachmentsRemove, []);
  assert.deepEqual(errors, []);
  await context.close();
});
