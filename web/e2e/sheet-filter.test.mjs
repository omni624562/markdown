/**
 * Excel 內建檢視的篩選與尋找（app/sheet-filter.ts、app/sheet-find.ts）：「篩選」後標題列每一欄可以選只顯示哪些值；
 * Ctrl+F 的找字列找所有工作表的儲存格，換到別的工作表時切過去並選到那一格。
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
const cells = (r, values) => `<row r="${r}">${values.map((v, c) => (v ? `<c r="${"ABC"[c]}${r}" t="inlineStr"><is><t>${v}</t></is></c>` : "")).join("")}</row>`;

async function workbook() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="名單" sheetId="1" r:id="rId1"/><sheet name="備註" sheetId="2" r:id="rId2"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "worksheets/sheet1.xml")}${rel("rId2", "worksheets/sheet2.xml")}</Relationships>`);
  const people = [
    ["姓名", "部門", "狀態"],
    ["王小明", "產品", "進行中"],
    ["李大同", "研發", "完成"],
    ["陳小華", "產品", "完成"],
    ["林小美", "", "進行中"],
  ];
  zip.file("xl/worksheets/sheet1.xml", `<worksheet ${NS}><sheetData>${people.map((v, i) => cells(i + 1, v)).join("")}</sheetData></worksheet>`);
  zip.file("xl/worksheets/sheet2.xml", `<worksheet ${NS}><sheetData>${cells(1, ["負責人"])}${cells(2, ["李大同 負責上線"])}</sheetData></worksheet>`);
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

async function openBook(book) {
  const opened = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("名單.xlsx")] } },
      read_office: { $base64: book ?? (await workbook()) },
    },
  });
  await row(opened.page, "名單.xlsx").click();
  const view = opened.page.locator(".office-view .office-view-content");
  await view.locator(".office-sheet table").waitFor();
  return { ...opened, view };
}

/** 看得到的列的第一欄（只看有資料的前 5 列）。 */
const names = (view) => view.locator(".office-sheet tbody tr").evaluateAll((rows) => rows.slice(0, 5).filter((tr) => !tr.hidden).map((tr) => tr.querySelector('td[data-c="0"]')?.textContent ?? ""));

test("Excel 篩選：標題列每一欄有 ▾，勾選要顯示的值；兩欄一起篩選；再按「篩選」全部取消", async () => {
  const { page, context, errors, view } = await openBook();
  const toggle = view.locator(".office-sheet-tools .sheet-filter");
  assert.equal(await toggle.textContent(), "篩選");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  const buttons = view.locator(".office-sheet tbody tr").first().locator(".sheet-filter-btn");
  assert.equal(await buttons.count(), 3, "姓名、部門、狀態三欄");

  // 狀態只看「完成」。
  await buttons.nth(2).click();
  const pop = page.locator(".multi-select-pop:popover-open");
  await pop.waitFor();
  assert.deepEqual(await pop.locator(".multi-select-list .multi-select-item").evaluateAll((items) => items.map((i) => i.querySelector("input + span")?.textContent)), ["完成", "進行中"]);
  await pop.locator(".multi-select-list .multi-select-item", { hasText: "進行中" }).locator("input").uncheck();
  await page.keyboard.press("Escape");
  assert.deepEqual(await names(view), ["姓名", "李大同", "陳小華"]);
  assert.equal(await toggle.textContent(), "篩選：2／4 列");
  assert.equal(await buttons.nth(2).getAttribute("class"), "sheet-filter-btn active");

  // 部門再篩選「產品」：兩個條件都要符合。空白的值列成「（空白）」。
  await buttons.nth(1).click();
  await pop.waitFor();
  const values = await pop.locator(".multi-select-list .multi-select-item").evaluateAll((items) => items.map((i) => i.querySelector("input + span")?.textContent));
  assert.deepEqual(values.slice(0, 2).sort(), ["產品", "研發"].sort());
  assert.equal(values[2], "（空白）", "空白排在最後");
  for (const v of ["研發", "（空白）"]) await pop.locator(".multi-select-list .multi-select-item", { hasText: v }).locator("input").uncheck();
  await page.keyboard.press("Escape");
  assert.deepEqual(await names(view), ["姓名", "陳小華"]);

  // 換到別的工作表再回來：篩選還在。
  await view.locator(".office-sheet-tabs button", { hasText: "備註" }).click();
  assert.equal(await toggle.textContent(), "篩選");
  await view.locator(".office-sheet-tabs button", { hasText: "名單" }).click();
  assert.deepEqual(await names(view), ["姓名", "陳小華"]);

  await toggle.click();
  assert.deepEqual(await names(view), ["姓名", "王小明", "李大同", "陳小華", "林小美"]);
  assert.equal(await view.locator(".sheet-filter-btn").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Excel 尋找：Ctrl+F 找所有工作表，Enter 換下一個（切到那個工作表、選到那一格）；篩選掉的列不找", async () => {
  const { page, context, errors, view } = await openBook();
  await view.locator(".office-sheet td", { hasText: "姓名" }).click();
  await page.keyboard.press("Control+f");
  const input = page.locator(".issue-find input");
  await input.waitFor();
  await input.fill("李大同");
  const count = page.locator(".issue-find-count");
  await page.waitForFunction(() => document.querySelector(".issue-find-count")?.textContent === "1／2");
  const current = view.locator(".office-sheet td.sheet-found-current");
  assert.equal(await current.textContent(), "李大同");
  assert.equal(await current.evaluate((td) => td.classList.contains("sheet-selected")), true, "選到那一格");

  // Enter：下一個在「備註」工作表。
  await input.press("Enter");
  assert.equal(await count.textContent(), "2／2");
  assert.equal(await view.locator('.office-sheet-tabs button[aria-selected="true"]').textContent(), "備註");
  assert.equal(await current.textContent(), "李大同 負責上線");
  assert.equal(await page.evaluate(() => document.activeElement?.closest(".issue-find") !== null), true, "焦點留在找字列");
  // 再 Enter 繞回第一個。
  await input.press("Enter");
  assert.equal(await count.textContent(), "1／2");
  assert.equal(await view.locator('.office-sheet-tabs button[aria-selected="true"]').textContent(), "名單");

  // 關上找字列：標示拿掉。
  await page.keyboard.press("Escape");
  assert.equal(await view.locator(".sheet-found").count(), 0);

  // 篩選掉「李大同」那一列之後只找到「備註」裡的。
  await view.locator(".office-sheet-tools .sheet-filter").click();
  await view.locator(".sheet-filter-btn").nth(0).click();
  const pop = page.locator(".multi-select-pop:popover-open");
  await pop.locator(".multi-select-list .multi-select-item", { hasText: "李大同" }).locator("input").uncheck();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+f");
  await input.fill("");
  await input.fill("李大同");
  await page.waitForFunction(() => document.querySelector(".issue-find-count")?.textContent === "1／1");
  assert.deepEqual(errors, []);
  await context.close();
});

/** B 欄有底色（黃、綠）與紅字；C 欄的「逾期」由設定格式化的條件標成橘色。 */
async function colorBook() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("xl/workbook.xml", `<workbook ${NS}><sheets><sheet name="服務" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "worksheets/sheet1.xml")}</Relationships>`);
  const solid = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/></patternFill></fill>`;
  zip.file(
    "xl/styles.xml",
    `<styleSheet ${NS}><fonts><font><sz val="11"/><color rgb="FF000000"/></font><font><sz val="11"/><color rgb="FFC00000"/></font></fonts>
<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solid("FFFFF200")}${solid("FFC6E0B4")}${solid("FFFFFFFF")}</fills><borders><border/></borders>
<cellXfs><xf fontId="0" fillId="0"/><xf fontId="0" fillId="2"/><xf fontId="1" fillId="2"/><xf fontId="0" fillId="3"/><xf fontId="0" fillId="4"/></cellXfs>
<dxfs><dxf><fill><patternFill><bgColor rgb="FFFFC000"/></patternFill></fill></dxf></dxfs></styleSheet>`,
  );
  const list = [
    ["主機", "服務代碼", "狀態"],
    ["甲", "SVC-ORDER-QUERY", "正常"],
    ["乙", "SVC-MEMBER-VERIFY", "逾期", 1],
    ["丙", "SVC-KEY-GET", "正常", 2],
    ["丁", "SVC-REPORT-MOVE", "逾期", 3],
    ["戊", "SVC-NOTICE-LIST", "正常", 4],
  ];
  const line = ([a, b, c, s = 0], i) => `<row r="${i + 1}">${[a, b, c].map((v, k) => `<c r="${"ABC"[k]}${i + 1}" s="${k === 1 ? s : 0}" t="inlineStr"><is><t>${v}</t></is></c>`).join("")}</row>`;
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet ${NS}><cols><col min="1" max="1" width="10"/><col min="2" max="2" width="30"/><col min="3" max="3" width="14"/></cols><sheetData>${list.map(line).join("")}</sheetData>
<conditionalFormatting sqref="C2:C6"><cfRule type="cellIs" dxfId="0" priority="1" operator="equal"><formula>"逾期"</formula></cfRule></conditionalFormatting></worksheet>`,
  );
  return (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
}

test("Excel 依顏色篩選：選單最上面列出底色與文字顏色，按了馬上只剩那個顏色；和勾選的值、別的欄一起用；設定格式化的顏色也算", async () => {
  const { page, context, errors, view } = await openBook(await colorBook());
  const shown = () => view.locator(".office-sheet tbody tr").evaluateAll((rows) => rows.slice(1, 6).filter((tr) => !tr.hidden).map((tr) => tr.querySelector('td[data-c="0"]').firstChild.textContent));
  const toggle = view.locator(".office-sheet-tools .sheet-filter");
  await toggle.click();
  const heads = view.locator(".sheet-filter-btn");
  const pop = page.locator(".multi-select-pop:popover-open");
  const colors = pop.locator(".sheet-color");
  const labels = () => colors.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));

  // A 欄沒有顏色：選單和以前一樣。
  await heads.nth(0).click();
  await pop.waitFor();
  assert.equal(await colors.count(), 0);
  assert.equal(await pop.locator(".multi-select-top").isHidden(), true);
  await page.keyboard.press("Escape");

  await heads.nth(1).click();
  await colors.first().waitFor();
  assert.deepEqual(await labels(), ["儲存格底色 #FFF200（2 列）", "儲存格底色 #C6E0B4（1 列）", "儲存格底色 無填滿（2 列）", "文字顏色 #C00000（1 列）", "文字顏色 自動（4 列）"], "白色的底算無填滿");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/x1.png` });
  await colors.nth(0).click();
  assert.deepEqual(await shown(), ["乙", "丙"], "按了馬上套用，選單還開著");
  assert.equal(await toggle.textContent(), "篩選：2／5 列");
  assert.equal(await colors.nth(0).getAttribute("aria-pressed"), "true");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/x2.png` });
  await colors.nth(1).click();
  assert.deepEqual(await shown(), ["乙", "丙", "丁"], "可以選好幾個底色");
  await colors.nth(3).click();
  assert.deepEqual(await shown(), ["丙"], "底色與文字顏色都要符合");
  await colors.nth(3).click();
  await page.keyboard.press("Escape");
  assert.equal(await heads.nth(1).getAttribute("class"), "sheet-filter-btn active");

  // 再用 C 欄設定格式化標出的橘色。
  await heads.nth(2).click();
  await colors.first().waitFor();
  assert.deepEqual((await labels()).sort(), ["儲存格底色 #FFC000（2 列）", "儲存格底色 無填滿（3 列）"]);
  await pop.getByRole("button", { name: "儲存格底色 #FFC000" }).click();
  assert.deepEqual(await shown(), ["乙", "丁"]);
  await pop.getByRole("button", { name: "清除顏色" }).click();
  assert.deepEqual(await shown(), ["乙", "丙", "丁"]);
  await page.keyboard.press("Escape");
  assert.equal(await heads.nth(2).getAttribute("class"), "sheet-filter-btn");

  // 和勾選的值一起：黃、綠裡只留 SVC-KEY-GET。
  await heads.nth(1).click();
  await pop.locator(".multi-select-item", { hasText: "SVC-KEY-GET" }).hover();
  await pop.locator(".multi-select-item", { hasText: "SVC-KEY-GET" }).locator(".multi-select-only").click();
  await page.keyboard.press("Escape");
  assert.deepEqual(await shown(), ["丙"]);

  // 很矮的視窗：選單留在視窗內。
  await page.setViewportSize({ width: 900, height: 420 });
  await heads.nth(1).click();
  await colors.first().waitFor();
  const box = await pop.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 420, JSON.stringify(box));
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/x3.png` });
  await page.keyboard.press("Escape");
  await toggle.click();
  assert.deepEqual(await shown(), ["甲", "乙", "丙", "丁", "戊"], "再按「篩選」全部取消");
  assert.deepEqual(errors, []);
  await context.close();
});
