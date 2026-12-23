/**
 * Office 文件在 oMarker 的分頁裡唯讀檢視（app/office-view.ts）：檔案面板點 Word、Excel、PowerPoint 檔，
 * 讀出內容（read_office）、轉成 HTML 顯示（經過白名單，危險的連結拿掉）；「用預設的程式開啟」「轉成 Markdown 編輯」。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Document, ExternalHyperlink, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from "docx";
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
          new Paragraph({ children: [new ExternalHyperlink({ link: "javascript:alert(1)", children: [new TextRun("危險連結")] })] }),
          new Paragraph({ children: [new ExternalHyperlink({ link: "https://ado.test/wiki", children: [new TextRun("Wiki")] })] }),
          new Table({ rows: [new TableRow({ children: [cell("代碼"), cell("說明")] }), new TableRow({ children: [cell("0000"), cell("交易成功")] })] }),
        ],
      },
    ],
  });
  return (await Packer.toBuffer(doc)).toString("base64");
}

test("Word 檔：在分頁裡唯讀檢視（標題、粗體、表格、連結），危險的連結拿掉；可以用預設的程式開啟、轉成 Markdown 編輯", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("README.md"), entry("系統設計書.docx")] } },
      read_office: { $base64: await wordFile() },
    },
  });
  await row(page, "系統設計書.docx").click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator("h1").waitFor();
  assert.equal(await content.locator("h1").textContent(), "系統設計書");
  assert.equal(await content.locator("strong").first().textContent(), "粗體的說明");
  assert.deepEqual(await content.locator("td").allTextContents(), ["代碼", "說明", "0000", "交易成功"]);
  assert.equal(await content.locator('a[href^="javascript"]').count(), 0, "危險的連結拿掉");
  assert.equal(await content.locator('a[href="https://ado.test/wiki"]').count(), 1);
  assert.equal(await page.locator("#tab-bar .tab[aria-selected=true] .tab-name").textContent(), "系統設計書.docx");
  assert.deepEqual(await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "read_office").map((c) => c.args.path)), [ROOT + "\\系統設計書.docx"]);
  assert.equal(await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "reopen_file").length), 0, "不當成文字檔讀");

  await page.locator('#issue-external[aria-label="用預設的程式開啟"]').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_with_default"));

  // 轉成 Markdown 編輯：開成新的分頁（還沒存檔），內容是轉好的 Markdown。
  await page.locator(".office-view-convert").click();
  await page.waitForFunction(() => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === "系統設計書.md");
  await page.waitForFunction(() => /系統設計書粗體的說明/.test(document.querySelector(".cm-content")?.textContent ?? ""));
  assert.deepEqual(errors, []);
  await context.close();
});

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const rels = (...items) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;

async function excelFile() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="預算" sheetId="1" r:id="rId1"/><sheet name="隱藏" sheetId="2" state="hidden" r:id="rId2"/><sheet name="摘要" sheetId="3" r:id="rId3"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(rel("rId1", "worksheet", "worksheets/sheet1.xml"), rel("rId2", "worksheet", "worksheets/sheet2.xml"), rel("rId3", "worksheet", "worksheets/sheet3.xml")));
  zip.file("xl/sharedStrings.xml", `<sst ${NS}><si><t>項目</t></si><si><t>金額</t></si><si><t>日期</t></si><si><r><t>王小明</t></r><r><t>的差旅</t></r></si><si><t>合計</t></si></sst>`);
  zip.file("xl/styles.xml", `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="yyyy/mm/dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="9"/></cellXfs></styleSheet>`);
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><cols><col min="1" max="1" width="20" customWidth="1"/><col min="4" max="4" width="30" customWidth="1"/></cols><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="str"><v>比例</v></c></row>
    <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>1234.5</v></c><c r="C2" s="1"><v>46224</v></c><c r="D2" s="2"><v>0.25</v></c></row>
    <row r="3"><c r="A3" t="s"><v>4</v></c><c r="C3"><f>SUM(B2)</f><v>0.30000000000000004</v></c></row>
    <row r="5"><c r="D5" t="inlineStr"><is><t>${Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行`).join("\n")}</t></is></c></row>
    ${Array.from({ length: 40 }, (_, i) => `<row r="${i + 10}"><c r="B${i + 10}"><v>${i + 1}</v></c></row>`).join("")}
  </sheetData><mergeCells><mergeCell ref="A3:B3"/></mergeCells></worksheet>`);
  zip.file("xl/worksheets/sheet2.xml", `<worksheet ${NS}><sheetData/></worksheet>`);
  zip.file("xl/worksheets/sheet3.xml", `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>李大同</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

/** 有樣式的活頁簿：粗體白字配佈景主題色的底、框線、千分位、負數紅字、置中、自動換行、延伸到右邊空格子的長字、關掉格線。 */
async function styledExcelFile() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="報表" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(rel("rId1", "worksheet", "worksheets/sheet1.xml")));
  zip.file("xl/styles.xml", `<styleSheet ${NS}>
    <numFmts><numFmt numFmtId="164" formatCode="#,##0;[Red]-#,##0"/></numFmts>
    <fonts><font><sz val="11"/></font><font><b/><sz val="14"/><color theme="0"/></font><font><i/><u/><sz val="11"/><color rgb="FF1F4E79"/></font><font><sz val="8"/></font></fonts>
    <fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.7999816888943144"/></patternFill></fill></fills>
    <borders><border/><border><left/><right style="thin"><color rgb="FF000000"/></right><top/><bottom style="medium"><color rgb="FFC00000"/></bottom></border></borders>
    <cellXfs>
      <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
      <xf numFmtId="0" fontId="1" fillId="2" borderId="1"><alignment horizontal="center" vertical="center"/></xf>
      <xf numFmtId="164" fontId="0" fillId="3" borderId="0"/>
      <xf numFmtId="0" fontId="2" fillId="0" borderId="0"><alignment wrapText="1"/></xf>
      <xf numFmtId="0" fontId="3" fillId="0" borderId="0"><alignment wrapText="1" vertical="center"/></xf>
    </cellXfs></styleSheet>`);
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><sheetViews><sheetView showGridLines="0"/></sheetViews><cols><col min="1" max="3" width="12" customWidth="1"/></cols><sheetData>
    <row r="1" ht="30" customHeight="1"><c r="A1" s="1" t="inlineStr"><is><t>產品</t></is></c><c r="B1" s="1" t="inlineStr"><is><t>數量</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>Contoso 年度維護合約</t></is></c><c r="B2" s="2"><v>1234567</v></c></row>
    <row r="3"><c r="A3" s="3" t="inlineStr"><is><t>這一格的說明比較長所以會自動換行</t></is></c><c r="B3" s="2"><v>-5</v></c></row>
    <row r="4"><c r="A4" t="inlineStr"><is><t>這一列的說明很長，右邊沒有內容，所以延伸到右邊的格子</t></is></c></row>
    <row r="5" ht="300" customHeight="1"><c r="A5" s="4" t="inlineStr"><is><t>八點的小字</t></is></c></row>
  </sheetData></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

/** 有凍結窗格、超連結（網址與活頁簿裡的位置）、註解（新版的對話式與舊版的）的活頁簿。 */
async function linkedExcelFile() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="清單" sheetId="1" r:id="rId1"/><sheet name="摘要" sheetId="2" r:id="rId2"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(rel("rId1", "worksheet", "worksheets/sheet1.xml"), rel("rId2", "worksheet", "worksheets/sheet2.xml"), rel("rId3", "person", "persons/person.xml")));
  zip.file("xl/persons/person.xml", '<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="王小明" id="{P1}"/><person displayName="李大同" id="{P2}"/></personList>');
  const rows = Array.from({ length: 80 }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>項目 ${i + 1}</t></is></c>${Array.from({ length: 20 }, (_, j) => `<c r="${String.fromCharCode(66 + j)}${i + 2}"><v>${i * 20 + j}</v></c>`).join("")}</row>`).join("");
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><sheetViews><sheetView><pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="22" width="14" customWidth="1"/></cols><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>名稱</t></is></c><c r="B1" t="inlineStr"><is><t>網站</t></is></c><c r="C1" t="inlineStr"><is><t>看摘要</t></is></c></row>${rows}
  </sheetData><hyperlinks><hyperlink ref="B1" r:id="rId7" tooltip="Contoso 網站"/><hyperlink ref="C1" location="'摘要'!B3"/></hyperlinks></worksheet>`);
  zip.file("xl/worksheets/_rels/sheet1.xml.rels", rels('<Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://contoso.test/products" TargetMode="External"/>', rel("rId8", "threadedComment", "../threadedComments/threadedComment1.xml"), rel("rId9", "comments", "../comments1.xml")));
  zip.file("xl/threadedComments/threadedComment1.xml", '<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="A1" personId="{P1}" id="{C1}"><text>請確認名稱</text></threadedComment><threadedComment ref="A1" personId="{P2}" id="{C2}" parentId="{C1}"><text>已確認</text></threadedComment></ThreadedComments>');
  zip.file("xl/comments1.xml", `<comments ${NS}><authors><author>tc={C1}</author><author>王小明</author></authors><commentList><comment ref="A1" authorId="0"><text><r><t>[Threaded comment] 舊版 Excel 看到的說明</t></r></text></comment><comment ref="D5" authorId="1"><text><r><t>王小明:</t></r><r><t>\n這個數字要再核對</t></r></text></comment></commentList></comments>`);
  zip.file("xl/worksheets/sheet2.xml", `<worksheet ${NS}><sheetData><row r="3"><c r="A3" t="inlineStr"><is><t>合計</t></is></c><c r="B3"><v>100</v></c></row></sheetData></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
async function powerPointFile() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("ppt/presentation.xml", `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst></p:presentation>`);
  zip.file("ppt/_rels/presentation.xml.rels", rels(rel("rId2", "slide", "slides/slide1.xml"), rel("rId3", "slide", "slides/slide2.xml")));
  const title = (text) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const bullets = (...items) => `<p:sp><p:nvSpPr><p:cNvPr id="3" name="b"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:txBody>${items.map(([t, lvl]) => `<a:p>${lvl ? `<a:pPr lvl="${lvl}"/>` : ""}<a:r><a:t>${t}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`;
  zip.file("ppt/slides/slide1.xml", `<p:sld ${P}><p:cSld><p:spTree>${title("產品介紹")}${bullets(["第一點", 0], ["補充說明", 1])}<p:pic><p:nvPicPr><p:cNvPr id="4" name="圖" descr="架構圖"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/></p:blipFill></p:pic></p:spTree></p:cSld></p:sld>`);
  zip.file("ppt/slides/_rels/slide1.xml.rels", rels(rel("rId9", "image", "../media/image1.png")));
  zip.file("ppt/media/image1.png", PNG, { base64: true });
  zip.file("ppt/slides/slide2.xml", `<p:sld ${P}><p:cSld><p:spTree>${title("時程")}<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>階段</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>日期</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>上線</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>12 月</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

test("Excel 檔：切到文件分頁再切回來不重畫表格（大表格才不會卡）；從檔案面板重新開啟才重新讀檔", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("預算.xlsx")] } },
      read_office: { $base64: await excelFile() },
    },
  });
  await row(page, "預算.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  await view.locator(".office-sheet table").waitFor();
  await view.locator(".office-sheet table").evaluate((table) => (window.__sheetTable = table));
  const reads = () => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "read_office").length);
  assert.equal(await reads(), 1);
  // 開一份新文件，再切回 Excel 的分頁。
  await page.keyboard.press("Control+n");
  await page.waitForFunction(() => !document.querySelector(".office-view .office-sheet table"));
  await page.locator("#tab-bar .tab", { hasText: "預算.xlsx" }).click();
  await view.locator(".office-sheet table").waitFor();
  assert.equal(await view.locator(".office-sheet table").evaluate((table) => table === window.__sheetTable), true, "換回原本畫好的表格");
  assert.equal(await reads(), 1, "不用重新讀檔");
  // 從檔案面板重新開啟：重新讀檔。
  await row(page, "預算.xlsx").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "read_office").length === 2);
  await view.locator(".office-sheet table").waitFor();
  assert.equal(await view.locator(".office-sheet table").evaluate((table) => table === window.__sheetTable), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔：每個工作表一個頁籤（隱藏的不顯示），數字、日期、百分比、合併儲存格；可以複製、轉成 Markdown 表格", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("預算.xlsx")] } },
      read_office: { $base64: await excelFile() },
    },
  });
  await row(page, "預算.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  await view.locator(".office-sheet table").waitFor();
  assert.deepEqual(await view.locator(".office-sheet-tabs button").allTextContents(), ["預算", "摘要"]);
  // 只看 A～D 欄（後面是補滿畫面的空白格子）。
  const cells = await view.locator(".office-sheet tbody tr").evaluateAll((rows) => rows.flatMap((tr) => [...tr.querySelectorAll("td")].filter((td) => Number(td.dataset.c) < 4).map((td) => td.textContent)));
  assert.deepEqual(cells.slice(0, 8), ["項目", "金額", "日期", "比例", "王小明的差旅", "1234.5", "2026/07/21", "25%"]);
  assert.equal(await view.locator('.office-sheet td[colspan="2"]').textContent(), "合計", "合併儲存格");
  assert.ok(cells.includes("0.3"), "浮點數尾巴去掉");
  // 像 Excel：上面欄的字母、左邊列號，格線看得到，數字靠右。
  assert.deepEqual((await view.locator(".office-sheet thead th").allTextContents()).slice(0, 5), ["", "A", "B", "C", "D"]);
  assert.equal(await view.locator(".office-sheet tbody tr").first().locator("th").textContent(), "1");
  const cell = view.locator(".office-sheet td", { hasText: "1234.5" });
  assert.equal(await cell.evaluate((td) => getComputedStyle(td).textAlign), "right");
  assert.notEqual(await cell.evaluate((td) => getComputedStyle(td).borderRightWidth), "0px");
  // 欄寬照檔案：A 欄 20、D 欄 30 個字寬（145px、215px），沒記的欄是預設的 64px；放不下數字、日期的欄加寬到放得下（B 欄 1234.5、C 欄日期）。
  assert.deepEqual(await view.locator(".office-sheet col").evaluateAll((list) => list.slice(1, 5).map((c) => c.style.width)), ["145px", "68px", "100px", "215px"]);
  const date = view.locator(".office-sheet td", { hasText: "2026/07/21" }).locator(".sheet-cell");
  assert.ok(await date.evaluate((d) => d.scrollWidth <= d.clientWidth), "日期整個看得到");
  // 用滿整個寬度，不像文件一樣限制在中間。
  const [inner, outer] = [(await page.locator(".issue-pane .office-excel").boundingBox()).width, (await page.locator(".issue-pane .issue-scroll").boundingBox()).width];
  assert.ok(outer - inner < 2, `${inner} ${outer}`);
  // 頁籤在表格下面。
  assert.ok((await view.locator(".office-sheet-tabs").boundingBox()).y > (await view.locator(".office-sheet").boundingBox()).y);
  // 很長的格子只顯示前幾行，點一下展開、再點收回。
  const long = view.locator("td.clipped");
  await long.waitFor();
  const shut = (await long.boundingBox()).height;
  await long.click();
  assert.ok((await long.boundingBox()).height > shut + 40);
  assert.equal(await long.getAttribute("aria-expanded"), "true");
  await long.click();
  assert.equal(await long.getAttribute("aria-expanded"), "false");
  await view.screenshot({ path: process.env.SHOT ?? "/dev/null" }).catch(() => {});
  // 視窗很矮、表格放不下時：只有表格的框自己捲，外面的頁面不捲（不會有兩層捲軸），框的底在頁面裡。
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.waitForFunction(() => { const s = document.querySelector(".office-sheet"); return s && s.scrollHeight > s.clientHeight; });
  const scroll = await page.evaluate(() => {
    const outer = document.querySelector(".issue-pane .issue-scroll");
    return { outer: outer.scrollHeight - outer.clientHeight, bottom: document.querySelector(".office-sheet").getBoundingClientRect().bottom, inner: outer.getBoundingClientRect().bottom };
  });
  assert.ok(scroll.outer <= 1, JSON.stringify(scroll));
  assert.ok(scroll.bottom <= scroll.inner, JSON.stringify(scroll));
  // 框撐到頁面底下（只留一點邊）。
  assert.ok(scroll.inner - scroll.bottom < 60, JSON.stringify(scroll));
  await page.setViewportSize({ width: 1280, height: 800 });
  await view.locator(".office-sheet-tabs button", { hasText: "摘要" }).click();
  assert.deepEqual((await view.locator(".office-sheet td").allTextContents()).filter(Boolean), ["李大同", "TRUE"]);
  await view.locator(".office-sheet-tabs button", { hasText: "預算" }).click();
  await view.locator(".office-sheet-markdown").click();
  await page.waitForFunction(() => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === "預算-預算.md");
  await page.click('.statusbar [data-view="editor"]');
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("| 項目 | 金額 | 日期 | 比例 |"));
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔的 Office 預覽：預設是內建檢視，按「改用 Office 預覽」才蓋在表格的位置，選單蓋到的地方挖空，可以切回內建檢視；開不了時退回內建檢視", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("預算.xlsx"), entry("報表.xlsx")] } },
      read_office: { $base64: await excelFile() },
      office_preview_available: true,
      // 第一次（預算.xlsx）開得了，第二次（報表.xlsx）開不了。
      office_preview_open: [null, { $error: "找不到預覽元件" }],
    },
  });
  const calls = (cmd) => page.evaluate((cmd) => window.__fake.calls.filter((c) => c.cmd === cmd).map((c) => c.args), cmd);
  await row(page, "預算.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const host = view.locator(".office-preview-host");
  // 預設是內建檢視（切分頁比較順）：不開預覽，按鈕是「改用 Office 預覽」。
  const toggle = view.locator(".office-preview-toggle");
  await page.waitForFunction(() => document.querySelector(".office-preview-toggle")?.textContent.trim() === "改用 Office 預覽");
  assert.equal(await view.locator(".office-sheet table").isVisible(), true);
  assert.equal(await host.isHidden(), true);
  assert.deepEqual(await calls("office_preview_open"), []);
  await toggle.click();
  await host.waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "office_preview_place"));
  // 預覽蓋在原本表格的位置（實體像素），表格與頁籤藏起來，複製、轉成 Markdown 照樣可以用。
  const [opened] = await calls("office_preview_open");
  assert.equal(opened.path, `${ROOT}\\預算.xlsx`);
  const box = await host.boundingBox();
  const scale = await page.evaluate(() => devicePixelRatio);
  assert.ok(Math.abs(opened.area.x - box.x * scale) <= 1 && Math.abs(opened.area.w - box.width * scale) <= 2, JSON.stringify({ opened, box }));
  assert.equal(await view.locator(".office-sheet").isHidden(), true);
  assert.equal(await view.locator(".office-sheet-tabs").isHidden(), true);
  assert.equal(await view.locator(".office-sheet-copy").isVisible(), true);
  // 選單蓋到預覽：那一塊挖空。
  await page.evaluate(() => {
    const m = Object.assign(document.createElement("div"), { className: "menu", id: "test-menu" });
    const r = document.querySelector(".office-preview-host").getBoundingClientRect();
    Object.assign(m.style, { position: "fixed", left: `${r.left + 10}px`, top: `${r.top + 10}px`, width: "120px", height: "80px", background: "#eee" });
    document.body.append(m);
  });
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "office_preview_place").some((c) => c.args.holes.length));
  const hole = (await calls("office_preview_place")).findLast((a) => a.holes.length).holes[0];
  const menu = await page.locator("#test-menu").boundingBox();
  assert.ok(Math.abs(hole.x - 10 * scale) <= 1 && Math.abs(hole.w - menu.width * scale) <= 2 && Math.abs(hole.h - menu.height * scale) <= 2, JSON.stringify({ hole, menu }));
  await page.evaluate(() => document.querySelector("#test-menu").remove());
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "office_preview_place").at(-1).args.holes.length === 0);
  // 切回內建檢視：關掉預覽，表格回來。
  await view.locator(".office-preview-toggle").click();
  assert.ok((await calls("office_preview_close")).length >= 1);
  await view.locator(".office-sheet table").waitFor();
  assert.equal(await host.isHidden(), true);
  assert.equal((await view.locator(".office-preview-toggle").textContent()).trim(), "改用 Office 預覽");
  // 開不了：退回內建檢視並說明。
  await row(page, "報表.xlsx").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "office_preview_available").length === 2);
  await page.locator(".office-view .office-preview-toggle:visible").click();
  const note = page.locator(".office-view .office-preview-note", { hasText: "Office 預覽無法使用" });
  await note.waitFor();
  assert.equal(await page.locator(".office-view .office-sheet table").last().isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("從網路下載的 Excel 檔：先顯示內建檢視；按「改用 Office 預覽」才說明原因，確認解除封鎖後才改用 Office 預覽", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("下載的報表.xlsx")] } },
      read_office: { $base64: await excelFile() },
      office_preview_available: true,
      office_preview_blocked: true,
      office_preview_unblock: "cancelled",
    },
  });
  const calls = (cmd) => page.evaluate((cmd) => window.__fake.calls.filter((c) => c.cmd === cmd).map((c) => c.args), cmd);
  await row(page, "下載的報表.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  await view.locator(".office-preview-toggle").waitFor();
  // 一開始不說明封鎖（內建檢視不受影響）；按「改用 Office 預覽」才說明。
  assert.equal(await view.locator(".office-preview-note").textContent(), "");
  assert.equal(await view.locator(".office-preview-unblock").count(), 0);
  await view.locator(".office-preview-toggle").click();
  await view.locator(".office-preview-note", { hasText: "從網路下載" }).waitFor();
  // 內建檢視照樣顯示；切換按鈕停用，不去開預覽。
  assert.equal(await view.locator(".office-sheet table").isVisible(), true);
  assert.equal(await view.locator(".office-preview-toggle").isDisabled(), true);
  assert.deepEqual(await calls("office_preview_open"), []);
  // 在系統的對話框取消：什麼都不改，還可以再按一次。
  await view.locator(".office-preview-unblock").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "office_preview_unblock"));
  assert.equal(await view.locator(".office-preview-toggle").isDisabled(), true);
  assert.deepEqual(await calls("office_preview_open"), []);
  assert.equal(await page.locator("dialog.choice[open]").count(), 0, "只由系統的對話框問一次");
  // 確認：解除封鎖，改用 Office 預覽。
  await page.evaluate(() => window.__fake.respond("office_preview_unblock", "once"));
  await view.locator(".office-preview-unblock").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "office_preview_open"));
  assert.deepEqual((await calls("office_preview_unblock")).map((a) => a.path), [`${ROOT}\\下載的報表.xlsx`, `${ROOT}\\下載的報表.xlsx`]);
  assert.equal(await view.locator(".office-preview-unblock").count(), 0);
  assert.equal(await view.locator(".office-preview-toggle").isDisabled(), false);
  assert.equal(await view.locator(".office-sheet").isHidden(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔的凍結窗格、超連結與註解：凍結的列、欄捲動時不動；連結開網址或切到那一格；註解滑過、點一下顯示", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("清單.xlsx")] } },
      read_office: { $base64: await linkedExcelFile() },
    },
  });
  await row(page, "清單.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  // 凍結窗格：捲到右下，第一列與 A 欄還在原來的位置。
  const head = sheet.locator("td", { hasText: "名稱" });
  const firstCol = sheet.locator("td", { hasText: "項目 40" });
  const before = await head.boundingBox();
  await sheet.evaluate((el) => el.scrollTo(400, 600));
  await page.waitForTimeout(100);
  const after = await head.boundingBox();
  assert.ok(Math.abs(after.x - before.x) <= 1 && Math.abs(after.y - before.y) <= 1, JSON.stringify({ before, after }));
  assert.ok(Math.abs((await firstCol.boundingBox()).x - before.x) <= 1, "A 欄捲動後不動");
  const rowNumber = await sheet.locator("tbody th").first().boundingBox();
  assert.ok(before.x >= rowNumber.x + rowNumber.width - 1, "A 欄在列號的右邊，沒被蓋住");
  assert.ok(await head.evaluate((td) => document.elementFromPoint(td.getBoundingClientRect().x + 10, td.getBoundingClientRect().y + 5) === td || td.contains(document.elementFromPoint(td.getBoundingClientRect().x + 10, td.getBoundingClientRect().y + 5))), "A1 在最上面看得到");
  await sheet.evaluate((el) => el.scrollTo(0, 0));
  // 網址：照一般連結開（交給系統的瀏覽器）。
  // 凍結的列裡延伸到右邊的連結也留在第一列。
  const toSummary = await sheet.locator("a.sheet-link", { hasText: "看摘要" }).boundingBox();
  assert.ok(Math.abs(toSummary.y - before.y) <= 12, JSON.stringify({ toSummary, before }));
  const site = sheet.locator("a.sheet-link", { hasText: "網站" });
  assert.equal(await site.getAttribute("title"), "Contoso 網站");
  await site.click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_external"));
  assert.equal((await page.evaluate(() => window.__fake.calls.find((c) => c.cmd === "open_external").args.url)), "https://contoso.test/products");
  // 活頁簿裡的位置：切到「摘要」、標出 B3。
  await sheet.locator("a.sheet-link", { hasText: "看摘要" }).click();
  await sheet.locator("td.sheet-target", { hasText: "100" }).waitFor();
  assert.equal(await view.locator('.office-sheet-tabs button[aria-selected="true"]').textContent(), "摘要");
  // 註解：新版的對話式註解（含回覆）取代舊版的說明；舊版註解去掉開頭的作者。
  await view.locator(".office-sheet-tabs button", { hasText: "清單" }).click();
  const popup = view.locator(".sheet-comment-box");
  await sheet.locator("td", { hasText: "名稱" }).locator(".sheet-comment").hover();
  await popup.waitFor();
  assert.equal(await popup.textContent(), "王小明：請確認名稱\n\n李大同：已確認");
  const note = sheet.locator("td.commented", { hasText: /^62$/ }).locator(".sheet-comment");
  await note.click();
  assert.equal(await popup.textContent(), "王小明：這個數字要再核對");
  await page.mouse.move(5, 5);
  assert.equal(await popup.isVisible(), true, "點過之後固定顯示");
  await page.keyboard.press("Escape");
  assert.equal(await popup.isHidden(), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("寬視窗：Excel 的表格與 Office 預覽撐滿分頁的寬度，不受「預覽寬度」設定限制", async () => {
  const { page, context, errors } = await open({
    viewport: { width: 1920, height: 1080 },
    settings: { previewWidth: "narrow" },
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("清單.xlsx"), entry("預算.xlsx")] } },
      read_office: [{ $base64: await linkedExcelFile() }, { $base64: await excelFile() }],
      office_preview_available: true,
    },
  });
  const pane = page.locator(".issue-pane .issue-scroll").last();
  await row(page, "清單.xlsx").click();
  const sheet = page.locator(".office-view .office-sheet").last();
  await sheet.locator("table").waitFor();
  const [outer, inner] = [await pane.boundingBox(), await sheet.boundingBox()];
  assert.ok(outer.width - inner.width <= 40, JSON.stringify({ outer, inner }));
  // 內容很少的工作表也和 Excel 一樣滿版：表格區撐滿高度（頁籤在最下面），後面畫空白的格子補滿。
  await page.locator(".office-view .office-sheet-tabs button", { hasText: "摘要" }).last().click();
  await sheet.locator("td", { hasText: "合計" }).waitFor();
  const [frame, grid] = [await sheet.boundingBox(), await sheet.locator("table").boundingBox()];
  assert.ok(frame.height > outer.height - 160, JSON.stringify({ frame, outer }));
  assert.ok(grid.height >= frame.height - 30 && grid.width >= frame.width - 30, JSON.stringify({ frame, grid }));
  await row(page, "預算.xlsx").click();
  const host = page.locator(".office-view .office-preview-host").last();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "office_preview_available").length === 2);
  await page.locator(".office-view .office-preview-toggle:visible").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "office_preview_place"));
  const [outer2, box] = [await pane.boundingBox(), await host.boundingBox()];
  assert.ok(outer2.width - box.width <= 40 && box.height > outer2.height - 160, JSON.stringify({ outer2, box }));
  assert.deepEqual(errors, []);
  await context.close();
});

test("讀不到的 Word 檔（加密、權限保護或舊版格式）：說明原因，照樣可以用 Office 預覽", async () => {
  // OLE 複合文件的開頭（加密的 Office 檔、舊版的 .doc 都是）。
  const cfb = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]).toString("base64");
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("受保護的報告.docx")] } },
      read_office: { $base64: cfb },
      office_preview_available: true,
    },
  });
  await row(page, "受保護的報告.docx").click();
  const content = page.locator(".office-view .office-view-content").last();
  await content.locator(".office-preview-host").waitFor();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "office_preview_open"));
  assert.equal(await content.locator(".office-view-error").isHidden(), true);
  await content.locator(".office-preview-toggle").click();
  const error = content.locator(".office-view-error");
  await error.waitFor();
  assert.match(await error.textContent(), /加密或權限保護/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("從網路下載的檔案：在系統的對話框勾「以後一律自動解除」之後，下一個下載的檔案按「改用 Office 預覽」不再詢問，直接解除封鎖並預覽", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("下載的報表.xlsx"), entry("下載的預算.xlsx")] } },
      read_office: { $base64: await excelFile() },
      office_preview_available: true,
      office_preview_blocked: true,
      office_preview_unblock: "always",
    },
  });
  const calls = (cmd) => page.evaluate((cmd) => window.__fake.calls.filter((c) => c.cmd === cmd).map((c) => c.args.path), cmd);
  await row(page, "下載的報表.xlsx").click();
  const view = page.locator(".office-view .office-view-content").last();
  await view.locator(".office-preview-toggle").click();
  await view.locator(".office-preview-unblock").click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "office_preview_open"));
  // 下一個下載的檔案：不問，直接解除封鎖並預覽。
  await row(page, "下載的預算.xlsx").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "office_preview_available").length === 2);
  assert.deepEqual(await calls("office_preview_unblock"), [`${ROOT}\\下載的報表.xlsx`], "Excel 先顯示內建檢視，還不用解除");
  await page.locator(".office-view .office-preview-toggle:visible").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "office_preview_open").length === 2);
  assert.deepEqual(await calls("office_preview_unblock"), [`${ROOT}\\下載的報表.xlsx`, `${ROOT}\\下載的預算.xlsx`]);
  assert.equal(await page.locator("dialog.choice[open]").count(), 0);
  assert.equal(await page.locator(".office-view .office-preview-unblock").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔的縮放：按鈕、Ctrl+=／Ctrl+-／Ctrl+0、Ctrl+滾輪；凍結窗格照樣對齊，編輯區字級不變", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("清單.xlsx")] } },
      read_office: { $base64: await linkedExcelFile() },
    },
  });
  await row(page, "清單.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  const zoomOf = () => sheet.locator("table").evaluate((t) => t.style.zoom);
  const level = view.locator(".sheet-zoom-level");
  assert.equal((await level.textContent()).trim(), "100%");
  await view.locator(".sheet-zoom-in").click();
  assert.equal(await zoomOf(), "1.1");
  assert.equal((await level.textContent()).trim(), "110%");
  // 看著工作表時，Ctrl+= 縮放表格，不是調整編輯區的字級。
  const fontBefore = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--editor-font-size"));
  await sheet.click({ position: { x: 300, y: 200 } });
  await page.keyboard.press("Control+Equal");
  await page.waitForFunction(() => document.querySelector(".office-sheet table")?.style.zoom === "1.25");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--editor-font-size")), fontBefore);
  // 放大後捲動：凍結的第一列、A 欄還是在原位（sticky 的位置換算過縮放）。
  const head = sheet.locator("td", { hasText: "名稱" });
  const before = await head.boundingBox();
  await sheet.evaluate((el) => el.scrollTo(300, 400));
  await page.waitForTimeout(100);
  const after = await head.boundingBox();
  assert.ok(Math.abs(after.x - before.x) <= 2 && Math.abs(after.y - before.y) <= 2, JSON.stringify({ before, after }));
  const rowNumber = await sheet.locator("tbody th").first().boundingBox();
  assert.ok(after.x >= rowNumber.x + rowNumber.width - 2, "A 欄沒被列號蓋住");
  // Ctrl+滾輪縮小，Ctrl+0 回到 100%。
  const box = await sheet.boundingBox();
  await page.mouse.move(box.x + 300, box.y + 200);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelector(".office-sheet table")?.style.zoom === "1.1");
  await page.keyboard.press("Control+0");
  await page.waitForFunction(() => document.querySelector(".office-sheet table")?.style.zoom === "1");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔的凍結窗格可以調整：點一下儲存格再選「凍結窗格」、凍結首列、凍結首欄、取消凍結", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("清單.xlsx")] } },
      read_office: { $base64: await linkedExcelFile() },
    },
  });
  await row(page, "清單.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  const frozen = () => sheet.evaluate((el) => ({ rows: el.querySelectorAll("tbody tr.frozen-row").length, cols: el.querySelectorAll("thead th.frozen-col").length }));
  // 檔案裡凍結了第一列與 A 欄。
  assert.deepEqual(await frozen(), { rows: 1, cols: 1 });
  const menu = async (label) => {
    await view.locator(".sheet-freeze").click();
    await page.locator(".menu:popover-open").getByText(label, { exact: false }).first().click();
  };
  // 點 C4 再凍結：上面三列、左邊兩欄固定。
  await sheet.locator("tbody tr").nth(3).locator('td[data-c="2"]').click();
  assert.equal(await sheet.locator("td.sheet-selected").count(), 1);
  await menu("C4 的上方與左邊");
  assert.deepEqual(await frozen(), { rows: 3, cols: 2 });
  // 捲動後 B3 還在原位。
  const b3 = sheet.locator("tbody tr").nth(2).locator('td[data-c="1"]');
  const before = await b3.boundingBox();
  await sheet.evaluate((el) => el.scrollTo(400, 600));
  await page.waitForTimeout(100);
  const after = await b3.boundingBox();
  assert.ok(Math.abs(after.x - before.x) <= 1 && Math.abs(after.y - before.y) <= 1, JSON.stringify({ before, after }));
  await menu("凍結首列");
  assert.deepEqual(await frozen(), { rows: 1, cols: 0 });
  await menu("凍結首欄");
  assert.deepEqual(await frozen(), { rows: 0, cols: 1 });
  await menu("取消凍結窗格");
  assert.deepEqual(await frozen(), { rows: 0, cols: 0 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔可以調整欄寬、列高：拖曳邊界、按兩下自動調整、還原；縮放時也對", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("清單.xlsx")] } },
      read_office: { $base64: await linkedExcelFile() },
    },
  });
  await row(page, "清單.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  const reset = view.locator(".sheet-resize-reset");
  assert.equal(await reset.isVisible(), false);
  // 放大到 150%（110、125、150）：拖曳的距離是畫面上的距離。
  for (let i = 0; i < 3; i++) await view.locator(".sheet-zoom-in").click();
  assert.equal(await view.locator(".sheet-zoom-level").textContent(), "150%");
  await sheet.evaluate((el) => el.scrollTo(0, 0));
  const colB = sheet.locator("thead th").nth(2);
  const row3 = sheet.locator("tbody tr").nth(2);
  const drag = async (handle, dx, dy) => {
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2);
    await page.mouse.move(x + dx, y + dy);
    assert.equal(await page.locator(".sheet-resize-guide").count(), 1);
    assert.match(await page.locator(".sheet-resize-tip").textContent(), /\d+ 像素/);
    await page.mouse.up();
    assert.equal(await page.locator(".sheet-resize-guide, .sheet-resize-tip").count(), 0);
  };
  // 拖曳 B 欄右邊界 150px（縮放 150%，所以寬 100px）。
  const b = (await colB.boundingBox()).width;
  await drag(colB.locator(".sheet-resize-col"), 150, 0);
  const b2 = (await colB.boundingBox()).width;
  assert.ok(Math.abs(b2 - b - 150) <= 3, JSON.stringify({ b, b2 }));
  assert.equal(await reset.isVisible(), true);
  // 其他欄不變（A 欄寬度一樣）。
  const a1 = (await sheet.locator("thead th").nth(1).boundingBox()).width;
  // 第 3 列拉高 60px。
  const h = (await row3.boundingBox()).height;
  await drag(row3.locator("th .sheet-resize-row"), 0, 60);
  const h2 = (await row3.boundingBox()).height;
  assert.ok(Math.abs(h2 - h - 60) <= 3, JSON.stringify({ h, h2 }));
  assert.equal((await sheet.locator("thead th").nth(1).boundingBox()).width, a1);
  // 換工作表再回來：調整的大小還在。
  await view.locator(".office-sheet-tabs button", { hasText: "摘要" }).click();
  await view.locator(".office-sheet-tabs button", { hasText: "清單" }).click();
  assert.ok(Math.abs((await colB.boundingBox()).width - b2) <= 1);
  // 按兩下自動調整：欄寬配合內容（比拉寬的 100px 窄、比 0 寬）。
  // 真的滑鼠按兩下時常會移動一兩個像素：照樣算按兩下（不當成拖曳）。
  const edge = await colB.locator(".sheet-resize-col").boundingBox();
  const ex = edge.x + edge.width / 2;
  const ey = edge.y + edge.height / 2;
  await page.mouse.move(ex, ey);
  await page.mouse.down();
  await page.mouse.move(ex + 1, ey);
  await page.mouse.up();
  await page.mouse.move(ex + 2, ey + 1);
  await page.mouse.down();
  await page.mouse.up();
  const fit = (await colB.boundingBox()).width;
  assert.ok(fit > 20 && fit < b2, JSON.stringify({ fit, b2 }));
  const text = await sheet.locator('tbody td[data-c="1"] .sheet-cell').evaluateAll((cells) => cells.filter((c) => c.textContent.trim()).map((c) => ({ text: c.textContent, sw: c.scrollWidth, cw: c.clientWidth, fits: c.scrollWidth <= c.clientWidth + 1, td: c.parentElement.className })));
  assert.ok(text.every((c) => c.fits), JSON.stringify(text));
  // 還原：回到原本的大小，按鈕藏起來。
  await reset.click();
  assert.ok(Math.abs((await colB.boundingBox()).width - b) <= 1);
  assert.ok(Math.abs((await row3.boundingBox()).height - h) <= 1);
  assert.equal(await reset.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作表很多、名稱很長時：頁籤列可以用 ◀ ▶、滾輪捲動，所有工作表的清單可以切換；長名稱截短", async () => {
  const zip = new JSZip();
  const names = ["專案總覽", "測試情境與驗收標準", "環境配置", ...Array.from({ length: 9 }, (_, i) => `測試結果與監控結果（Contoso-API-${String(i + 1).padStart(2, "0")}-產品服務查詢）`)];
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(...names.map((_, i) => rel(`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`))));
  names.forEach((n, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${n}</t></is></c></row></sheetData></worksheet>`));
  const { page, context, errors } = await open({
    viewport: { width: 1280, height: 800 },
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("清單.xlsx")] } },
      read_office: { $base64: (await zip.generateAsync({ type: "nodebuffer" })).toString("base64") },
    },
  });
  await row(page, "清單.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const bar = view.locator(".office-sheet-bar");
  const tabs = bar.locator(".office-sheet-tabs");
  await view.locator(".office-sheet table").waitFor();
  assert.equal(await tabs.locator("button").count(), names.length);
  // 太多放不下：有 ◀ ▶；一開始在最左邊，◀ 不能按。頁籤列沒有捲軸。
  assert.equal(await bar.locator(".office-sheet-prev").isVisible(), true);
  assert.equal(await bar.locator(".office-sheet-prev").isDisabled(), true);
  assert.equal(await tabs.evaluate((el) => el.offsetHeight - el.clientHeight), 0);
  // 長名稱截短，滑過看得到全名。
  const long = tabs.locator("button").nth(3);
  assert.ok((await long.boundingBox()).width <= 321);
  assert.equal(await long.getAttribute("title"), names[3]);
  // ▶ 捲動頁籤。
  await bar.locator(".office-sheet-next").click();
  await page.waitForFunction(() => document.querySelector(".office-sheet-tabs").scrollLeft > 0);
  await bar.locator(".office-sheet-prev:not(:disabled)").waitFor();
  // 滾輪也可以捲動。
  const before = await tabs.evaluate((el) => el.scrollLeft);
  await tabs.hover();
  await page.mouse.wheel(0, 300);
  await page.waitForFunction((x) => document.querySelector(".office-sheet-tabs").scrollLeft > x, before);
  // 所有工作表的清單：選最後一個，切過去並捲到看得到。
  await bar.locator(".office-sheet-list").click();
  const menu = page.locator(".menu:popover-open");
  assert.equal(await menu.locator('[role="menuitemradio"]').count(), names.length);
  await menu.getByText(names[names.length - 1]).click();
  const last = tabs.locator("button").last();
  assert.equal(await last.getAttribute("aria-selected"), "true");
  assert.equal(await view.locator(".office-sheet td").first().textContent(), names[names.length - 1]);
  await page.waitForTimeout(400);
  const [tb, lb] = [await tabs.boundingBox(), await last.boundingBox()];
  assert.ok(lb.x >= tb.x - 1 && lb.x + lb.width <= tb.x + tb.width + 1, JSON.stringify({ tb, lb }));
  await bar.locator(".office-sheet-next:disabled").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

/** 可以編輯的活頁簿：共用字串、數字格式（#,##0.00）、日期格式、公式，還有一個 oMarker 不讀的檔案（存回時要原樣保留）。 */
async function editableExcelFile(extraRows = "") {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<workbook ${NS}><sheets><sheet name="庫存" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="合計">庫存!$B$3</definedName></definedNames></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(rel("rId1", "worksheet", "worksheets/sheet1.xml"), rel("rId2", "sharedStrings", "sharedStrings.xml"), rel("rId3", "styles", "styles.xml")));
  zip.file("xl/sharedStrings.xml", `<sst ${NS}><si><t>名稱</t></si><si><t>數量</t></si><si><t>日期</t></si><si><t>產品 A</t></si><si><t>合計</t></si></sst>`);
  zip.file("xl/styles.xml", `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="yyyy/m/d"/></numFmts><fonts><font/></fonts><fills><fill/></fills><borders><border/></borders><cellXfs><xf numFmtId="0"/><xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><cols><col min="1" max="4" width="16" customWidth="1"/></cols><sheetData>
    <row r="1" spans="1:3"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
    <row r="2" spans="1:3"><c r="A2" t="s"><v>3</v></c><c r="B2" s="1"><v>1234.5</v></c><c r="C2" s="2"><v>46000</v></c></row>
    <row r="3" spans="1:2"><c r="A3" t="s"><v>4</v></c><c r="B3" s="1"><f>SUM(B2:B2)</f><v>1234.5</v></c></row>${extraRows}
  </sheetData></worksheet>`);
  zip.file("xl/drawings/drawing1.xml", "<keep>圖表</keep>");
  return zip.generateAsync({ type: "nodebuffer" });
}

test("專案裡的 Excel 檔可以在內建檢視裡修改並存回：打字、按兩下、Delete、復原、Ctrl+S；公式不能改；改過的檔案衝突時問；關分頁前問", async () => {
  const original = await editableExcelFile();
  const { createHash } = await import("node:crypto");
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("庫存.xlsx")] } },
      read_office: { $base64: original.toString("base64") },
      save_sheet: { kind: "saved", hash: "h2" },
    },
  });
  await row(page, "庫存.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  assert.equal(await sheet.getAttribute("data-editable"), "true");
  const save = view.locator(".sheet-save");
  const dirty = view.locator(".sheet-save.sheet-dirty");
  assert.equal(await save.isDisabled(), true);
  assert.equal(await dirty.isVisible(), false);
  const cell = (r, c) => sheet.locator("tbody tr").nth(r).locator(`td[data-c="${c}"]`);
  const editor = sheet.locator("textarea.sheet-editor:not(.idle)");

  // 按兩下 A2：編輯框顯示原本的內容；改掉後按 Enter，移到 A3。
  await cell(1, 0).dblclick();
  await editor.waitFor();
  assert.equal(await editor.inputValue(), "產品 A");
  await editor.fill("產品 B");
  await page.keyboard.press("Enter");
  assert.equal(await editor.count(), 0);
  assert.equal(await cell(1, 0).textContent(), "產品 B");
  assert.equal(await cell(2, 0).evaluate((td) => td.classList.contains("sheet-selected")), true);
  assert.match(await dirty.textContent(), /儲存（1 格）/);
  assert.equal(await save.isDisabled(), false);

  // 點 B2 直接打字：取代內容；Tab 確定、往右。數字照格子的格式顯示。
  await cell(1, 1).click();
  await page.keyboard.type("2000");
  await page.keyboard.press("Tab");
  assert.equal(await cell(1, 1).textContent(), "2,000.00");
  assert.equal(await cell(1, 2).evaluate((td) => td.classList.contains("sheet-selected")), true);
  // C2 是日期格式：F2 改日期。
  await page.keyboard.press("F2");
  await editor.fill("2026/12/13");
  await page.keyboard.press("Enter");
  assert.equal(await cell(1, 2).textContent(), "2026/12/13");
  // 空白的 D5（那一列原本沒有資料）。
  await cell(4, 3).click();
  await page.keyboard.insertText("新的");
  await page.keyboard.press("Enter");
  assert.equal(await cell(4, 3).textContent(), "新的");
  // B3 是公式：不能改，說明公式。
  await cell(2, 1).click();
  await page.keyboard.press("F2");
  assert.equal(await editor.count(), 0);
  await page.locator(".toast", { hasText: "=SUM(B2:B2)" }).waitFor();
  // Delete 清空 A3，Ctrl+Z 復原。
  await cell(2, 0).click();
  await page.keyboard.press("Delete");
  assert.equal(await cell(2, 0).textContent(), "");
  assert.match(await dirty.textContent(), /儲存（5 格）/);
  await page.keyboard.press("Control+z");
  assert.equal(await cell(2, 0).textContent(), "合計");
  assert.match(await dirty.textContent(), /儲存（4 格）/);
  // Esc 取消編輯。
  await cell(1, 0).dblclick();
  await editor.fill("不要的");
  await page.keyboard.press("Escape");
  assert.equal(await cell(1, 0).textContent(), "產品 B");

  // Ctrl+S 存回：只改有編輯的格子，其他（共用字串、公式、圖表、名稱定義）原樣保留；開啟時重新計算公式。
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_sheet"));
  const saved = (await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").map((c) => c.args)))[0];
  assert.equal(saved.path, at("庫存.xlsx"));
  assert.equal(saved.expected, createHash("sha256").update(original).digest("hex"));
  assert.equal(saved.force, false);
  const out = await JSZip.loadAsync(Buffer.from(saved.dataBase64, "base64"));
  const xml = await out.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(xml, /<c r="A2" t="inlineStr"><is><t>產品 B<\/t><\/is><\/c>/);
  assert.match(xml, /<c r="B2" s="1"><v>2000<\/v><\/c>/);
  assert.match(xml, /<c r="C2" s="2"><v>46369<\/v><\/c>/);
  assert.match(xml, /<row r="5"><c r="D5" t="inlineStr"><is><t>新的<\/t><\/is><\/c><\/row>/);
  assert.match(xml, /<c r="A3" t="s"><v>4<\/v><\/c><c r="B3" s="1"><f>SUM\(B2:B2\)<\/f><v>1234.5<\/v><\/c>/);
  const book = await out.file("xl/workbook.xml").async("string");
  assert.match(book, /^<\?xml version="1.0" encoding="UTF-8" standalone="yes"\?>/);
  assert.match(book, /<\/definedNames><calcPr fullCalcOnLoad="1"\/><\/workbook>/);
  assert.equal(await out.file("xl/drawings/drawing1.xml").async("string"), "<keep>圖表</keep>");
  assert.equal(await out.file("xl/sharedStrings.xml").async("string"), await (await JSZip.loadAsync(original)).file("xl/sharedStrings.xml").async("string"));
  await dirty.waitFor({ state: "hidden" });
  assert.equal(await save.isDisabled(), true);
  assert.equal(await dirty.isVisible(), false);

  // 檔案在別的地方改過：問要不要覆蓋；覆蓋時用上次存好的雜湊、force。
  await page.evaluate(() => window.__fake.respond("save_sheet", { kind: "conflict" }, { kind: "saved", hash: "h3" }));
  await cell(1, 0).click();
  await page.keyboard.type("產品 C");
  await page.keyboard.press("Enter");
  await save.click();
  const dialog = page.locator("dialog.choice[open]");
  await dialog.getByText("在其他地方改過了").waitFor();
  await dialog.getByRole("button", { name: "仍然覆蓋", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").length === 3);
  const again = (await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").map((c) => c.args))).slice(1);
  assert.deepEqual(again.map((a) => [a.expected, a.force]), [["h2", false], ["h2", true]]);
  await dirty.waitFor({ state: "hidden" });

  // 還沒存就關分頁：先問；取消時分頁還在，不儲存時關掉。
  await cell(1, 0).click();
  await page.keyboard.type("產品 D");
  await page.keyboard.press("Enter");
  const tab = page.locator("#tab-bar .tab", { hasText: "庫存.xlsx" });
  await tab.hover();
  await tab.locator(".tab-close").click();
  await dialog.getByText("儲存「庫存.xlsx」的變更？").waitFor();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await tab.count(), 1);
  await tab.hover();
  await tab.locator(".tab-close").click();
  await dialog.getByRole("button", { name: "不儲存", exact: true }).click();
  await tab.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").length), 3);
  assert.deepEqual(errors, []);
  await context.close();
});

test("長文字延伸到右邊的空格子上時，點那些空格子選的是空格子：可以打字、按兩下編輯；點文字本身選有文字的那一格", async () => {
  const long = "這是一段很長很長的說明文字，會延伸到右邊好幾個空白的格子上面";
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("庫存.xlsx")] } },
      read_office: { $base64: (await editableExcelFile(`<row r="4"><c r="A4" t="inlineStr"><is><t>${long}</t></is></c></row>`)).toString("base64") },
      save_sheet: { kind: "saved", hash: "h2" },
    },
  });
  await row(page, "庫存.xlsx").click();
  const sheet = page.locator(".office-view .office-sheet");
  await sheet.locator("table").waitFor();
  const cell = (r, c) => sheet.locator("tbody tr").nth(r).locator(`td[data-c="${c}"]`);
  const selected = (r, c) => cell(r, c).evaluate((td) => td.classList.contains("sheet-selected"));
  assert.equal(await cell(3, 0).evaluate((td) => td.classList.contains("spill")), true);
  // 點 C4 的中間（被 A4 的文字蓋住）：選到 C4，框看得到（畫在文字上面）。
  const box = await cell(3, 2).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await selected(3, 2), true);
  assert.equal(await selected(3, 0), false);
  const onTop = await page.evaluate(([x, y]) => getComputedStyle(document.querySelector("td.sheet-selected"), "::after").borderTopWidth, [box.x, box.y]);
  assert.equal(onTop, "2px");
  await page.keyboard.insertText("新的");
  await page.keyboard.press("Enter");
  assert.equal(await cell(3, 2).textContent(), "新的");
  // 按兩下 B4（也被蓋住）：編輯 B4。
  const b = await cell(3, 1).boundingBox();
  await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
  const editor = sheet.locator("textarea.sheet-editor:not(.idle)");
  await editor.waitFor();
  assert.equal(await editor.inputValue(), "");
  await editor.fill("備註");
  await page.keyboard.press("Enter");
  assert.equal(await cell(3, 1).textContent(), "備註");
  assert.equal(await cell(3, 0).textContent(), long);
  // 點 A4 本身：選 A4。
  const a = await cell(3, 0).boundingBox();
  await page.mouse.click(a.x + 10, a.y + a.height / 2);
  assert.equal(await selected(3, 0), true);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔的插入、刪除列：「列」按鈕與列號的右鍵選單；公式、合併儲存格、註解、別的工作表與名稱定義跟著移動；Ctrl+Z 復原；存檔時一起存", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("訂單.xlsx")] } },
      read_office: { $base64: (await rowsExcelFile()).toString("base64") },
      save_sheet: { kind: "saved", hash: "h2" },
    },
  });
  await row(page, "訂單.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  const cell = (r, c) => sheet.locator("tbody tr").nth(r).locator(`td[data-c="${c}"]`);
  const column = async (c, n) => {
    const out = [];
    for (let r = 0; r < n; r++) out.push(await cell(r, c).textContent());
    return out;
  };
  const done = (text) => page.locator(".toast, [role=status]", { hasText: text }).last().waitFor({ state: "attached" });
  const menu = async (label, after) => {
    await view.locator(".sheet-rows").click();
    await page.locator(".menu:popover-open").getByText(label).click();
    await done(after);
  };
  // 還沒點儲存格：說明要先點一下。
  await view.locator(".sheet-rows").click();
  await page.locator(".menu:popover-open").getByText("先點一下儲存格").waitFor();
  await page.keyboard.press("Escape");

  // 點 A3，在上方插入一列：第 3 列空白，下面的往下移；「儲存」變成可以按。
  await cell(2, 0).click();
  await menu("在第 3 列上方插入一列", "已在第 3 列插入一列");
  assert.deepEqual(await column(0, 5), ["名稱", "產品 A", "", "產品 B", "合計"]);
  assert.equal(await cell(2, 0).evaluate((td) => td.classList.contains("sheet-selected")), true);
  assert.equal(await view.locator(".sheet-save.sheet-dirty").isVisible(), true);
  // 合併儲存格（D1:D3 跨過插入的位置，變成 D1:D4）、註解（B3 → B4）跟著移動。
  assert.equal(await cell(0, 3).getAttribute("rowspan"), "4");
  assert.equal(await cell(3, 1).evaluate((td) => td.classList.contains("commented")), true);
  // 新的列可以打字。
  await page.keyboard.insertText("產品 C");
  await page.keyboard.press("Tab");
  await page.keyboard.insertText("5");
  await page.keyboard.press("Enter");

  // 列號上按右鍵刪除第 2 列（產品 A）。
  await sheet.locator("tbody tr").nth(1).locator("th").click({ button: "right" });
  await page.locator(".menu:popover-open").getByText("刪除第 2 列").click();
  await done("已刪除第 2 列");
  assert.deepEqual(await column(0, 4), ["名稱", "產品 C", "產品 B", "合計"]);
  // Ctrl+Z：回到刪除之前（打的字還在）。
  await cell(0, 0).click();
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll(".office-sheet tbody tr")[1]?.textContent.includes("產品 A"));
  assert.deepEqual(await column(0, 5), ["名稱", "產品 A", "產品 C", "產品 B", "合計"]);
  assert.equal(await cell(2, 1).textContent(), "5");
  // 再刪一次第 2 列，存檔。
  await cell(1, 0).click();
  await menu("刪除第 2 列", "已刪除第 2 列");
  await page.waitForFunction(() => !document.querySelectorAll(".office-sheet tbody tr")[1]?.textContent.includes("產品 A"));
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_sheet"));
  const saved = (await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").map((c) => c.args)))[0];
  const out = await JSZip.loadAsync(Buffer.from(saved.dataBase64, "base64"));
  const xml = await out.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(xml, /<row r="2"><c r="A2" t="inlineStr"><is><t>產品 C<\/t><\/is><\/c><c r="B2"><v>5<\/v><\/c><\/row>/);
  assert.match(xml, /<row r="3"><c r="A3" t="s"><v>2<\/v><\/c><c r="B3"><v>20<\/v><\/c><c r="C3"><f>B3\*2<\/f><v>40<\/v><\/c><\/row>/);
  // 合計：範圍縮小；共用公式展開成每一格自己的公式；刪掉的格子變成 #REF!。
  assert.match(xml, /<c r="B4"><f>SUM\(B2:B3\)<\/f>/);
  assert.match(xml, /<c r="C4"><f>#REF!\+C3<\/f>/);
  assert.match(xml, /<mergeCell ref="D1:D3"\/>/);
  const comments = await out.file("xl/comments1.xml").async("string");
  assert.match(comments, /<comment ref="B3"/);
  // 別的工作表、名稱定義裡指到「訂單」的參照。
  assert.match(await out.file("xl/worksheets/sheet2.xml").async("string"), /<f>訂單!B4\+訂單!A1<\/f>/);
  assert.match(await out.file("xl/workbook.xml").async("string"), /<definedName name="合計">訂單!\$B\$4<\/definedName>/);
  // 存好後「儲存」變灰。
  await view.locator(".sheet-save:not(.sheet-dirty)").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

/** 插入、刪除列用的活頁簿：公式（含共用公式）、合併儲存格、註解，另一個工作表與名稱定義指到這個工作表。 */
async function rowsExcelFile() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="訂單" sheetId="1" r:id="rId1"/><sheet name="摘要" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="合計">訂單!$B$4</definedName></definedNames></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", rels(rel("rId1", "worksheet", "worksheets/sheet1.xml"), rel("rId2", "worksheet", "worksheets/sheet2.xml"), rel("rId3", "sharedStrings", "sharedStrings.xml")));
  zip.file("xl/sharedStrings.xml", `<sst ${NS}><si><t>名稱</t></si><si><t>產品 A</t></si><si><t>產品 B</t></si><si><t>合計</t></si><si><t>分類</t></si></sst>`);
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="D1" t="s"><v>4</v></c></row>
    <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>10</v></c><c r="C2"><f t="shared" si="0" ref="C2:C3">B2*2</f><v>20</v></c></row>
    <row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>20</v></c><c r="C3"><f t="shared" si="0"/><v>40</v></c></row>
    <row r="4"><c r="A4" t="s"><v>3</v></c><c r="B4"><f>SUM(B2:B3)</f><v>30</v></c><c r="C4"><f>C2+C3</f><v>60</v></c></row>
  </sheetData><mergeCells count="1"><mergeCell ref="D1:D3"/></mergeCells></worksheet>`);
  zip.file("xl/worksheets/_rels/sheet1.xml.rels", rels(rel("rId1", "comments", "../comments1.xml")));
  zip.file("xl/comments1.xml", `<comments ${NS}><authors><author>王小明</author></authors><commentList><comment ref="B3" authorId="0"><text><t>確認數量</t></text></comment></commentList></comments>`);
  zip.file("xl/worksheets/sheet2.xml", `<worksheet ${NS}><sheetData><row r="1"><c r="A1"><f>訂單!B4+訂單!A1</f><v>30</v></c></row></sheetData></worksheet>`);
  return zip.generateAsync({ type: "nodebuffer" });
}

test("Excel 檔可以貼上從 Excel 複製的範圍：從選到的格子開始填，公式的格子跳過，超出表格的也畫出來；Ctrl+Z 一次復原", async () => {
  const original = await editableExcelFile();
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("庫存.xlsx")] } },
      read_office: { $base64: original.toString("base64") },
      save_sheet: { kind: "saved", hash: "h2" },
    },
  });
  await row(page, "庫存.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  const sheet = view.locator(".office-sheet");
  await sheet.locator("table").waitFor();
  const cell = (r, c) => sheet.locator("tbody tr").nth(r).locator(`td[data-c="${c}"]`);
  const paste = (text) =>
    page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
  const dirty = view.locator(".sheet-save.sheet-dirty");

  // 從 A2 開始貼上 3 列 2 欄（Excel 複製的格式）：B3 是公式，跳過並說明。
  await cell(1, 0).click();
  await paste("王小明\t5\r\n李大同\t7\r\n\"有換行\n的格子\"\t9\r\n");
  await page.locator(".toast", { hasText: "有 1 格是公式，沒有貼上" }).waitFor();
  assert.deepEqual(await Promise.all([cell(1, 0), cell(1, 1), cell(2, 0), cell(2, 1), cell(3, 0), cell(3, 1)].map((c) => c.textContent())), [
    "王小明", "5.00", "李大同", "1,234.50", "有換行\n的格子", "9",
  ]);
  assert.match(await dirty.textContent(), /儲存（5 格）/);

  // 貼到畫好的表格外面：重畫，看得到最後一列。
  const rows = await sheet.locator("tbody tr").count();
  await cell(4, 3).click();
  await paste(Array.from({ length: rows + 5 }, (_, i) => `項目 ${i + 1}`).join("\n"));
  await cell(4 + rows + 4, 3).waitFor();
  assert.equal(await cell(4 + rows + 4, 3).textContent(), `項目 ${rows + 5}`);
  assert.equal(await cell(4, 3).evaluate((td) => td.classList.contains("sheet-selected")), true, "選到的格子不變");

  // Ctrl+Z：整塊一次復原；再按一次復原上一次貼上。
  await page.keyboard.press("Control+z");
  assert.equal(await cell(4, 3).textContent(), "");
  assert.match(await dirty.textContent(), /儲存（5 格）/);
  await page.keyboard.press("Control+z");
  assert.equal(await cell(1, 0).textContent(), "產品 A");
  assert.equal(await cell(2, 0).textContent(), "合計");
  await dirty.waitFor({ state: "hidden" });

  // 編輯中貼上：交給編輯框照一般的文字貼上（不攔下來、不填到別的格子）。
  await cell(1, 0).dblclick();
  await sheet.locator("textarea.sheet-editor:not(.idle)").waitFor();
  const passed = await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "a\tb");
    return document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(passed, true);
  await page.keyboard.press("Escape");
  assert.equal(await cell(1, 1).textContent(), "1,234.50");
  assert.deepEqual(errors, []);
  await context.close();
});

test("有還沒存的儲存格時結束 oMarker：告訴原生端；要結束時先問，取消就不結束，不儲存才結束", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("庫存.xlsx")] } },
      read_office: { $base64: (await editableExcelFile()).toString("base64") },
      save_sheet: { kind: "saved", hash: "h2" },
    },
  });
  await row(page, "庫存.xlsx").click();
  const sheet = page.locator(".office-view .office-sheet");
  await sheet.locator("table").waitFor();
  const unsaved = () => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "set_unsaved_edits").map((c) => c.args.unsaved));
  const quits = () => page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "quit_app").length);
  assert.deepEqual(await unsaved(), [], "沒有改過：不用說");
  await sheet.locator("tbody tr").nth(1).locator('td[data-c="0"]').click();
  await page.keyboard.insertText("產品 B");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "set_unsaved_edits"));
  assert.deepEqual(await unsaved(), [true]);

  // 要結束：問；取消就不結束。
  const dialog = page.locator("dialog.choice[open]");
  await page.evaluate(() => window.__fake.emit("quit-requested"));
  await dialog.getByText("儲存「庫存.xlsx」的變更？").waitFor();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(await quits(), 0);
  // 儲存：存好了再結束。
  await page.evaluate(() => window.__fake.emit("quit-requested"));
  await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "quit_app"));
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").length)), 1);
  assert.deepEqual(await unsaved(), [true, false], "存好了：沒有還沒存的修改");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔的樣式：字型、底色、框線、數字格式、對齊、換行和 Excel 一樣", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("報表.xlsx")] } },
      read_office: { $base64: await styledExcelFile() },
    },
  });
  await row(page, "報表.xlsx").click();
  const view = page.locator(".office-view .office-view-content");
  await view.locator(".office-sheet table").waitFor();
  const style = (text, ...props) => view.locator(".office-sheet td", { hasText: text }).first().evaluate((td, props) => { const s = getComputedStyle(td); return props.map((p) => s[p]); }, props);
  // 標題：粗體、白字、佈景主題色的底、置中、右框線細黑、下框線粗紅，字比較大。
  assert.deepEqual(await style("產品", "fontWeight", "color", "backgroundColor", "textAlign", "verticalAlign", "borderRightWidth", "borderBottomColor", "borderBottomWidth"), ["700", "rgb(255, 255, 255)", "rgb(68, 114, 196)", "center", "middle", "1px", "rgb(192, 0, 0)", "2px"]);
  assert.ok(Number.parseFloat((await style("產品", "fontSize"))[0]) > 16);
  assert.equal(await view.locator(".office-sheet tbody tr").first().evaluate((tr) => tr.style.height), "40px", "列高 30 點");
  // 檔案裡很小的字放大到看得清楚；很高的列不留一大片空白。
  assert.equal((await style("八點的小字", "fontSize"))[0], "12px");
  assert.ok((await view.locator("tr", { hasText: "八點的小字" }).boundingBox()).height <= 130);
  // 千分位、淺色的底；負數用紅字。
  assert.deepEqual(await style("1,234,567", "backgroundColor", "textAlign"), ["rgb(218, 227, 243)", "right"]);
  assert.deepEqual(await style("-5", "color"), ["rgb(255, 0, 0)"]);
  // 斜體、底線、指定的字色、自動換行（不只一行）。
  assert.deepEqual(await style("自動換行", "fontStyle", "textDecorationLine", "color", "whiteSpace"), ["italic", "underline", "rgb(31, 78, 121)", "pre-wrap"]);
  assert.ok((await view.locator("td", { hasText: "自動換行" }).boundingBox()).height > 30);
  // 沒設定換行的長字只排一行，右邊沒內容時延伸過去；右邊有內容時截掉，點一下看全文。
  const spill = view.locator("td.spill", { hasText: "延伸到右邊" });
  assert.ok((await spill.locator(".sheet-cell").boundingBox()).width > 140, "比自己的欄（89px）寬");
  const cut = view.locator("td.line", { hasText: "Contoso" });
  assert.equal(await cut.evaluate((td) => td.classList.contains("clipped")), true);
  const before = (await cut.boundingBox()).height;
  await cut.click();
  assert.ok((await cut.boundingBox()).height > before);
  // 關掉格線。
  assert.equal((await style("延伸到右邊", "borderRightColor"))[0], "rgba(0, 0, 0, 0)");
  await view.screenshot({ path: process.env.SHOT_STYLE }).catch(() => {});
  assert.deepEqual(errors, []);
  await context.close();
});

test("Word、PowerPoint 檔的 Office 預覽：轉出來的內容換成預覽，撐滿分頁；可以切回內建檢視", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("系統設計書.docx"), entry("產品介紹.pptx")] } },
      read_office: [{ $base64: await wordFile() }, { $base64: await powerPointFile() }],
      office_preview_available: true,
    },
  });
  for (const name of ["系統設計書.docx", "產品介紹.pptx"]) {
    await row(page, name).click();
    const content = page.locator(".office-view .office-view-content").last();
    const host = content.locator(".office-preview-host");
    await host.waitFor();
    await page.waitForFunction((p) => window.__fake.calls.some((c) => c.cmd === "office_preview_open" && c.args.path.endsWith(p)), name);
    assert.equal(await content.locator(".office-doc").isHidden(), true);
    // 撐滿分頁的寬度與高度，不照文件的寬度排。
    const [inner, outer] = [await host.boundingBox(), await page.locator(".issue-pane .issue-scroll").last().boundingBox()];
    assert.ok(outer.width - inner.width < 100 && inner.height > outer.height - 120, JSON.stringify({ inner, outer }));
    await content.locator(".office-preview-toggle").click();
    await content.locator(".office-doc").waitFor();
    assert.equal(await host.isHidden(), true);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("PowerPoint 檔：逐張投影片列出標題、文字（照縮排）、表格與圖片", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("簡報.pptx")] } },
      read_office: { $base64: await powerPointFile() },
    },
  });
  await row(page, "簡報.pptx").click();
  const slides = page.locator(".office-view .office-slide");
  await slides.first().waitFor();
  assert.equal(await slides.count(), 2);
  assert.deepEqual(await slides.locator("h2").allTextContents(), ["產品介紹", "時程"]);
  assert.deepEqual(await slides.first().locator("li").allTextContents(), ["第一點", "補充說明"]);
  assert.equal(await slides.first().locator("li.office-level-1").textContent(), "補充說明");
  assert.match(await slides.first().locator("img").getAttribute("src"), /^data:image\/png;base64,/);
  assert.equal(await slides.first().locator("img").getAttribute("alt"), "架構圖");
  assert.deepEqual(await slides.nth(1).locator("td").allTextContents(), ["階段", "日期", "上線", "12 月"]);
  // PowerPoint 只能看，不能修改。
  assert.equal(await page.locator(".office-view .doc-edit-start").count(), 0);
  assert.equal(await page.locator("#status-view .status-view-label").textContent(), "PowerPoint・唯讀");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Outlook 郵件（.msg）：主旨、寄件人、收件人、副本、HTML 內文（內嵌圖片、危險內容拿掉）與附件清單", async () => {
  const { mailFile } = await import("./msg-fixture.mjs");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const { page, context, errors, external } = await open({
    desktop: {
      // 封鎖遠端圖片時：信裡的追蹤圖片不會連出去。
      load_settings: JSON.stringify({ blockRemoteImages: true }),
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("上線時程確認.msg")] } },
      read_office: { $base64: mailFile({ png }) },
      view_temp_file: "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\規格書.pdf",
    },
  });
  await row(page, "上線時程確認.msg").click();
  const view = page.locator(".office-view .office-view-content");
  await view.locator(".office-mail-head h2").waitFor();
  assert.equal(await view.locator(".office-mail-head h2").textContent(), "上線時程確認");
  assert.equal(await page.locator("#status-view .status-view-label").textContent(), "Outlook・唯讀", "郵件不能修改");
  const fields = await view.locator(".office-mail-head dt, .office-mail-head dd").allTextContents();
  assert.deepEqual(fields, ["寄件人", "王小明 <ming@ado.test>", "收件人", "李大同 <datong@ado.test>", "副本", "陳小華 <hua@ado.test>"]);
  assert.equal(await view.locator(".office-mail-body b").textContent(), "上線時程");
  assert.match(await view.locator(".office-mail-body img[src]").getAttribute("src"), /^data:image\/png;base64,/, "cid: 內嵌圖片換成 data:");
  assert.deepEqual(external.filter((url) => url.includes("evil.example")), [], "追蹤圖片沒有連出去");
  assert.equal(await view.locator('.office-mail-body a[href^="javascript"]').count(), 0);
  assert.equal(await view.locator(".office-mail-body script, .office-mail-body style").count(), 0);
  assert.deepEqual(await view.locator(".office-mail-attachments li").allTextContents(), ["規格書.pdf（21 B）"], "內嵌圖片不重複列在附件");
  // 點附件：存到暫存資料夾後開成檢視分頁。
  await view.locator(".office-mail-open", { hasText: "規格書.pdf" }).click();
  await page.locator(".pdf-view iframe.pdf-view-frame").waitFor({ state: "attached" });
  const sent = await page.evaluate(() => window.__fake.calls.find((c) => c.cmd === "view_temp_file").args);
  assert.equal(sent.name, "規格書.pdf");
  assert.equal(Buffer.from(sent.data, "base64").toString("utf8"), "%PDF-1.4 假的內容");
  assert.deepEqual(errors, []);
  await context.close();
});

test("資料夾搜尋：搜得到 Word 檔裡的文字（不顯示行號），點了開成檢視分頁", async () => {
  const hit = { line: 2, text: "上線時程由王小明確認", ranges: [[0, 4]], column: 1 };
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("系統設計書.docx")] } },
      search: { files: [{ rel: "系統設計書.docx", path: at("系統設計書.docx"), matches: [hit] }], total: 1, truncated: false },
      read_office: { $base64: await wordFile() },
    },
  });
  await page.locator("#side-tab-search").click();
  await page.fill("#search-input", "上線時程");
  const result = page.locator("#search-host .search-hit");
  await result.waitFor();
  assert.equal(await result.locator(".search-line").textContent(), "", "Office 文件沒有行號");
  assert.equal(await result.locator("mark").textContent(), "上線時程");
  await result.click();
  await page.locator(".office-view .office-view-content h1").waitFor();
  assert.equal(await page.locator("#tab-bar .tab[aria-selected=true] .tab-name").textContent(), "系統設計書.docx");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Claude API 助理：正在看專案裡的 Word 檔時可以問，內容當成目前的文件送出；工作項目的附件不送", async () => {
  const project = { path: ROOT, label: "產品筆記", name: null, color: "green", group: null, pinned: false, lastOpened: 0 };
  const { page, context, errors } = await open({
    desktop: {
      load_settings: JSON.stringify({ claudeApiEnabled: true, assistantProjects: [ROOT], assistantConfirmed: [ROOT] }),
      projects_list: [[project]],
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("系統設計書.docx")] } },
      read_office: { $base64: await wordFile() },
      assistant_key_status: true,
      assistant_usage: { month: "2026-11", usd: 0, limit: 10 },
    },
  });
  await row(page, "系統設計書.docx").click();
  await page.locator(".office-view .office-view-content h1").waitFor();
  await page.keyboard.press("Control+Shift+L");
  const panel = page.locator("#assistant-panel");
  await panel.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("#assistant-panel .assistant-chip")].some((c) => c.textContent.includes("系統設計書.docx")));
  await panel.locator(".assistant-input textarea").fill("這份文件在講什麼？");
  await panel.locator(".assistant-input textarea").press("Enter");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "assistant_send"));
  const { request } = await page.evaluate(() => window.__fake.calls.find((c) => c.cmd === "assistant_send").args);
  assert.equal(request.messages[0].doc.name, "系統設計書.docx");
  assert.match(request.messages[0].doc.text, /系統設計書\n粗體的說明，一般文字。/);
  assert.match(request.messages[0].doc.text, /代碼\t說明/);
  assert.deepEqual(errors, []);
  await context.close();
});

test("郵件分頁：連上 Azure DevOps 時可以用主旨和內文建立工作項目", async () => {
  const { mailFile } = await import("./msg-fixture.mjs");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("上線時程確認.msg")] } },
      read_office: { $base64: mailFile({ png }) },
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item_filters: { projects: ["產品"], kinds: ["Task", "Bug"] },
    },
  });
  await row(page, "上線時程確認.msg").click();
  const button = page.locator(".office-view-bar .office-view-workitem");
  await button.waitFor();
  await button.click();
  // 草稿新開一個分頁，郵件的分頁留著。
  const draft = page.locator(".issue-body .wi-draft");
  await draft.waitFor();
  assert.equal(await draft.locator(".wi-draft-title").inputValue(), "上線時程確認");
  assert.match(await draft.locator(".md-field").evaluate((el) => el.value), /大家好，上線時程如下。/);
  assert.equal(await page.locator(".tab", { hasText: "上線時程確認.msg" }).count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 檔太大只顯示前面一部分時：提示在最下面那一列，不在表格上面；切到完整的工作表就不顯示", async () => {
  const zip = await JSZip.loadAsync(Buffer.from(await excelFile(), "base64"));
  const path = "xl/worksheets/sheet1.xml";
  const xml = await zip.file(path).async("string");
  zip.file(path, xml.replace("</sheetData>", '<row r="2500"><c r="A2500"><v>1</v></c></row></sheetData>'));
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("設備清單.xlsx")] } },
      read_office: { $base64: (await zip.generateAsync({ type: "nodebuffer" })).toString("base64") },
    },
  });
  await row(page, "設備清單.xlsx").click();
  const note = page.locator(".office-view .office-sheet-bar .office-sheet-limit");
  await note.waitFor();
  assert.equal(await note.textContent(), "只顯示前 2000 列、200 欄");
  assert.match(await note.getAttribute("title"), /完整內容請用預設的程式開啟/);
  assert.equal(await page.locator(".office-view .office-sheet > :not(table)").count(), 0, "表格上面沒有別的東西");
  // 很窄的視窗：提示留在視窗內，頁籤照樣點得到。
  for (const width of [1280, 700]) {
    await page.setViewportSize({ width, height: 720 });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${width}.png` });
    const box = await note.boundingBox();
    assert.ok(box.x + box.width <= width && box.y + box.height <= 720, JSON.stringify(box));
  }
  await page.locator(".office-view .office-sheet-tabs button", { hasText: "摘要" }).click();
  assert.equal(await note.isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
});
