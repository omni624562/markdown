/**
 * PowerPoint 簡報在內建檢視裡修改文字（app/doc-edit.ts、app/slide-edit.ts、pptx-edit.ts）：「修改文字」後每張投影片的文字方塊、
 * 表格可以直接打字，Enter 在同一個方塊裡分段、Shift+Enter 換行，Ctrl+S 存回（只改有編輯的投影片，格式照舊）。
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

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const rels = (...items) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
const sp = (id, ph, body) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr/><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ""}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`;
const slide = (tree) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:sld>`;
const cell = (text) => `<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="zh-TW"/><a:t>${text}</a:t></a:r></a:p></a:txBody></a:tc>`;

const SLIDE3 = slide(sp(2, "title", '<a:p><a:r><a:rPr lang="zh-TW"/><a:t>謝謝</a:t></a:r></a:p>'));

async function powerPointFile() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file("ppt/presentation.xml", `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst></p:presentation>`);
  zip.file("ppt/_rels/presentation.xml.rels", rels(rel("rId2", "slide", "slides/slide1.xml"), rel("rId3", "slide", "slides/slide2.xml"), rel("rId4", "slide", "slides/slide3.xml")));
  zip.file(
    "ppt/slides/slide1.xml",
    slide(
      sp(2, "title", '<a:p><a:r><a:rPr lang="zh-TW"/><a:t>產品介紹</a:t></a:r></a:p>') +
        sp(3, "", '<a:p><a:r><a:rPr lang="zh-TW" b="1"/><a:t>重點</a:t></a:r><a:r><a:rPr lang="zh-TW"/><a:t>：速度快</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:rPr lang="zh-TW" sz="1800"/><a:t>補充說明</a:t></a:r></a:p>') +
        sp(4, "body", '<a:p><a:endParaRPr lang="zh-TW" sz="2000"/></a:p>') +
        '<p:pic><p:nvPicPr><p:cNvPr id="5" name="圖" descr="架構圖"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr/></p:pic>',
    ),
  );
  zip.file(
    "ppt/slides/slide2.xml",
    slide(sp(2, "title", '<a:p><a:r><a:rPr lang="zh-TW"/><a:t>時程</a:t></a:r></a:p>') + `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="表格"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="1"/><a:gridCol w="1"/></a:tblGrid><a:tr h="1">${cell("階段")}${cell("日期")}</a:tr><a:tr h="1">${cell("上線")}${cell("12 月")}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`),
  );
  zip.file("ppt/slides/slide3.xml", SLIDE3);
  return zip.generateAsync({ type: "nodebuffer" });
}

const desktopFor = (original) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
  list_dir: { $by: "path", values: { [ROOT]: [entry("產品介紹.pptx")] } },
  read_office: { $base64: original.toString("base64") },
  save_sheet: { kind: "saved", hash: "h2" },
});

/** 存出來的投影片。 */
async function savedSlides(page, n = 0) {
  const saved = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet").map((c) => c.args));
  const zip = await JSZip.loadAsync(Buffer.from(saved[n].dataBase64, "base64"));
  const read = (i) => zip.file(`ppt/slides/slide${i}.xml`).async("string");
  return { args: saved[n], slides: [await read(1), await read(2), await read(3)] };
}

async function startEditing(page) {
  await row(page, "產品介紹.pptx").click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator(".office-slide h2").first().waitFor();
  await content.locator(".doc-edit-start").click();
  const editor = content.locator(".slide-editor");
  await editor.waitFor();
  return { content, editor };
}

test("PowerPoint 簡報可以修改文字：標題、文字方塊、表格，Enter 在同一個方塊裡分段，Ctrl+S 存回（格式照舊、沒改的投影片不動）", async () => {
  const original = await powerPointFile();
  const { createHash } = await import("node:crypto");
  const { page, context, errors } = await open({ desktop: desktopFor(original) });
  const { content, editor } = await startEditing(page);
  assert.equal(await content.locator(".office-doc").isHidden(), true);
  assert.equal(await page.locator("#status-view .status-view-label").textContent(), "PowerPoint・可以修改", "可以修改的檔案狀態列不標唯讀");
  assert.deepEqual(await editor.locator(".office-slide > small").allTextContents(), ["第 1 張", "第 2 張", "第 3 張"]);
  const slide1 = editor.locator(".office-slide").nth(0);
  assert.deepEqual(await slide1.locator(".doc-shape").evaluateAll((list) => list.map((b) => [...b.querySelectorAll("p")].map((p) => p.textContent))), [["產品介紹"], ["重點：速度快", "補充說明"], [""]]);
  assert.equal(await slide1.locator(".doc-shape p").first().getAttribute("class"), "doc-h2");
  assert.equal(await slide1.locator(".doc-edit-image").count(), 1, "圖片是不能編輯的記號");
  assert.equal(await editor.evaluate((e) => document.activeElement?.closest(".doc-shape")?.textContent), "產品介紹", "游標在第一個方塊");
  const save = content.locator(".doc-save");
  assert.equal(await save.isDisabled(), true);

  // 標題改字。
  await page.keyboard.press("End");
  await page.keyboard.type("（新版）");
  // 「補充說明」後面 Enter 新增一段（還在同一個方塊裡）。
  await slide1.locator("p", { hasText: "補充說明" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("第三點");
  assert.deepEqual(await slide1.locator(".doc-shape").nth(1).locator("p").allTextContents(), ["重點：速度快", "補充說明", "第三點"]);
  // 粗體的「重點」後面插字：照粗體那段的格式。
  await slide1.locator("p", { hasText: "重點" }).click();
  await page.keyboard.press("Home");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.type("一");
  // 表格的「12 月」改成「1 月」。
  await editor.locator("td", { hasText: "12 月" }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  assert.equal(await save.isDisabled(), false);

  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_sheet"));
  const { args, slides } = await savedSlides(page);
  assert.equal(args.path, at("產品介紹.pptx"));
  assert.equal(args.expected, createHash("sha256").update(original).digest("hex"));
  assert.match(slides[0], /<a:t>產品介紹（新版）<\/a:t>/);
  assert.match(slides[0], /<a:rPr lang="zh-TW" b="1"\/><a:t>重點一<\/a:t>/);
  assert.match(slides[0], /<a:t>：速度快<\/a:t>/);
  // 新的段落照「補充說明」的段落與文字格式。
  assert.match(slides[0], /<a:p><a:pPr lvl="1"\/><a:r><a:rPr lang="zh-TW" sz="1800"\/><a:t>第三點<\/a:t><\/a:r><\/a:p><\/p:txBody>/);
  assert.match(slides[0], /<p:pic>/);
  assert.match(slides[1], /<a:t>1 月<\/a:t>/);
  assert.match(slides[0], /^<\?xml version="1.0" encoding="UTF-8" standalone="yes"\?>\r\n<p:sld /);
  assert.equal(slides[2], SLIDE3, "沒改的投影片原樣保留");
  await content.locator(".doc-save:not(.sheet-dirty)").waitFor();

  // 完成：回到一般的檢視，內容是存好的。
  await content.locator(".doc-edit-done").click();
  await content.locator(".office-doc h2", { hasText: "產品介紹（新版）" }).waitFor();
  assert.equal(await editor.count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("PowerPoint 簡報：空的文字方塊可以打字，Shift+Enter 是換行，Backspace 併段；還沒存時按「完成」先問", async () => {
  const { page, context, errors } = await open({ desktop: desktopFor(await powerPointFile()) });
  const { content, editor } = await startEditing(page);
  const slide1 = editor.locator(".office-slide").nth(0);
  // 空的方塊。
  await slide1.locator(".doc-shape").nth(2).click();
  await page.keyboard.type("第一行");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("第二行");
  // 「補充說明」併到上一段。
  await slide1.locator("p", { hasText: "補充說明" }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  assert.deepEqual(await slide1.locator(".doc-shape").nth(1).locator("p").allTextContents(), ["重點：速度快補充說明"]);

  // 還沒存：按「完成」先問，取消就留著。
  await content.locator(".doc-edit-done").click();
  const dialog = page.locator("dialog[open]", { hasText: "儲存「產品介紹.pptx」的變更？" });
  await dialog.waitFor();
  await dialog.locator("button", { hasText: "取消" }).click();
  assert.equal(await editor.count(), 1);
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "save_sheet"));
  const { slides } = await savedSlides(page);
  assert.match(slides[0], /<a:p><a:r><a:rPr lang="zh-TW" sz="2000"\/><a:t>第一行<\/a:t><\/a:r><a:br><a:rPr lang="zh-TW" sz="2000"\/><\/a:br><a:r><a:rPr lang="zh-TW" sz="2000"\/><a:t>第二行<\/a:t><\/a:r><a:endParaRPr lang="zh-TW" sz="2000"\/><\/a:p>/);
  assert.match(slides[0], /<a:t>：速度快補充說明<\/a:t>/);
  assert.doesNotMatch(slides[0], /lvl="1"/, "併掉的段落拿掉");
  assert.deepEqual(errors, []);
  await context.close();
});

test("工作項目的 PowerPoint 附件也可以修改：存檔時上傳成同名的新附件並拿掉原本的", async () => {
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
    attachments: [{ name: "產品介紹.pptx", url: OLD, size: 4096, created: "2026-10-29T03:00:00Z", comment: null }],
    comments: [],
  };
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: detail,
      ado_attachment_view: "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-attachments\\0a1b\\產品介紹.pptx",
      read_office: { $base64: (await powerPointFile()).toString("base64") },
      ado_attachment_upload: NEW,
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".ado-att", { hasText: "產品介紹.pptx" }).click();
  const content = page.locator(".office-view .office-view-content").last();
  await content.locator(".doc-edit-start").click();
  assert.equal(await page.locator("#status-view .status-view-label").textContent(), "PowerPoint・可以修改");
  await content.locator(".slide-editor td", { hasText: "上線" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("日");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_work_item_update"));
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_attachment_upload"))).length, 1);
  const [update] = await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "ado_work_item_update").map((c) => c.args));
  assert.deepEqual(update.change.attachments, [NEW]);
  assert.equal(update.change.attachmentsRemove[0].split("?")[0], OLD);
  assert.equal((await page.evaluate(() => window.__fake.calls.filter((c) => c.cmd === "save_sheet"))).length, 0, "附件不存到電腦上的檔案");
  assert.deepEqual(errors, []);
  await context.close();
});
