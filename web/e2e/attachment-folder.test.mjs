/**
 * 工作項目附件裡寫的資料夾路徑：附件的分頁直接列出那個資料夾的檔案，點資料夾往裡面走、點檔案就開啟。
 * 路徑由原生端自己從附件讀出來（前端只給附件的網址）。用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const URL = "https://ado.test/c/0a1b2c3d/_apis/wit/attachments/9f8e7d6c?fileName=測試報告路徑.txt";
const ROOT = "\\\\tfs-nas\\產品文件\\41.測試報告\\6、額度調整";
const NOW = Date.now();
const entry = (name, isDir = false, size = 2048) => ({ name, path: `${ROOT}\\${name}`, isDir, size: isDir ? null : size, modified: NOW - 86_400_000 });
const LISTING = { path: ROOT, parent: null, entries: [entry("截圖", true), entry("SIT 報告_v1.2.docx", false, 1_468_006), entry("說明.md", false, 300)], more: false };
const SUB = {
  path: `${ROOT}\\截圖`,
  parent: ROOT,
  entries: [{ name: "登入畫面.png", path: `${ROOT}\\截圖\\登入畫面.png`, isDir: false, size: 40_960, modified: NOW }],
  more: false,
};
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
  attachments: [],
  comments: [{ id: 9, author: "李大同", created: "2026-11-17T01:00:00Z", text: `<div>測試報告的位置：${URL}</div>` }],
};
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_work_item: DETAIL,
  ado_attachment_text: ROOT,
  ado_attachment_folder: ROOT,
  ado_browse_folder: { $by: "path", values: { [ROOT]: LISTING, [`${ROOT}\\截圖`]: SUB } },
  reopen_file: { path: `${ROOT}\\說明.md`, name: "說明.md", text: "# 說明\n\n測試環境的帳號請洽王小明。\n", encoding: "utf-8" },
};

async function openAttachment(page) {
  await page.keyboard.press("Control+P");
  await page.locator("dialog[open] input").first().fill("#42");
  await page.locator("dialog[open] [role=option]").first().waitFor();
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ado-comment[data-index]");
  await page.locator(".ado-comment a", { hasText: "attachments" }).click();
}
const rows = (page) => page.locator(".issue-body table.folder-list tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())));

test("附件的內容是資料夾路徑：分頁直接列出檔案；點資料夾往裡面走、可以回上一層；點檔案就開啟", async () => {
  const { page, context, errors } = await open({ desktop });
  await openAttachment(page);
  const table = page.locator(".issue-body table.folder-list");
  await table.waitFor();
  // 路徑照樣顯示，下面是那個資料夾的內容；原生端只收到附件的網址。
  assert.match(await page.locator(".issue-body pre").first().textContent(), /tfs-nas/);
  assert.match(await page.locator(".issue-body").textContent(), /資料夾的內容 · 3 個項目/);
  const list = await rows(page);
  assert.deepEqual(list.map((r) => [r[0], r[2]]), [["截圖", "資料夾"], ["SIT 報告_v1.2.docx", "1.4 MB"], ["說明.md", "300 位元組"]]);
  // 昨天改的：今年的顯示「月/日 時:分」，跨年（1 月 1 日執行）時顯示「年/月/日」。
  assert.match(list[1][1], /^(\d+\/\d+ \d\d:\d\d|\d{4}\/\d+\/\d+)$/);
  assert.equal(decodeURI((await calls(page)).find((c) => c.cmd === "ado_attachment_folder").args.url), URL);
  assert.equal(await table.locator("a.folder-entry .icon").count(), 3, "每一項前面有圖示");

  // 點資料夾：開成「資料夾」分頁，第一列是上一層。
  await table.getByRole("link", { name: "截圖" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_browse_folder").length === 2);
  assert.deepEqual((await calls(page)).filter((c) => c.cmd === "ado_browse_folder").map((c) => c.args.path), [ROOT, `${ROOT}\\截圖`]);
  await page.locator(".issue-body table.folder-list a", { hasText: "登入畫面.png" }).waitFor();
  assert.deepEqual((await rows(page)).map((r) => r[0]), ["上一層（6、額度調整）", "登入畫面.png"]);
  assert.equal(await page.locator("#tab-bar .tab[aria-selected=true] .tab-name").textContent(), "截圖");
  assert.deepEqual(errors, []);
  await context.close();
});

test("點清單裡的文字檔：先告訴原生端這是開過的檔案，再照一般的文件開啟", async () => {
  const { page, context, errors } = await open({ desktop });
  await openAttachment(page);
  await page.locator(".issue-body table.folder-list").getByRole("link", { name: "說明.md" }).click();
  await page.waitForFunction(() => document.querySelector("#tab-bar .tab[aria-selected=true] .tab-name")?.textContent === "說明.md");
  const order = (await calls(page)).filter((c) => c.cmd === "ado_browse_opened" || c.cmd === "reopen_file").map((c) => [c.cmd, c.args.path]);
  assert.deepEqual(order, [["ado_browse_opened", `${ROOT}\\說明.md`], ["reopen_file", `${ROOT}\\說明.md`]]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("附件裡沒有路徑：照原樣顯示，不多出清單；讀不到資料夾時說明原因、附件內容還是看得到", async () => {
  const plain = await open({ desktop: { ...desktop, ado_attachment_text: "一般的文字內容", ado_attachment_folder: null } });
  await openAttachment(plain.page);
  await plain.page.locator(".issue-body pre", { hasText: "一般的文字內容" }).waitFor();
  assert.equal(await plain.page.locator(".issue-body table.folder-list").count(), 0);
  assert.doesNotMatch(await plain.page.locator(".issue-body").textContent(), /資料夾/);
  assert.deepEqual(plain.errors, []);
  await plain.context.close();

  // 資料夾讀不到（網路磁碟連不上）：附件的內容馬上顯示，下面說明原因，可以重試或直接在檔案總管開啟。
  const failed = await open({ desktop: { ...desktop, ado_browse_folder: { $error: "網路磁碟無法連線：等了 20 秒沒有回應" } } });
  await openAttachment(failed.page);
  await failed.page.locator(".issue-body", { hasText: "讀不到這個資料夾" }).waitFor();
  assert.match(await failed.page.locator(".issue-body pre").first().textContent(), /tfs-nas/);
  assert.match(await failed.page.locator(".issue-body").textContent(), /等了 20 秒沒有回應/);
  await failed.page.locator(".issue-body a.folder-action", { hasText: "在檔案總管開啟" }).click();
  await failed.page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_browse_reveal"));
  assert.deepEqual((await calls(failed.page)).find((c) => c.cmd === "ado_browse_reveal").args, { path: ROOT });
  const before = (await calls(failed.page)).filter((c) => c.cmd === "ado_browse_folder").length;
  await failed.page.locator(".issue-body a.folder-action", { hasText: "重試" }).click();
  await failed.page.waitForFunction((n) => window.__fake.calls.filter((c) => c.cmd === "ado_browse_folder").length > n, before);
  assert.deepEqual(failed.errors, []);
  await failed.context.close();
});

test("資料夾很慢：附件的內容先顯示、下面寫「讀取中…」，讀到之後自己換成清單", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_browse_folder: { $delay: 1500, value: LISTING } } });
  await openAttachment(page);
  await page.locator(".issue-body", { hasText: "讀取中…" }).waitFor();
  assert.match(await page.locator(".issue-body pre").first().textContent(), /tfs-nas/, "不用等資料夾，路徑先看得到");
  assert.equal(await page.locator(".issue-body table.folder-list").count(), 0);
  assert.equal(await page.locator(".issue-body a.folder-action", { hasText: "在檔案總管開啟" }).count(), 1, "等的時候也可以直接開檔案總管");
  await page.locator(".issue-body table.folder-list").waitFor();
  assert.deepEqual((await rows(page)).map((r) => r[0]), ["截圖", "SIT 報告_v1.2.docx", "說明.md"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("伺服器不在公司的網路裡：不列清單、說明原因，沒有「重試」，可以自己在檔案總管開啟", async () => {
  const far = "\\\\files.example.com\\share\\報告";
  const outside = { path: far, parent: null, entries: [], more: false, outside: true };
  const { page, context, errors } = await open({ desktop: { ...desktop, ado_attachment_text: far, ado_attachment_folder: far, ado_browse_folder: outside } });
  await openAttachment(page);
  await page.locator(".issue-body", { hasText: "不在公司的網路裡" }).waitFor();
  assert.match(await page.locator(".issue-body pre").first().textContent(), /files\.example\.com/, "路徑照樣看得到");
  assert.equal(await page.locator(".issue-body table.folder-list").count(), 0);
  assert.doesNotMatch(await page.locator(".issue-body").textContent(), /這個資料夾是空的|個項目/);
  assert.equal(await page.locator(".issue-body a.folder-action", { hasText: "重試" }).count(), 0);
  await page.locator(".issue-body a.folder-action", { hasText: "在檔案總管開啟" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_browse_reveal"));
  assert.deepEqual(errors, []);
  await context.close();
});
