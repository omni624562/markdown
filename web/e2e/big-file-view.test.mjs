/**
 * 在檢視分頁裡開很大的 PDF、Office 文件（app/big-file.ts）：開分頁之前先問原生端檔案多大（view_prepare）。
 * 小檔案照舊直接開；大檔案由原生端分段複製到本機的暫存資料夾（view_copy），畫面上有進度，可以取消或改用預設的程式開啟；
 * 50 MB 以上先問；這次複製過的再開不用重讀。分頁的標頭、「用預設的程式開啟」、還原分頁都用原本的路徑。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Document, Packer, Paragraph } from "docx";
import { calls, open } from "./helpers.mjs";

const MB = 1024 * 1024;
const ROOT = "\\\\tfs-nas\\產品文件";
const at = (name) => `${ROOT}\\${name}`;
const entry = (name) => ({ name, path: at(name), isDir: false });
const row = (page, name) => page.locator(`#file-tree .tree-row[data-path="${at(name).replace(/\\/g, "\\\\")}"]`);
/** 原生端複製到暫存資料夾的位置。 */
const temp = (name) => `C:\\Users\\me\\AppData\\Local\\Temp\\omarker-viewing\\00000000000000a1\\${name}`;
const PDF = "規格書.pdf";

const desktop = (more) => ({
  startup_target: { kind: "folder", path: ROOT, name: "產品文件" },
  list_dir: { $by: "path", values: { [ROOT]: [entry("README.md"), entry(PDF), entry("系統設計書.docx")] } },
  reopen_file: { $by: "path", values: { [at("README.md")]: { path: at("README.md"), name: "README.md", text: "# 產品文件\n\n", encoding: "utf-8" } } },
  ...more,
});
const of = async (page, cmd) => (await calls(page)).filter((c) => c.cmd === cmd);
const frame = (page) => page.locator(".pdf-view iframe.pdf-view-frame");
const progress = (page) => page.locator(".toast.toast-progress");
const tabNames = (page) => page.locator("#tab-bar .tab .tab-name").allTextContents();

test("小檔案：照舊直接開，沒有多出提示", async () => {
  const { page, context, errors } = await open({ desktop: desktop({ view_prepare: { size: 2 * MB, local: null, copy: false } }) });
  await row(page, PDF).click();
  await frame(page).waitFor({ state: "attached" });
  assert.equal(decodeURIComponent(await frame(page).getAttribute("src")), `http://mdimg.localhost/${at(PDF)}`, "直接讀原本的檔案");
  assert.deepEqual((await of(page, "view_prepare")).map((c) => c.args), [{ path: at(PDF) }], "只問一次大小");
  assert.equal((await of(page, "view_copy")).length, 0);
  assert.equal(await progress(page).count(), 0);
  assert.equal(await page.locator("dialog.choice[open]").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("20 MB 的 PDF：顯示讀取進度，讀完開成分頁；標頭、用預設的程式開啟、還原分頁都用原本的路徑", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ view_prepare: { size: 20 * MB, local: null, copy: true }, view_copy: { $delay: 1500, value: temp(PDF) } }),
  });
  await row(page, PDF).click();
  await progress(page).waitFor();
  assert.match(await progress(page).textContent(), /正在讀取「規格書\.pdf」（20\.0 MB）…/);
  assert.equal(await progress(page).locator(".toast-progress-percent").textContent(), "0%");
  assert.deepEqual(await progress(page).locator("button").allTextContents(), ["改用預設的程式開啟", "取消"]);
  assert.equal(await frame(page).count(), 0, "讀完之前還沒有分頁");
  const [copy] = await of(page, "view_copy");
  assert.equal(copy.args.path, at(PDF));
  // 原生端送來進度。
  await page.evaluate(([id, MB]) => window.__fake.emit("view-copy-progress", { id, done: 7 * MB, total: 20 * MB }), [copy.args.id, MB]);
  assert.equal(await progress(page).locator(".toast-progress-percent").textContent(), "35%");
  assert.equal(await progress(page).locator("progress").evaluate((el) => el.value), 0.35);
  // 別的複製的進度不會算到這一則。
  await page.evaluate(() => window.__fake.emit("view-copy-progress", { id: "別的", done: 9, total: 10 }));
  assert.equal(await progress(page).locator(".toast-progress-percent").textContent(), "35%");

  await frame(page).waitFor({ state: "attached" });
  assert.equal(decodeURIComponent(await frame(page).getAttribute("src")), `http://mdimg.localhost/${temp(PDF)}`, "分頁讀本機的暫存檔");
  await progress(page).waitFor({ state: "detached" });
  assert.equal(await page.locator("#tab-bar .tab[aria-selected=true] .tab-name").textContent(), PDF);
  const label = await page.locator(".issue-label").textContent();
  assert.match(label, /產品文件/, "標頭是原本的位置");
  assert.doesNotMatch(label, /omarker-viewing|Temp/);
  await page.locator('#issue-external[aria-label="用預設的程式開啟"]').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_with_default"));
  assert.deepEqual((await of(page, "open_with_default")).map((c) => c.args.path), [at(PDF)], "交給預設程式的是原本的檔案");
  const saved = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  assert.ok(saved.includes(JSON.stringify(`pdf:${at(PDF)}`).slice(1, -1).replace(/\\/g, "\\\\")) || saved.includes(`pdf:${at(PDF)}`.replace(/\\/g, "\\\\\\\\")), "記住的分頁是原本的路徑");
  assert.ok(!saved.includes("omarker-viewing"), "暫存檔的位置不會記下來");

  // 重開程式：還原的分頁走同一個流程（再複製一次，讀暫存檔）。
  await page.reload();
  await page.waitForSelector(".cm-editor .cm-content");
  await page.locator("#tab-bar .tab", { hasText: PDF }).click();
  await frame(page).waitFor({ state: "attached" });
  assert.equal(decodeURIComponent(await frame(page).getAttribute("src")), `http://mdimg.localhost/${temp(PDF)}`);
  assert.deepEqual((await of(page, "view_copy")).map((c) => c.args.path), [at(PDF)]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("50 MB 以上：先問；選「用預設的程式開啟」不會讀取，選「在這裡開啟」才開始", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ view_prepare: { size: 92 * MB, local: null, copy: true }, view_copy: temp(PDF) }),
  });
  await row(page, PDF).click();
  const dialog = page.locator("dialog.choice[open]");
  await dialog.waitFor();
  assert.match(await dialog.locator("h2").textContent(), /「規格書\.pdf」/);
  assert.match(await dialog.locator("p").textContent(), /92\.0 MB/);
  assert.deepEqual(await dialog.locator("button").allTextContents(), ["在這裡開啟", "用預設的程式開啟", "取消"]);
  assert.equal((await of(page, "view_copy")).length, 0, "還沒選之前不讀取");
  await dialog.locator("button", { hasText: "用預設的程式開啟" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_with_default"));
  assert.deepEqual((await of(page, "open_with_default")).map((c) => c.args.path), [at(PDF)]);
  assert.equal((await of(page, "view_copy")).length, 0);
  assert.equal(await frame(page).count(), 0);
  assert.ok(!(await tabNames(page)).includes(PDF), "沒有開分頁");

  // 取消：什麼都不做。
  await row(page, PDF).click();
  await dialog.locator("button", { hasText: "取消" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal((await of(page, "view_copy")).length, 0);
  assert.equal((await of(page, "open_with_default")).length, 1);

  // 在這裡開啟：開始讀取，讀完開成分頁。
  await row(page, PDF).click();
  await dialog.locator("button", { hasText: "在這裡開啟" }).click();
  await frame(page).waitFor({ state: "attached" });
  assert.equal(decodeURIComponent(await frame(page).getAttribute("src")), `http://mdimg.localhost/${temp(PDF)}`);
  assert.deepEqual((await of(page, "view_copy")).map((c) => c.args.path), [at(PDF)]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("讀取中按「改用預設的程式開啟」或「取消」：停下原生端的複製，不開分頁", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({ view_prepare: { size: 28 * MB, local: null, copy: true }, view_copy: { $delay: 4000, value: temp(PDF) } }),
  });
  await row(page, PDF).click();
  await progress(page).locator("button", { hasText: "改用預設的程式開啟" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_with_default"));
  const [first] = await of(page, "view_copy");
  assert.deepEqual((await of(page, "view_cancel")).map((c) => c.args.id), [first.args.id], "取消的是這一次複製");
  assert.deepEqual((await of(page, "open_with_default")).map((c) => c.args.path), [at(PDF)]);
  await progress(page).waitFor({ state: "detached" });
  assert.equal(await frame(page).count(), 0);

  // 再開一次，這次按取消。
  await row(page, PDF).click();
  await progress(page).locator("button", { hasText: "取消" }).click();
  await progress(page).waitFor({ state: "detached" });
  const copies = await of(page, "view_copy");
  assert.equal(copies.length, 2);
  assert.notEqual(copies[1].args.id, first.args.id);
  assert.deepEqual((await of(page, "view_cancel")).map((c) => c.args.id), [first.args.id, copies[1].args.id]);
  assert.equal((await of(page, "open_with_default")).length, 1);
  // 等原生端（假的）那兩次複製回來：取消了就不會再開分頁。
  await page.waitForTimeout(4500);
  assert.equal(await frame(page).count(), 0);
  assert.ok(!(await tabNames(page)).includes(PDF));
  assert.deepEqual(errors, []);
  await context.close();
});

test("同一個檔案第二次開：用複製好的那一份，不再複製（Word 檔讀的是暫存檔）", async () => {
  const NAME = "系統設計書.docx";
  const docx = (await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph("很大的設計書")] }] }))).toString("base64");
  const { page, context, errors } = await open({
    desktop: desktop({
      // 第一次：要複製；之後：已經有複製好的。
      view_prepare: [
        { size: 28 * MB, local: null, copy: true },
        { size: 28 * MB, local: temp(NAME), copy: false },
      ],
      view_copy: temp(NAME),
      read_office: { $base64: docx },
    }),
  });
  await row(page, NAME).click();
  const content = page.locator(".office-view .office-view-content");
  await content.locator("p", { hasText: "很大的設計書" }).waitFor();
  assert.deepEqual((await of(page, "read_office")).map((c) => c.args.path), [temp(NAME)], "讀本機的暫存檔");
  assert.deepEqual((await of(page, "view_copy")).map((c) => [c.args.path, c.args.keep]), [[at(NAME), []]]);
  assert.match(await page.locator(".issue-label").textContent(), /產品文件/);

  // 換到別的文件，再從檔案面板開一次：沒有進度提示，也不再複製。
  await row(page, "README.md").click();
  await page.waitForFunction(() => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === "README.md");
  await row(page, NAME).click();
  await page.waitForFunction(() => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === "系統設計書.docx");
  await content.locator("p", { hasText: "很大的設計書" }).waitFor();
  assert.equal((await of(page, "view_copy")).length, 1, "不再複製");
  assert.equal((await of(page, "view_prepare")).length, 2);
  assert.equal(await progress(page).count(), 0);
  assert.ok((await of(page, "read_office")).every((c) => c.args.path === temp(NAME)));
  // 用預設的程式開啟：原本的檔案。
  await page.locator('#issue-external[aria-label="用預設的程式開啟"]').click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_with_default"));
  assert.deepEqual((await of(page, "open_with_default")).map((c) => c.args.path), [at(NAME)]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("讀取失敗：說明原因，可以改用預設的程式開啟，不留下空白的分頁", async () => {
  const { page, context, errors } = await open({
    desktop: desktop({
      view_prepare: { size: 20 * MB, local: null, copy: true },
      view_copy: { $delay: 200, $error: "網路磁碟沒有回應：無法讀取「規格書.pdf」" },
    }),
  });
  await row(page, PDF).click();
  const failed = page.locator(".toast.toast-error");
  await failed.waitFor();
  assert.match(await failed.textContent(), /沒辦法讀取「規格書\.pdf」：網路磁碟沒有回應/);
  await progress(page).waitFor({ state: "detached" });
  assert.equal(await frame(page).count(), 0);
  assert.equal(await page.locator(".pdf-view").count(), 0);
  assert.ok(!(await tabNames(page)).includes(PDF), "沒有開分頁");
  await failed.locator("button", { hasText: "用預設的程式開啟" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "open_with_default"));
  assert.deepEqual((await of(page, "open_with_default")).map((c) => c.args.path), [at(PDF)]);
  assert.deepEqual(errors, []);
  await context.close();
});
