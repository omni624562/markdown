/**
 * Excel 內建檢視照檔案的外觀畫：工作表頁籤的顏色、字型與大小、設定格式化（條件的底色、資料橫條），
 * 以及資料驗證的下拉清單（選到的格子右邊有 ▾，可以從清單選；只能選清單的值時擋下別的值）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import { open } from "./helpers.mjs";

const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const at = (name) => `${ROOT}\\${name}`;
const entry = (name) => ({ name, path: at(name), isDir: false });
const row = (page, name) => page.locator(`#file-tree .tree-row[data-path="${at(name).replace(/\\/g, "\\\\")}"]`);
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const rel = (id, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/>`;
const cell = (ref, v, s = 0) => (typeof v === "number" ? `<c r="${ref}"${s ? ` s="${s}"` : ""}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ""}><is><t>${v}</t></is></c>`);

async function workbook() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  // 第三個工作表藏起來，放下拉清單的選項。
  zip.file(
    "xl/workbook.xml",
    `<workbook ${NS}><sheets><sheet name="進度" sheetId="1" r:id="rId1"/><sheet name="備註" sheetId="2" r:id="rId2"/><sheet name="選項" sheetId="3" state="hidden" r:id="rId3"/></sheets>` +
      `<definedNames><definedName name="狀態清單">選項!$A$1:$A$3</definedName></definedNames></workbook>`,
  );
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "worksheets/sheet1.xml")}${rel("rId2", "worksheets/sheet2.xml")}${rel("rId3", "worksheets/sheet3.xml")}</Relationships>`);
  zip.file(
    "xl/styles.xml",
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="20"/><name val="Georgia"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border/></borders>` +
      `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0"/></cellXfs>` +
      `<dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf></dxfs>` +
      `</styleSheet>`,
  );
  const people = [
    ["王小明", 80, "進行中", "甲", 10],
    ["李大同", 20, "完成", "乙", 50],
    ["陳小華", 55, "", "", 90],
  ];
  const rows = people.map((p, i) => `<row r="${i + 2}">${p.map((v, c) => (v === "" ? "" : cell(`${"ABCDE"[c]}${i + 2}`, v))).join("")}</row>`).join("");
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet ${NS}><sheetPr><tabColor rgb="FFFF0000"/></sheetPr><sheetData><row r="1">${cell("A1", "專案進度", 1)}</row>${rows}</sheetData>` +
      `<conditionalFormatting sqref="B2:B4"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>50</formula></cfRule></conditionalFormatting>` +
      `<conditionalFormatting sqref="E2:E4"><cfRule type="dataBar" priority="2"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule></conditionalFormatting>` +
      `<dataValidations count="2"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="C2:C4"><formula1>狀態清單</formula1></dataValidation>` +
      `<dataValidation type="list" allowBlank="1" sqref="D2:D4"><formula1>"甲,乙,丙"</formula1></dataValidation></dataValidations></worksheet>`,
  );
  zip.file("xl/worksheets/sheet2.xml", `<worksheet ${NS}><sheetData><row r="1">${cell("A1", "說明")}</row></sheetData></worksheet>`);
  zip.file("xl/worksheets/sheet3.xml", `<worksheet ${NS}><sheetData>${["未開始", "進行中", "完成"].map((v, i) => `<row r="${i + 1}">${cell(`A${i + 1}`, v)}</row>`).join("")}</sheetData></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

async function openBook() {
  const opened = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("進度.xlsx")] } },
      read_office: { $base64: await workbook() },
    },
  });
  await row(opened.page, "進度.xlsx").click();
  const view = opened.page.locator(".office-view .office-view-content");
  await view.locator(".office-sheet table").waitFor();
  return { ...opened, view };
}

const td = (view, r, c) => view.locator(".office-sheet tbody tr").nth(r).locator(`td[data-c="${c}"]`);
const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);

test("Excel 外觀：頁籤的顏色、字型與大小、設定格式化（底色、資料橫條）；藏起來的工作表不列出", async () => {
  const { context, errors, view } = await openBook();
  const tabs = view.locator(".office-sheet-tabs button");
  assert.deepEqual(await tabs.allTextContents(), ["進度", "備註"]);
  assert.equal(await tabs.first().getAttribute("class"), "tab-colored");
  assert.equal(await tabs.first().evaluate((b) => b.style.getPropertyValue("--tab-color")), "#FF0000");
  // 目前的工作表要一眼看得出來：沒選到的頁籤不塗滿顏色（顏色只在下緣），選到的是粗體。
  await tabs.nth(1).click();
  assert.equal(await style(tabs.first(), "backgroundColor"), "rgba(0, 0, 0, 0)");
  assert.equal(await style(tabs.nth(1), "fontWeight"), "700");
  await tabs.first().click();
  assert.equal(await style(tabs.first(), "fontWeight"), "700");
  assert.equal(await tabs.nth(1).getAttribute("class"), null, "沒設定顏色的頁籤照原本的樣子");

  // 字型與大小：20 點的標題是 24px，字型照檔案。
  const title = td(view, 0, 0);
  assert.match(await title.evaluate((el) => el.style.fontFamily), /Georgia/);
  assert.equal(await style(title, "fontSize"), "24px");
  assert.equal(await style(title, "fontWeight"), "700");

  // 大於 50 的格子是紅底紅字；20 不是。
  assert.equal(await style(td(view, 1, 1), "backgroundColor"), "rgb(255, 199, 206)");
  assert.equal(await style(td(view, 1, 1), "color"), "rgb(156, 0, 6)");
  assert.equal(await style(td(view, 2, 1), "backgroundColor"), "rgb(255, 255, 255)");
  assert.equal(await style(td(view, 3, 1), "backgroundColor"), "rgb(255, 199, 206)");
  // 資料橫條：最小的 10%、最大的 90%。
  assert.match(await style(td(view, 1, 4), "backgroundImage"), /linear-gradient/);
  assert.deepEqual(await Promise.all([1, 2, 3].map((r) => td(view, r, 4).evaluate((el) => el.style.backgroundSize))), ["10% 70%", "50% 70%", "90% 70%"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 下拉清單：選到的格子右邊有 ▾，從清單選（來源在藏起來的工作表）；只能選清單的值時擋下別的值；改值後設定格式化跟著變", async () => {
  const { page, context, errors, view } = await openBook();
  // 沒有清單的格子沒有 ▾。
  await td(view, 1, 0).click();
  assert.equal(await view.locator(".sheet-list-btn").count(), 0);

  await td(view, 1, 2).click();
  const btn = td(view, 1, 2).locator(".sheet-list-btn");
  await btn.waitFor();
  await btn.click();
  const menu = page.locator(".menu:popover-open");
  await menu.waitFor();
  assert.deepEqual((await menu.locator("[role^=menuitem]").allTextContents()).map((s) => s.trim()), ["未開始", "進行中", "完成"]);
  await menu.locator("[role^=menuitem]", { hasText: "完成" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".office-sheet tbody tr")[1]?.querySelector('td[data-c="2"]')?.textContent === "完成");
  assert.equal(await view.locator(".sheet-save").textContent(), "儲存（1 格）");

  // 輸入清單以外的值：擋下來，格子不變。
  await page.keyboard.type("暫停");
  await page.keyboard.press("Enter");
  await page.locator(".toast", { hasText: "這一格只能選清單裡的值" }).waitFor();
  assert.equal(await td(view, 1, 2).textContent(), "完成");

  // 沒設定擋下的清單（D 欄）：Alt+↓ 打開清單，也可以輸入別的值。
  await td(view, 2, 3).click();
  await page.keyboard.press("Alt+ArrowDown");
  await menu.waitFor();
  assert.deepEqual((await menu.locator("[role^=menuitem]").allTextContents()).map((s) => s.trim()), ["甲", "乙", "丙"]);
  await page.keyboard.press("Escape");
  await page.keyboard.type("丁");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".office-sheet tbody tr")[2]?.querySelector('td[data-c="3"]')?.textContent === "丁");

  // B3 從 20 改成 90：變成紅底。
  await td(view, 2, 1).dblclick();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("90");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => getComputedStyle(document.querySelectorAll(".office-sheet tbody tr")[2].querySelector('td[data-c="1"]')).backgroundColor === "rgb(255, 199, 206)");
  assert.deepEqual(errors, []);
  await context.close();
});
