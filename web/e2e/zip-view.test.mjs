/**
 * 點一下 ZIP 壓縮檔：開一個分頁列出裡面的檔案（和附件資料夾清單同一種畫面），資料夾可以點進去、往回走；
 * 點檔案照類型用現有的方式檢視（圖片放大、PDF 檢視分頁、文字唯讀分頁），不能看的類型只能另存到電腦；
 * 有密碼、損壞的壓縮檔說明原因並保留下載。入口：工作項目的附件、檔案樹、郵件的附件、附件資料夾的清單
 * （Wiki 的附件在 wiki-links.test.mjs）。解出來的檔案不會交給預設的程式開啟。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const NOW = Date.now();
const ZIP_URL = "https://ado.test/c/_apis/wit/attachments/z1";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TEMP = "C:\\Users\\me\\AppData\\Local\\Temp\\omarker-zip\\0a1b";

const file = (name, index, size = 2048, dir = "") => ({ name, path: dir ? `${dir}/${name}` : name, isDir: false, size, modified: NOW - 86_400_000, index });
const folder = (name, dir = "") => ({ name, path: dir ? `${dir}/${name}` : name, isDir: true, size: null, modified: null, index: null });
const listing = (over) => ({ name: "測試報告.zip", path: "", parent: null, entries: [], more: false, files: 8, skipped: 0, depth: 1, ...over });

const TOP = listing({
  entries: [
    folder("截圖"),
    file("規格書.pdf", 1, 1_468_006),
    file("說明.txt", 2, 300),
    file("安裝程式.exe", 3, 40_960),
    file("內層.zip", 4, 9000),
    file("大紀錄.log", 5, 3 * 1024 * 1024),
  ],
});
const SHOTS = listing({
  path: "截圖",
  parent: "",
  entries: [folder("原圖", "截圖"), file("登入畫面.png", 6, 4096, "截圖"), file("說明.md", 8, 120, "截圖"), file("首頁.png", 7, 4096, "截圖")],
});
const ORIGINALS = listing({ path: "截圖/原圖", parent: "截圖", entries: [] });

const DETAIL = {
  id: 42,
  title: "修正登入",
  state: "Active",
  kind: "Bug",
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
  attachments: [
    { name: "測試報告.zip", url: ZIP_URL, size: 5_242_880, created: "2026-10-29T03:00:00Z", comment: null },
    { name: "原始碼.7z", url: "https://ado.test/c/_apis/wit/attachments/s7", size: 1024, created: "2026-10-29T03:00:00Z", comment: null },
  ],
  comments: [],
};

const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_item: DETAIL,
  ado_zip_attachment: { id: "z1", name: "測試報告.zip" },
  zip_list: { $by: "dir", values: { "": TOP, 截圖: SHOTS, "截圖/原圖": ORIGINALS } },
  zip_image: `data:image/png;base64,${PNG}`,
  zip_view_file: `${TEMP}\\規格書.pdf`,
  zip_text: "測試環境的帳號請洽王小明。\n第二行",
  zip_save_entry: "C:\\Users\\me\\Downloads\\安裝程式.exe",
  ado_attachment_save: "C:\\Users\\me\\Downloads\\測試報告.zip",
};

async function openItem(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".ado-att").first().waitFor();
}
/** 從工作項目的附件點開壓縮檔，等清單出來。 */
async function openZip(page) {
  await openItem(page);
  await page.locator(".ado-att", { hasText: "測試報告.zip" }).click();
  await page.locator(".issue-body table.folder-list").waitFor();
}
const of = async (page, cmd) => (await calls(page)).filter((c) => c.cmd === cmd);
const count = (page, cmd, n) => page.waitForFunction(([cmd, n]) => window.__fake.calls.filter((c) => c.cmd === cmd).length === n, [cmd, n]);
const names = (page) => page.locator(".issue-body table.folder-list tbody tr td:first-child").evaluateAll((tds) => tds.map((td) => td.textContent.trim()));
const entry = (page, name) => page.locator(".issue-body table.folder-list a.folder-entry", { hasText: name });
const tabName = (page) => page.locator("#tab-bar .tab[aria-selected=true] .tab-name").textContent();
const crumbs = (page) => page.locator(".issue-pane:not([hidden]) .issue-crumb").allTextContents();

test("工作項目的 ZIP 附件：點一下列出裡面的檔案；資料夾點進去、往回走；7z 照舊只能另存", async () => {
  const { page, context, errors } = await open({ desktop });
  await openItem(page);
  const tile = page.locator(".ado-att", { hasText: "測試報告.zip" });
  assert.equal(await tile.getAttribute("title"), null);
  assert.equal(await tile.locator(".ado-att-btn:not(.ado-att-delete)").count(), 1, "原本的下載按鈕還在");
  assert.match(await page.locator(".ado-att", { hasText: "原始碼.7z" }).getAttribute("title"), /另存新檔/, "只做 zip");
  await tile.click();
  await page.locator(".issue-body table.folder-list").waitFor();

  // 原生端收到附件的網址與檔名；不再下載後交給預設的程式。
  const [opened] = await of(page, "ado_zip_attachment");
  assert.equal(opened.args.name, "測試報告.zip");
  assert.match(opened.args.url, /^https:\/\/ado\.test\/c\/_apis\/wit\/attachments\/z1/);
  assert.deepEqual(await of(page, "ado_attachment_open"), []);
  assert.deepEqual((await of(page, "zip_list")).map((c) => c.args), [{ id: "z1", dir: "" }]);

  // 清單：檔名、修改時間、大小；資料夾在前；上面有「全部解壓縮到資料夾…」。
  assert.equal(await tabName(page), "測試報告.zip");
  assert.match(await page.locator(".issue-body").textContent(), /壓縮檔的內容 · 共 8 個檔案/);
  assert.match(await page.locator(".issue-body").textContent(), /6 個項目/);
  const rows = await page.locator(".issue-body table.folder-list tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())));
  assert.deepEqual(rows.map((r) => [r[0], r[2]]), [
    ["截圖", "資料夾"],
    ["規格書.pdf", "1.4 MB"],
    ["說明.txt", "300 位元組"],
    ["安裝程式.exe", "40.0 KB"],
    ["內層.zip", "8.8 KB"],
    ["大紀錄.log", "3.0 MB"],
  ]);
  // 昨天改的：跨年（1 月 1 日執行）時顯示「年/月/日」。
  assert.match(rows[1][1], /^(\d+\/\d+ \d\d:\d\d|\d{4}\/\d+\/\d+)$/);
  assert.equal(await page.locator(".issue-body table.folder-list a.folder-entry .icon").count(), 6, "每一項前面有圖示");
  assert.equal(await page.locator(".issue-body table.folder-list .zip-save").count(), 5, "每個檔案都有「另存到電腦…」，資料夾沒有");
  assert.equal(await page.locator(".issue-body a.folder-action", { hasText: "全部解壓縮到資料夾…" }).count(), 1);

  // 點資料夾往裡面走：第一列是上一層，上方的路徑可以點回去。
  await entry(page, "截圖").click();
  await entry(page, "登入畫面.png").waitFor();
  assert.deepEqual(await names(page), ["上一層（測試報告.zip）", "原圖", "登入畫面.png", "說明.md", "首頁.png"]);
  assert.equal(await tabName(page), "截圖");
  assert.deepEqual(await crumbs(page), ["測試報告.zip"]);
  await entry(page, "原圖").click();
  await page.locator(".issue-body table.folder-list a.folder-entry", { hasText: "上一層（截圖）" }).waitFor();
  assert.deepEqual(await crumbs(page), ["測試報告.zip", "截圖"]);
  // 上一層；再用上方的路徑直接回到最上層。
  await entry(page, "上一層（截圖）").click();
  await entry(page, "首頁.png").waitFor();
  await page.locator(".issue-pane:not([hidden]) .issue-crumb", { hasText: "測試報告.zip" }).click();
  await entry(page, "規格書.pdf").waitFor();
  assert.deepEqual(await names(page), ["截圖", "規格書.pdf", "說明.txt", "安裝程式.exe", "內層.zip", "大紀錄.log"]);
  assert.equal((await of(page, "ado_zip_attachment")).length, 1, "切換資料夾不重新下載");
  assert.deepEqual(errors, []);
  await context.close();
});

test("點壓縮檔裡的圖片、PDF、文字檔：用現有的檢視方式開；都不交給預設的程式", async () => {
  const { page, context, errors } = await open({ desktop });
  await openZip(page);

  // 圖片：放大檢視，同一層的圖片是一組（可以換下一張）。
  await entry(page, "截圖").click();
  await entry(page, "首頁.png").click();
  const box = page.locator("dialog.lightbox[open]");
  await box.waitFor();
  assert.equal(await box.locator(".lightbox-count").textContent(), "2 / 2");
  assert.equal(await box.locator(".lightbox-name").textContent(), "首頁.png");
  assert.deepEqual((await of(page, "zip_image")).map((c) => c.args), [{ id: "z1", index: 7 }], "點的那一張先讀");
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector("dialog.lightbox .lightbox-name")?.textContent === "登入畫面.png");
  await count(page, "zip_image", 2);
  assert.deepEqual((await of(page, "zip_image"))[1].args, { id: "z1", index: 6 });
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "detached" });

  // Markdown：照常排版的唯讀分頁。
  await entry(page, "說明.md").click();
  await page.locator(".issue-body", { hasText: "測試環境的帳號請洽王小明。" }).waitFor();
  assert.equal(await tabName(page), "說明.md");
  assert.deepEqual(await crumbs(page), ["測試報告.zip", "截圖"], "上方的路徑可以回到所在的資料夾");
  await page.keyboard.press("Alt+ArrowLeft");
  await entry(page, "上一層（測試報告.zip）").click();
  await entry(page, "規格書.pdf").waitFor();

  // PDF：解到暫存資料夾，開成檢視分頁；沒有「用預設的程式開啟」，改成「另存到電腦…」。
  await entry(page, "規格書.pdf").click();
  const frame = page.locator(".pdf-view iframe.pdf-view-frame");
  await frame.waitFor({ state: "attached" });
  assert.match(decodeURIComponent(await frame.getAttribute("src")), /omarker-zip.*規格書\.pdf$/);
  assert.deepEqual((await of(page, "zip_view_file")).map((c) => c.args), [{ id: "z1", index: 1 }]);
  assert.equal(await page.locator('#issue-external:not([hidden])[aria-label="用預設的程式開啟"]').count(), 0);
  await page.locator('#issue-external:not([hidden])[aria-label="另存到電腦…"]').click();
  await count(page, "zip_save_entry", 1);
  assert.deepEqual((await of(page, "zip_save_entry"))[0].args, { id: "z1", index: 1 });
  await page.keyboard.press("Alt+ArrowLeft");
  await entry(page, "說明.txt").waitFor();

  // 文字檔：唯讀的分頁（程式碼區塊），不是可以編輯、存檔的文件。
  await entry(page, "說明.txt").click();
  await page.locator(".issue-body pre", { hasText: "測試環境的帳號請洽王小明。" }).waitFor();
  assert.equal(await tabName(page), "說明.txt");
  assert.deepEqual((await of(page, "zip_text")).map((c) => c.args), [{ id: "z1", index: 8 }, { id: "z1", index: 2 }]);
  assert.equal(await page.locator(".issue-pane:not([hidden])").count(), 1, "開在唯讀的檢視區");
  assert.deepEqual(await of(page, "reopen_file"), [], "不當成一般的文件開啟");

  // 從頭到尾沒有把任何檔案交給預設的程式，也沒有存成離線副本。
  for (const cmd of ["open_with_default", "ado_attachment_open", "open_external"]) assert.deepEqual(await of(page, cmd), [], cmd);
  const kept = (await of(page, "offline_put")).map((c) => c.args.key).filter((k) => /zip/.test(k));
  assert.deepEqual(kept, [], "壓縮檔的內容不存成離線副本");
  assert.deepEqual(errors, []);
  await context.close();
});

test("不能直接看的類型（執行檔）只能另存到電腦；太大的文字檔不直接開；全部解壓縮完成後說明解到哪裡", async () => {
  const done = { folder: "C:\\Users\\me\\Downloads\\測試報告", files: 7, failed: [{ path: "大檔.bin", reason: "解開後超過 200 MB，oMarker 不直接解開" }], failedCount: 1, skipped: 0, stopped: null };
  const { page, context, errors } = await open({ desktop: { ...desktop, zip_extract_all: done } });
  await openZip(page);

  // 執行檔：點了只說明、提供另存；那一列也有另存的按鈕。
  const exe = entry(page, "安裝程式.exe");
  assert.equal(await exe.getAttribute("title"), "不能在 oMarker 裡直接看，只能另存到電腦");
  await exe.click();
  const tip = page.locator(".toast", { hasText: "「安裝程式.exe」不能在 oMarker 裡直接看，只能另存到電腦。" });
  await tip.waitFor();
  await tip.locator("button", { hasText: "另存到電腦…" }).click();
  await count(page, "zip_save_entry", 1);
  await page.locator(".toast", { hasText: "已存到 C:\\Users\\me\\Downloads\\安裝程式.exe" }).waitFor();
  await page.locator(".issue-body table.folder-list tr", { hasText: "安裝程式.exe" }).locator(".zip-save").click();
  await count(page, "zip_save_entry", 2);
  assert.deepEqual((await of(page, "zip_save_entry")).map((c) => c.args), [{ id: "z1", index: 3 }, { id: "z1", index: 3 }]);
  assert.equal(await page.locator(".issue-body table.folder-list tr", { hasText: "安裝程式.exe" }).locator(".zip-save").getAttribute("aria-label"), "另存「安裝程式.exe」");
  for (const cmd of ["zip_view_file", "zip_text", "zip_image", "open_with_default"]) assert.deepEqual(await of(page, cmd), [], cmd);

  // 超過 2 MB 的文字檔：不讀，說明並提供另存。
  await entry(page, "大紀錄.log").click();
  await page.locator(".toast", { hasText: "「大紀錄.log」超過 2 MB，不直接顯示" }).waitFor();
  assert.deepEqual(await of(page, "zip_text"), []);

  // 全部解壓縮：原生端選資料夾、解壓縮；完成後說明解到哪裡、哪些沒解。
  await page.locator(".issue-body a.folder-action", { hasText: "全部解壓縮到資料夾…" }).click();
  await count(page, "zip_extract_all", 1);
  assert.deepEqual((await of(page, "zip_extract_all"))[0].args, { id: "z1" });
  const result = page.locator(".toast", { hasText: "已解壓縮 7 個檔案到 C:\\Users\\me\\Downloads\\測試報告" });
  await result.waitFor();
  assert.match(await result.textContent(), /有 1 個檔案沒有解出來（例如「大檔\.bin」：解開後超過 200 MB/);
  assert.equal(await tabName(page), "測試報告.zip", "還在清單上");
  assert.deepEqual(errors, []);
  await context.close();
});

test("有密碼、損壞的壓縮檔：說明原因，可以把壓縮檔存到電腦；重試會重新開啟", async () => {
  const locked = await open({ desktop: { ...desktop, ado_zip_attachment: { $error: "這個壓縮檔有密碼，oMarker 不能直接看" } } });
  await openItem(locked.page);
  await locked.page.locator(".ado-att", { hasText: "測試報告.zip" }).click();
  const body = locked.page.locator(".issue-body", { hasText: "沒辦法顯示這個壓縮檔的內容" });
  await body.waitFor();
  assert.match(await body.textContent(), /這個壓縮檔有密碼，oMarker 不能直接看/);
  assert.equal(await locked.page.locator(".issue-body table.folder-list").count(), 0);
  assert.equal(await tabName(locked.page), "測試報告.zip");
  await locked.page.locator(".issue-body a.folder-action", { hasText: "把壓縮檔另存到電腦…" }).click();
  await count(locked.page, "ado_attachment_save", 1);
  assert.equal((await of(locked.page, "ado_attachment_save"))[0].args.name, "測試報告.zip");
  assert.deepEqual(locked.errors, []);
  await locked.context.close();

  // 損壞：一樣說明；按「重試」再請原生端開一次（這次讀得到）。
  const broken = await open({ desktop: { ...desktop, ado_zip_attachment: [{ $error: "壓縮檔的內容損壞，讀不出來" }, { id: "z1", name: "測試報告.zip" }] } });
  await openItem(broken.page);
  await broken.page.locator(".ado-att", { hasText: "測試報告.zip" }).click();
  await broken.page.locator(".issue-body", { hasText: "壓縮檔的內容損壞，讀不出來" }).waitFor();
  await broken.page.locator(".issue-body a.folder-action", { hasText: "重試" }).click();
  await broken.page.locator(".issue-body table.folder-list").waitFor();
  assert.equal((await of(broken.page, "ado_zip_attachment")).length, 2);
  assert.deepEqual(broken.errors, []);
  await broken.context.close();
});

test("讀取中先顯示檔名與「讀取中…」；原生端說壓縮檔已經關閉時自動重新開啟一次", async () => {
  const slow = await open({ desktop: { ...desktop, ado_zip_attachment: { $delay: 1500, value: { id: "z1", name: "測試報告.zip" } } } });
  await openItem(slow.page);
  await slow.page.locator(".ado-att", { hasText: "測試報告.zip" }).click();
  await slow.page.locator(".issue-pane:not([hidden]) .issue-status", { hasText: "讀取中…" }).waitFor();
  assert.equal(await tabName(slow.page), "測試報告.zip", "還沒下載完就看得到是哪個壓縮檔");
  await slow.page.locator(".issue-body table.folder-list").waitFor();
  assert.deepEqual(slow.errors, []);
  await slow.context.close();

  const closed = await open({ desktop: { ...desktop, zip_list: [{ $error: "zip-closed" }, TOP] } });
  await openZip(closed.page);
  assert.equal((await of(closed.page, "ado_zip_attachment")).length, 2, "重新開啟一次");
  assert.deepEqual(await names(closed.page), ["截圖", "規格書.pdf", "說明.txt", "安裝程式.exe", "內層.zip", "大紀錄.log"]);
  assert.deepEqual(closed.errors, []);
  await closed.context.close();
});

test("壓縮檔裡的壓縮檔：可以再點進去看；到第 3 層就不再往裡面開，只能另存", async () => {
  const INNER = listing({ name: "內層.zip", depth: 2, files: 1, entries: [file("最裡面.txt", 0, 20)] });
  const nested = await open({
    desktop: { ...desktop, zip_open_nested: { id: "z2", name: "內層.zip" }, zip_list: { $by: "id", values: { z1: TOP, z2: INNER } } },
  });
  await openZip(nested.page);
  assert.equal(await entry(nested.page, "內層.zip").getAttribute("title"), null);
  await entry(nested.page, "內層.zip").click();
  await entry(nested.page, "最裡面.txt").waitFor();
  assert.deepEqual((await of(nested.page, "zip_open_nested")).map((c) => c.args), [{ id: "z1", index: 4 }]);
  assert.equal(await tabName(nested.page), "內層.zip");
  assert.match(await nested.page.locator(".issue-pane:not([hidden]) .issue-head, .issue-pane:not([hidden])").first().textContent(), /「測試報告\.zip」裡的檔案/);
  assert.deepEqual(nested.errors, []);
  await nested.context.close();

  // 已經在第 3 層：裡面的壓縮檔不再開，說明並提供另存。
  const deep = await open({ desktop: { ...desktop, zip_list: listing({ depth: 3, entries: [file("更裡面.zip", 0, 500)] }) } });
  await openZip(deep.page);
  await entry(deep.page, "更裡面.zip").click();
  await deep.page.locator(".toast", { hasText: "壓縮檔裡的壓縮檔最多看到第 3 層；「更裡面.zip」請另存到電腦再開啟。" }).waitFor();
  assert.deepEqual(await of(deep.page, "zip_open_nested"), []);
  assert.deepEqual(deep.errors, []);
  await deep.context.close();
});

test("上千個項目、很長的檔名、很窄的視窗：清單不會撐破畫面，最後一項也看得到；空的壓縮檔有一句話", async () => {
  const long = `${"很長的檔名_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".repeat(6)}.pdf`;
  const many = listing({
    more: true,
    files: 1500,
    skipped: 3,
    entries: [file(long, 0, 123_456_789), ...Array.from({ length: 999 }, (_, i) => file(`第 ${i + 1} 輪壓測結果_${"x".repeat(i % 40)}.log`, i + 1, 1024 * (i + 1)))],
  });
  const { page, context, errors } = await open({ desktop: { ...desktop, zip_list: many }, viewport: { width: 520, height: 640 } });
  await openZip(page);
  assert.equal(await page.locator(".issue-body table.folder-list tbody tr").count(), 1000);
  const text = await page.locator(".issue-body").textContent();
  assert.match(text, /只列出前 1000 個項目/);
  assert.match(text, /共 1500 個檔案/);
  assert.match(text, /另外有 3 個項目沒有列出（路徑不安全，或是符號連結）。/);
  // 不會左右撐破：內容區與整個頁面都沒有水平捲軸；長檔名折行、「另存」的按鈕還在畫面內。
  const fit = await page.evaluate(() => {
    const body = document.querySelector(".issue-pane:not([hidden]) .issue-body");
    const table = body.querySelector("table.folder-list");
    const save = table.querySelector(".zip-save").getBoundingClientRect();
    return {
      page: document.documentElement.scrollWidth <= window.innerWidth,
      body: body.scrollWidth <= body.clientWidth + 1,
      table: table.getBoundingClientRect().right <= body.getBoundingClientRect().right + 1,
      save: save.right <= window.innerWidth && save.width > 0,
    };
  });
  assert.deepEqual(fit, { page: true, body: true, table: true, save: true });
  // 最後一項捲得到、點得到。
  const last = page.locator(".issue-body table.folder-list tbody tr").last();
  await last.scrollIntoViewIfNeeded();
  assert.match(await last.textContent(), /第 999 輪壓測結果/);
  await last.locator(".zip-save").click();
  await count(page, "zip_save_entry", 1);
  assert.deepEqual((await of(page, "zip_save_entry"))[0].args, { id: "z1", index: 999 });
  assert.deepEqual(errors, []);
  await context.close();

  const empty = await open({ desktop: { ...desktop, zip_list: listing({ files: 0 }) } });
  await openItem(empty.page);
  await empty.page.locator(".ado-att", { hasText: "測試報告.zip" }).click();
  await empty.page.locator(".issue-body", { hasText: "這個壓縮檔是空的。" }).waitFor();
  assert.equal(await empty.page.locator(".issue-body table.folder-list").count(), 0);
  assert.deepEqual(empty.errors, []);
  await empty.context.close();
});

const ROOT = "C:\\Users\\me\\Documents\\產品筆記";
const at = (name) => `${ROOT}\\${name}`;
const treeEntry = (name) => ({ name, path: at(name), isDir: false });
const row = (page, name) => page.locator(`#file-tree .tree-row[data-path="${at(name).replace(/\\/g, "\\\\")}"]`);

test("檔案樹裡的 .zip：點一下列出內容（就地讀，不當成文字檔開）", async () => {
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [treeEntry("README.md"), treeEntry("壓測報告.zip")] } },
      zip_open_file: { id: "z9", name: "壓測報告.zip" },
      zip_list: listing({ name: "壓測報告.zip", files: 1, entries: [file("第一輪結果.txt", 0, 64)] }),
      zip_text: "TPS 1200",
    },
  });
  await row(page, "壓測報告.zip").click();
  await entry(page, "第一輪結果.txt").waitFor();
  assert.deepEqual((await of(page, "zip_open_file")).map((c) => c.args), [{ path: at("壓測報告.zip") }]);
  assert.deepEqual((await of(page, "zip_list")).map((c) => c.args), [{ id: "z9", dir: "" }]);
  assert.deepEqual(await of(page, "reopen_file"), []);
  assert.equal(await tabName(page), "壓測報告.zip");
  assert.match(await page.locator(".issue-pane:not([hidden])").textContent(), /產品筆記/, "標頭寫所在的資料夾");
  await entry(page, "第一輪結果.txt").click();
  await page.locator(".issue-body pre", { hasText: "TPS 1200" }).waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

test("郵件（.msg）裡的 ZIP 附件：點一下列出內容；從壓縮檔裡開的郵件，附件一樣不能交給預設的程式", async () => {
  const { mailFile } = await import("./msg-fixture.mjs");
  const png = Buffer.from(PNG, "base64");
  const zipBytes = Buffer.from("PK 假的壓縮檔內容");
  const mail = mailFile({ png, images: [{ name: "測試報告.zip", data: zipBytes }] });
  const { page, context, errors } = await open({
    desktop: {
      startup_target: { kind: "folder", path: ROOT, name: "產品筆記" },
      list_dir: { $by: "path", values: { [ROOT]: [treeEntry("上線時程確認.msg")] } },
      read_office: { $base64: mail },
      zip_open_data: { id: "z5", name: "測試報告.zip" },
      zip_list: listing({ files: 1, entries: [file("轉寄的通知.msg", 0, 9000)] }),
      zip_view_file: `${TEMP}\\轉寄的通知.msg`,
      view_temp_file: `${TEMP.replace("0a1b", "2c3d")}\\規格書.pdf`,
    },
  });
  await row(page, "上線時程確認.msg").click();
  const view = page.locator(".office-view .office-view-content");
  await view.locator(".office-mail-attachments").waitFor();
  await view.locator(".office-mail-open", { hasText: "測試報告.zip" }).click();
  await entry(page, "轉寄的通知.msg").waitFor();
  const [sent] = await of(page, "zip_open_data");
  assert.equal(sent.args.name, "測試報告.zip");
  assert.equal(Buffer.from(sent.args.data, "base64").toString("utf8"), "PK 假的壓縮檔內容");
  assert.match(await page.locator(".issue-pane:not([hidden])").textContent(), /「上線時程確認\.msg」的附件/);

  // 壓縮檔裡的郵件：開成檢視分頁，沒有「用預設的程式開啟」；它的附件存到壓縮檔的暫存資料夾（isolated），一樣沒有。
  await entry(page, "轉寄的通知.msg").click();
  const inner = page.locator(".issue-pane:not([hidden]) .office-view-content");
  await inner.locator(".office-mail-open", { hasText: "規格書.pdf" }).waitFor();
  assert.equal(await page.locator('#issue-external:not([hidden])[aria-label="用預設的程式開啟"]').count(), 0);
  assert.equal(await page.locator('#issue-external:not([hidden])[aria-label="另存到電腦…"]').count(), 1);
  await inner.locator(".office-mail-open", { hasText: "規格書.pdf" }).click();
  await page.locator(".pdf-view iframe.pdf-view-frame").waitFor({ state: "attached" });
  assert.equal((await of(page, "view_temp_file"))[0].args.isolated, true);
  assert.equal(await page.locator('#issue-external:not([hidden])[aria-label="用預設的程式開啟"]').count(), 0);
  assert.deepEqual(await of(page, "open_with_default"), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test("附件資料夾清單裡的 .zip：點一下列出內容，不當成文字檔開", async () => {
  const URL = "https://ado.test/c/0a1b2c3d/_apis/wit/attachments/9f8e7d6c?fileName=測試報告路徑.txt";
  const SHARE = "\\\\tfs\\產品文件\\測試報告";
  const shared = (name, size = 2048) => ({ name, path: `${SHARE}\\${name}`, isDir: false, size, modified: NOW });
  const { page, context, errors } = await open({
    desktop: {
      ado_account: { url: "https://ado.test/c", name: "王小明" },
      ado_work_item: { ...DETAIL, attachments: [], comments: [{ id: 9, author: "李大同", created: "2026-11-17T01:00:00Z", text: `<div>測試報告的位置：${URL}</div>` }] },
      ado_attachment_text: SHARE,
      ado_attachment_folder: SHARE,
      ado_browse_folder: { path: SHARE, parent: null, entries: [shared("壓測報告.zip", 5_000_000), shared("說明.md", 300)], more: false },
      zip_open_file: { id: "z7", name: "壓測報告.zip" },
      zip_list: listing({ name: "壓測報告.zip", files: 1, entries: [file("結果.csv", 0, 64)] }),
    },
  });
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-comment[data-index]");
  await page.locator(".ado-comment a", { hasText: "attachments" }).click();
  await page.locator(".issue-body table.folder-list").getByRole("link", { name: "壓測報告.zip" }).click();
  await entry(page, "結果.csv").waitFor();
  const order = (await calls(page)).filter((c) => ["ado_browse_opened", "zip_open_file", "reopen_file"].includes(c.cmd)).map((c) => [c.cmd, c.args.path]);
  assert.deepEqual(order, [["ado_browse_opened", `${SHARE}\\壓測報告.zip`], ["zip_open_file", `${SHARE}\\壓測報告.zip`]]);
  assert.equal(await tabName(page), "壓測報告.zip");
  assert.deepEqual(errors, []);
  await context.close();
});
