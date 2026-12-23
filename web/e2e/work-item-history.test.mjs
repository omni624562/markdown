/**
 * 工作項目的修改紀錄：標頭的「修改紀錄」開在同一個分頁，依日期排成時間軸，列出誰、什麼時候改了哪些欄位；
 * 雜訊欄位不列、只調整 Backlog 順序的不列。按上一頁回到工作項目。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const base = { project: "產品", assignedTo: "王小明", changed: "2026-10-30T00:00:00Z", priority: 2 };
const DETAIL = {
  ...base,
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Bug",
  webUrl: "https://ado.test/c/產品/_workitems/edit/42",
  createdBy: "王小明",
  area: "產品",
  iteration: "產品",
  tags: [],
  description: "<p>說明</p>",
  details: null,
  rev: 3,
  relations: [],
  attachments: [],
  comments: [],
};
const HISTORY = [
  {
    rev: 4,
    author: "李大同",
    date: "2026-10-30T02:00:00Z",
    fields: [
      { field: "System.State", old: "New", new: "Active", long: false },
      { field: "System.Reason", old: "New", new: "Implementation started", long: false },
      { field: "Microsoft.VSTS.Common.ActivatedBy", old: null, new: "李大同", long: false },
      { field: "WEF_1_Kanban.Column", old: "New", new: "Active", long: false },
    ],
    comment: "<p>開始處理</p>",
    added: [{ kind: "parent", id: 7, name: "Parent" }],
    removed: [],
  },
  {
    rev: 3,
    author: "李大同",
    date: "2026-10-30T01:58:00Z",
    fields: [{ field: "Microsoft.VSTS.Common.StackRank", old: "1000000002.0", new: "799907902.0", long: false }],
    comment: null,
    added: [],
    removed: [],
  },
  {
    rev: 2,
    author: "陳小華",
    date: "2026-10-15T02:00:00Z",
    fields: [{ field: "Microsoft.VSTS.Common.StackRank", old: "1.0", new: "2.0", long: false }],
    comment: null,
    added: [],
    removed: [],
  },
  { rev: 1, author: "王小明", date: "2026-10-01T02:00:00Z", fields: [{ field: "System.Title", old: null, new: "修正登入", long: false }], comment: null, added: [], removed: [] },
];

test("工作項目的修改紀錄：同一個分頁開啟，排成時間軸，按上一頁回到工作項目", async () => {
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_work_item_history: [HISTORY],
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  const tabs = await page.locator(".tab").count();
  await page.locator(".issue-pane button[aria-label^='修改紀錄']").click();
  const body = page.locator(".issue-pane .issue-body");
  await body.locator(".wih-entry", { hasText: "李大同" }).waitFor();
  assert.equal((await calls(page)).find((c) => c.cmd === "ado_work_item_history").args.id, 42);
  const text = await body.textContent();
  // 複製文字、在內容中尋找時還是「欄位：值」。
  assert.match(text, /狀態：New → Active（Implementation started）/);
  assert.match(text, /調整 Backlog 順序/);
  assert.match(text, /加入上層 #7/);
  assert.match(text, /開始處理/);
  assert.match(text, /工作項目標題：修正登入/);
  assert.doesNotMatch(text, /1000000002|799907902|ActivatedBy|啟用者|Column/, "雜訊欄位與 Backlog 順序的數字不列");
  assert.equal(await page.locator(".tab").count(), tabs, "開在同一個分頁");

  // 精簡的標頭：類型標籤與編號、標題（不是很大的字），下面是共幾次修改；標頭列不再重複標題。
  const head = body.locator(".wih-head");
  assert.equal(await head.locator(".ado-kind-badge").textContent(), "Bug");
  assert.equal(await head.locator(".ado-kind-badge").getAttribute("data-wi-kind"), "bug");
  assert.equal(await head.locator(".wih-id").textContent(), "42");
  assert.equal(await head.locator("h1").textContent(), "修正登入");
  const size = (loc) => loc.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert.ok((await size(head.locator("h1"))) <= (await size(body)) * 1.25, "標題大約 1.2 倍字");
  assert.equal(await head.locator(".wih-summary").textContent(), "共 2 次修改（另有 1 次只調整 Backlog 順序，沒有列出）");
  assert.equal(await body.locator(":scope > h1").count(), 0, "沒有原本的大標題");
  assert.equal(await page.locator(".issue-pane .issue-head .issue-title").isVisible(), false);

  // 依日期分段：最新的在前面。
  const days = await body.locator(".wih-day > h2").allTextContents();
  assert.equal(days.length, 2);
  for (const d of days) assert.match(d, /^2026年10月\d+日 週.$/);

  // 每一項一個頭像，名字與時間在右邊。
  const entries = body.locator(".wih-entry");
  assert.equal(await entries.count(), 2);
  assert.equal(await body.locator(".wih-avatar").count(), 2);
  for (let i = 0; i < 2; i++) assert.equal(await entries.nth(i).locator(":scope > .wih-avatar").count(), 1);
  assert.equal(await entries.nth(0).locator(".wih-avatar").textContent(), "李");
  assert.equal(await entries.nth(0).locator(".wih-name").textContent(), "李大同");
  assert.match(await entries.nth(0).locator(".wih-time").textContent(), /^\d\d:00$/);
  assert.equal(await entries.nth(1).locator(".wih-name").textContent(), "王小明");

  // 欄位排成兩欄：名稱、值（原本淡色、之後粗體，原因在後面）。
  const state = entries.nth(0).locator(".wih-changes > li", { hasText: "狀態" });
  assert.equal(await state.evaluate((el) => getComputedStyle(el).display), "grid");
  assert.equal(await state.locator(".wih-field").textContent(), "狀態");
  assert.equal(await state.locator(".wih-old").textContent(), "New");
  assert.equal(await state.locator(".wih-new").textContent(), "Active");
  assert.equal(await state.locator(".wih-reason").textContent(), "（Implementation started）");
  const [field, value] = await Promise.all([state.locator(".wih-field").boundingBox(), state.locator(".wih-value").boundingBox()]);
  assert.ok(value.x > field.x + field.width, "值在欄位名稱右邊");
  assert.ok(Math.abs(value.y - field.y) < 4, "同一行");
  assert.ok(await entries.nth(0).locator(".wih-changes > li.wih-muted", { hasText: "調整 Backlog 順序" }).count());
  assert.match(await entries.nth(0).locator(".wih-comment").textContent(), /留言：\s*開始處理/);

  // 上一頁：回到工作項目。
  await page.keyboard.press("Alt+ArrowLeft");
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  assert.doesNotMatch(await body.textContent(), /狀態：New → Active/);
  assert.equal(await body.locator(".wih-head").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("修改紀錄：Excel 附件換成新版本時寫「更新附件」，按「比較新舊版本」列出改了哪些儲存格", async () => {
  const JSZip = (await import("jszip")).default;
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const book = async (result) => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="測試案例" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    zip.file(
      "xl/_rels/workbook.xml.rels",
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    );
    zip.file(
      "xl/worksheets/sheet1.xml",
      `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>登入</t></is></c><c r="B1" t="inlineStr"><is><t>${result}</t></is></c></row></sheetData></worksheet>`,
    );
    return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
  };
  const OLD = "https://ado.test/c/_apis/wit/attachments/old1";
  const NEW = "https://ado.test/c/_apis/wit/attachments/new1";
  const dir = (id) => `C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\${id}\\測試案例.xlsx`;
  const history = [
    {
      rev: 5,
      author: "王小明",
      date: "2026-10-30T03:00:00Z",
      fields: [],
      comment: null,
      added: [{ kind: "attachment", id: null, name: "測試案例.xlsx", url: NEW }],
      removed: [{ kind: "attachment", id: null, name: "測試案例.xlsx", url: OLD }],
    },
  ];
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_work_item_history: [history],
      ado_attachment_view: { $by: "url", values: { [OLD]: dir("a1"), [NEW]: dir("b2") } },
      read_office: { $by: "path", values: { [dir("a1")]: { $base64: await book("未測") }, [dir("b2")]: { $base64: await book("通過") } } },
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  await page.locator(".issue-pane button[aria-label^='修改紀錄']").click();
  const body = page.locator(".issue-pane .issue-body");
  await body.locator(".wih-entry", { hasText: "更新附件" }).waitFor();
  assert.doesNotMatch(await body.textContent(), /移除附件|加入附件/, "一個移除、一個加入合成「更新附件」");
  await body.getByRole("link", { name: "比較新舊版本" }).click();
  await body.locator("table").waitFor();
  assert.match(await body.locator("h1").textContent(), /比較附件：測試案例\.xlsx/);
  assert.match(await body.textContent(), /共 1 格不同。/);
  const rows = await body.locator("table tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())));
  assert.deepEqual(rows, [["B1", "未測", "通過"]]);
  // 兩個版本都下載下來比較。
  const urls = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_attachment_view").map((c) => c.args.url));
  assert.deepEqual([...urls].sort(), [NEW, OLD]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("修改紀錄：Word 附件換成新版本時按「比較新舊版本」，列出改了、新增、刪除哪幾段，改掉的字標出來", async () => {
  const { Document, Packer, Paragraph } = await import("docx");
  const word = async (...texts) => (await Packer.toBuffer(new Document({ sections: [{ children: texts.map((s) => new Paragraph(s)) }] }))).toString("base64");
  const OLD = "https://ado.test/c/_apis/wit/attachments/old1";
  const NEW = "https://ado.test/c/_apis/wit/attachments/new1";
  const dir = (id) => `C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\${id}\\系統設計書.docx`;
  const history = [
    {
      rev: 5,
      author: "王小明",
      date: "2026-10-30T03:00:00Z",
      fields: [],
      comment: null,
      added: [{ kind: "attachment", id: null, name: "系統設計書.docx", url: NEW }],
      removed: [{ kind: "attachment", id: null, name: "系統設計書.docx", url: OLD }],
    },
  ];
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: DETAIL,
      ado_work_item_history: [history],
      ado_attachment_view: { $by: "url", values: { [OLD]: dir("a1"), [NEW]: dir("b2") } },
      read_office: {
        $by: "path",
        values: {
          [dir("a1")]: { $base64: await word("系統設計書", "交易成功時回傳 0000。", "舊的備註", "結尾") },
          [dir("b2")]: { $base64: await word("系統設計書", "新的一段", "交易完成時回傳 0000。", "結尾") },
        },
      },
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".issue-pane .issue-body", { hasText: "說明" }).waitFor();
  await page.locator(".issue-pane button[aria-label^='修改紀錄']").click();
  const body = page.locator(".issue-pane .issue-body");
  await body.getByRole("link", { name: "比較新舊版本" }).click();
  await body.locator("h1", { hasText: "比較附件：系統設計書.docx" }).waitFor();
  assert.match(await body.textContent(), /共 3 處不同。/);
  assert.deepEqual(await body.locator("h2").allTextContents(), ["第 2 段：新增", "第 3 段：修改", "原本的第 3 段：刪除"]);
  assert.deepEqual(await body.locator("li").allTextContents(), ["原本：交易成功時回傳 0000。", "改成：交易完成時回傳 0000。"]);
  assert.equal(await body.locator("li del").textContent(), "成功", "改掉的字畫刪除線");
  assert.equal(await body.locator("li strong").textContent(), "完成", "改成的字用粗體");
  assert.equal(await body.locator("blockquote del").textContent(), "舊的備註");
  assert.deepEqual(errors, []);
  await context.close();
});

test("修改紀錄：照「內容寬度」的設定調整，填滿視窗時左右只留邊距", async () => {
  const width = async (itemWidth) => {
    const { page, context, errors } = await open({
      viewport: { width: 2200, height: 900 },
      desktop: { ado_account: { url: "https://ado.test/c", name: "王小明" }, ado_work_item: DETAIL, ado_work_item_history: [HISTORY], load_settings: JSON.stringify({ itemWidth }) },
    });
    await page.keyboard.press("Control+P");
    await page.locator("dialog[open] input").first().fill("#42");
    await page.locator("dialog[open] [role=option]").first().waitFor();
    await page.keyboard.press("Enter");
    await page.locator(".issue-pane button[aria-label^='修改紀錄']").click();
    const head = page.locator(".issue-body .wih-head");
    await head.waitFor();
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/history-${itemWidth}.png` });
    const out = await head.evaluate((el) => ({ head: Math.round(el.getBoundingClientRect().width), room: el.closest(".issue-scroll").clientWidth }));
    assert.deepEqual(errors, []);
    await context.close();
    return out;
  };
  const [text, wide, full] = await Promise.all(["text", "wide", "full"].map(width));
  assert.ok(text.head < wide.head, JSON.stringify({ text, wide }));
  assert.equal(wide.head, 1440 - 64);
  assert.equal(full.head, full.room - 64);
});
