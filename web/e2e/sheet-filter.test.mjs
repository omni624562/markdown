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

async function openBook() {
  const opened = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [entry("名單.xlsx")] } },
      read_office: { $base64: await workbook() },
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
