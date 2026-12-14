/**
 * Excel 內建檢視的凍結窗格捲動與頁籤列的捲軸（app/sheet-hscroll.ts）：凍結時和 Excel 一樣一次捲一整欄、一整列，
 * 不會有半欄、半列藏在凍結的格子後面；凍結的欄的長字不蓋住右邊的格子；左右捲軸在頁籤的右邊。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { open } from "./helpers.mjs";
const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const at = (n) => `${ROOT}\\${n}`;
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const cell = (ref, v, s = 0) => `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ""}><is><t>${v}</t></is></c>`;
async function wb() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="清單" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
  zip.file("xl/styles.xml", `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="12"/><name val="新細明體"/></font><font><b/><sz val="12"/><name val="新細明體"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFA6A6A6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF92D050"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellXfs count="4"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="2" borderId="1"><alignment horizontal="center" vertical="center"/></xf><xf fontId="1" fillId="3" borderId="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf fontId="0" fillId="0" borderId="1"/></cellXfs></styleSheet>`);
  let rows = `<row r="1" ht="33" customHeight="1">${cell("A1", "代號", 1)}${cell("B1", "2025_甲級數", 2)}${cell("C1", "2026_甲級數", 2)}${cell("D1", "說明", 2)}</row>`;
  for (let r = 2; r < 80; r++) rows += `<row r="${r}" ht="20" customHeight="1">${cell("A" + r, "SYS-NT-" + String(r).padStart(3, "0") + "-01", 3)}<c r="B${r}" s="3"/><c r="C${r}" s="3"/><c r="D${r}" s="3"/></row>`;
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="4" width="22" customWidth="1"/></cols><sheetData>${rows}</sheetData><dataValidations count="1"><dataValidation type="list" sqref="B2:C79"><formula1>"1,2,3"</formula1></dataValidation></dataValidations></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}
test("Excel 凍結窗格：左右、上下一次捲一整欄、一整列；凍結欄的長字不蓋住右邊；左右捲軸在頁籤右邊", async () => {
  const { page, context, errors } = await open({ desktop: { startup_target: { kind: "folder", path: ROOT, name: "產品筆記" }, list_dir: { $by: "path", values: { [ROOT]: [{ name: "清單.xlsx", path: at("清單.xlsx"), isDir: false }] } }, read_office: { $base64: await wb() } } });
  await page.locator("#file-tree .tree-row").first().click();
  const view = page.locator(".office-sheet");
  await view.locator("table").waitFor();
  for (let i = 0; i < 3; i++) await page.locator(".sheet-zoom-in").click();
  await page.waitForTimeout(300);

  // 左右捲軸在頁籤列裡、頁籤的右邊；表格本身不左右捲動。
  const track = page.locator(".office-sheet-bar .office-sheet-hscroll");
  assert.equal(await track.count(), 1);
  const [tabsBox, trackBox] = [await page.locator(".office-sheet-tabs").boundingBox(), await track.boundingBox()];
  assert.ok(trackBox.x >= tabsBox.x + tabsBox.width && trackBox.width > 200, "捲軸在頁籤右邊，佔掉剩下的寬度");
  assert.equal(await view.evaluate((v) => getComputedStyle(v).overflowX), "hidden");

  // A 欄的字（後面是空白的格子）不延伸到凍結線右邊：點得到 B13。
  await view.locator("tbody tr").nth(12).locator('td[data-c="1"]').click({ timeout: 3000 });

  /** 凍結線、B、C 欄的左邊、第一個沒凍結的列在凍結列下面多少。 */
  const edges = () =>
    view.evaluate((v) => {
      const th = v.querySelectorAll("thead th");
      const frozen = v.querySelector("tbody tr.frozen-row").getBoundingClientRect().bottom;
      const below = [...v.querySelectorAll("tbody tr:not(.frozen-row)")].map((tr) => tr.getBoundingClientRect().top - frozen).filter((d) => d > -60);
      return { edge: th[1].getBoundingClientRect().right, b: th[2].getBoundingClientRect().left, c: th[3].getBoundingClientRect().left, row: below[0] };
    });
  const near = (a, b) => Math.abs(a - b) <= 1.5;
  const box = await view.boundingBox();
  await page.mouse.move(box.x + 400, box.y + 300);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 60);
  await page.keyboard.up("Shift");
  await page.waitForTimeout(500);
  let e = await edges();
  assert.ok(near(e.c, e.edge), `Shift+滾輪捲過一整欄：C 欄接在凍結線後面（${JSON.stringify(e)}）`);

  await page.mouse.wheel(0, 30);
  await page.waitForTimeout(500);
  e = await edges();
  assert.ok(near(e.row, 0), `上下捲動也是一整列（${JSON.stringify(e)}）`);

  // 拉頁籤列的捲軸：表格跟著捲，停在一整欄的開頭。
  await track.evaluate((t) => (t.scrollLeft = 25));
  await page.waitForTimeout(300);
  e = await edges();
  assert.ok(near(e.b, e.edge) || near(e.c, e.edge), `捲軸拉到一半也對齊整欄（${JSON.stringify(e)}）`);
  assert.deepEqual(errors, []);
  await context.close();
});
