/**
 * 把 Wiki 頁面下載到電腦：Wiki 樹每一列的按鈕與右鍵選單、頁面標頭的「更多」選單、指令面板都能下載；
 * 下載時有進度（可以取消），完成後說存了幾頁、幾個附件、存在哪裡，可以在檔案總管中顯示。
 * 讀取與寫檔在原生端（desktop/src/ado/wiki_download.rs 有自己的測試）；這裡用假的原生端（見 helpers.mjs）。
 * 先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const WIKI = {
  id: "w1",
  name: "Contoso.wiki",
  project: "Contoso",
  projectId: "p1",
  code: false,
  repositoryId: "r1",
  mappedPath: "/",
  version: "wikiMaster",
  webUrl: "https://ado.test/c/Contoso/_wiki/wikis/Contoso.wiki",
};
const PAGES = [
  { path: "/首頁", id: 1, children: [] },
  {
    path: "/產品",
    id: 2,
    children: [
      { path: "/產品/安裝 說明", id: 21, children: [] },
      { path: "/產品/規格", id: 22, children: [] },
    ],
  },
];
const FOLDER = "C:\\Users\\me\\Downloads\\產品";
const saved = (more = {}) => ({ path: FOLDER, pages: 3, attachments: 2, failedPages: 0, failedAttachments: 0, ...more });
const desktop = {
  ado_account: { url: "https://ado.test/c", name: "王小明" },
  ado_wikis: [[WIKI]],
  ado_wiki_pages: [PAGES],
  ado_wiki_page: { content: "# 內容", webUrl: null, etag: '"1"' },
  ado_wiki_download: saved(),
};
const ARGS = { projectId: "p1", wikiId: "w1", repositoryId: "r1", mappedPath: "/", version: "wikiMaster", into: null };

async function wikiPanel(extra = {}) {
  const opened = await open({ desktop: { ...desktop, ...extra } });
  await opened.page.click("#side-tab-wiki");
  await opened.page.locator('#wiki-host .wiki-page[data-path="/首頁"]').waitFor();
  return opened;
}
const row = (p, path) => p.locator(`#wiki-host .wiki-row:has(> .wiki-page[data-path="${path}"])`);
const downloads = async (p) => (await calls(p)).filter((c) => c.cmd === "ado_wiki_download").map((c) => c.args);
const toastText = (p) => p.locator(".toast").last().locator(".toast-message, span").first().textContent();

test("Wiki 樹每一列有「下載到電腦」的按鈕：有子頁面的連同底下的頁面，完成後說存了什麼、存在哪裡", async () => {
  const { page, context, errors } = await wikiPanel();
  const parent = row(page, "/產品");
  const leaf = row(page, "/首頁");
  // 按鈕說清楚會下載什麼。
  assert.equal(await parent.locator(".wiki-download").getAttribute("title"), "把「產品」和底下的頁面下載到電腦…");
  assert.equal(await leaf.locator(".wiki-download").getAttribute("title"), "把「首頁」下載到電腦…");
  // 滑鼠移到列上才出現，不擋住名稱。
  assert.equal(await parent.locator(".wiki-download").evaluate((b) => getComputedStyle(b).opacity), "0");
  await parent.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#wiki-host .wiki-row:has(> .wiki-page[data-path="/產品"]) .wiki-download')).opacity === "1");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-hover.png` });
  await parent.locator(".wiki-download").click();
  const done = page.locator(".toast", { hasText: "已下載" });
  await done.waitFor();
  assert.match(await done.textContent(), /已下載 3 頁、2 個附件到「C:\\Users\\me\\Downloads\\產品」/);
  assert.deepEqual(await downloads(page), [{ ...ARGS, path: "/產品" }]);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-done.png` });
  // 「在檔案總管中顯示」：打開剛下載的位置。
  await done.getByRole("button", { name: "在檔案總管中顯示" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_wiki_download_reveal"));
  assert.deepEqual((await calls(page)).find((c) => c.cmd === "ado_wiki_download_reveal").args, { path: FOLDER });
  assert.deepEqual(errors, []);
  await context.close();
});

test("下載時顯示進度，可以取消；選位置時按了取消就什麼都不說", async () => {
  const { page, context, errors } = await wikiPanel({ ado_wiki_download: [{ $delay: 1500, value: saved({ pages: 12, attachments: 0 }) }, null] });
  await row(page, "/產品").hover();
  await row(page, "/產品").locator(".wiki-download").click();
  // 原生端選好位置、開始下載後才送進度：這時才出現進度條。
  assert.equal(await page.locator(".toast-progress").count(), 0);
  await page.evaluate(() => window.__fake.emit("wiki-download-progress", { done: 3, total: 12 }));
  const progress = page.locator(".toast-progress");
  await progress.waitFor();
  assert.match(await progress.textContent(), /正在下載「產品」…/);
  assert.equal(await progress.locator("progress").evaluate((b) => b.value), 0.25);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-progress.png` });
  // 下載中再按一次：不會同時下載兩份。
  await row(page, "/首頁").hover();
  await row(page, "/首頁").locator(".wiki-download").click();
  await page.locator(".toast", { hasText: "正在下載另一份" }).waitFor();
  assert.equal((await downloads(page)).length, 1);
  await progress.getByRole("button", { name: "取消" }).click();
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_wiki_download_cancel"));
  // 完成：進度收起來，沒有附件時只說幾頁。
  const done = page.locator(".toast", { hasText: "已下載" });
  await done.waitFor();
  assert.match(await done.textContent(), /已下載 12 頁到「/);
  assert.equal(await page.locator(".toast-progress:not(.leaving)").count(), 0);
  // 第二次：選位置時按取消（原生端回傳 null），沒有通知、可以再下載。
  await row(page, "/首頁").hover();
  await row(page, "/首頁").locator(".wiki-download").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_wiki_download").length === 2);
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".toast", { hasText: "已下載" }).count(), 1);
  assert.deepEqual((await downloads(page))[1], { ...ARGS, path: "/首頁" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("只有一頁時說存成哪個檔案；有讀不到的照實說；失敗時顯示原因", async () => {
  const FILE = "C:\\Users\\me\\Downloads\\首頁.md";
  const { page, context, errors } = await wikiPanel({
    ado_wiki_download: [
      saved({ path: FILE, pages: 1, attachments: 0 }),
      saved({ failedPages: 1, failedAttachments: 2 }),
      saved({ attachments: 0, failedPages: 2 }),
      { $error: "讀取 Wiki 頁面的內容失敗：沒有權限" },
    ],
  });
  const click = async (path) => {
    await row(page, path).hover();
    await row(page, path).locator(".wiki-download").click();
  };
  await click("/首頁");
  const one = page.locator(".toast", { hasText: "首頁.md" });
  await one.waitFor();
  assert.match(await one.textContent(), /^已下載到「C:\\Users\\me\\Downloads\\首頁\.md」/);
  await click("/產品");
  await page.locator(".toast", { hasText: "已下載 3 頁、2 個附件到「C:\\Users\\me\\Downloads\\產品」；有 1 頁、2 個附件讀不到，沒有下載" }).waitFor();
  await click("/產品");
  await page.locator(".toast", { hasText: "已下載 3 頁到「C:\\Users\\me\\Downloads\\產品」；有 2 頁讀不到，沒有下載" }).waitFor();
  await click("/產品");
  await page.locator(".toast", { hasText: "沒有權限" }).waitFor();
  assert.deepEqual(errors, ["讀取 Wiki 頁面的內容失敗：沒有權限"]);
  await context.close();
});

test("右鍵選單、頁面的「更多」選單、指令面板也能下載（同一個動作）", async () => {
  const { page, context, errors } = await wikiPanel();
  // 右鍵選單。
  await page.locator('#wiki-host .wiki-page[data-path="/產品"]').click({ button: "right" });
  const menu = page.locator('[id^="wiki-menu-"][id$="-popover"]');
  await menu.waitFor();
  await menu.getByRole("menuitem", { name: "下載到電腦…" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_wiki_download").length === 1);
  // 開著的頁面：標頭的「更多」選單。
  await page.locator('#wiki-host .wiki-page[data-path="/首頁"]').click();
  await page.locator("#issue-more").click();
  await page.getByRole("menuitem", { name: "下載到電腦…" }).click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_wiki_download").length === 2);
  // 指令面板：說清楚是對 Wiki 頁面做的。
  await page.keyboard.press("Control+Shift+P");
  await page.locator("dialog.palette[open] input").fill("下載到電腦");
  const option = page.locator("dialog.palette[open] [role=option]", { hasText: "Wiki：下載到電腦…" });
  await option.waitFor();
  await option.click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_wiki_download").length === 3);
  assert.deepEqual(await downloads(page), [
    { ...ARGS, path: "/產品" },
    { ...ARGS, path: "/首頁" },
    { ...ARGS, path: "/首頁" },
  ]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("把 Wiki 頁面拖進檔案樹：下載進那個資料夾（不問位置），檔案樹跟著更新；放在空白處是最上層", async () => {
  const ROOT = { kind: "folder", path: "/notes", name: "notes" };
  const before = [
    { name: "旅行", path: "/notes/旅行", isDir: true },
    { name: "筆記.md", path: "/notes/筆記.md", isDir: false },
  ];
  const { page, context, errors } = await open({
    desktop: {
      ...desktop,
      startup_target: ROOT,
      list_dir: { $by: "path", values: { "/notes": before, "/notes/旅行": [] } },
      list_files: [[]],
      scan_docs: [[]],
      ado_wiki_download: saved({ path: "/notes/旅行/產品" }),
    },
  });
  const tree = (path) => `#file-tree .tree-row[data-path="${path}"]`;
  await page.locator(tree("/notes/旅行")).waitFor();
  // 從 Wiki 面板拖出來。
  await page.click("#side-tab-wiki");
  await page.locator('#wiki-host .wiki-page[data-path="/產品"]').waitFor();
  const data = await page.evaluateHandle(() => new DataTransfer());
  await page.dispatchEvent('#wiki-host .wiki-page[data-path="/產品"]', "dragstart", { dataTransfer: data });
  assert.ok(await data.evaluate((dt) => dt.types.includes("application/x-omarker-wiki-page")), "拖曳資料裡有 Wiki 頁面");
  // 放到檔案樹的資料夾上。
  await page.click("#side-tab-files");
  await page.dispatchEvent(tree("/notes/旅行"), "dragover", { dataTransfer: data });
  assert.equal(await page.locator(tree("/notes/旅行")).evaluate((el) => el.classList.contains("tree-drop")), true, "標出要放進哪個資料夾");
  await page.evaluate(() => window.__fake.respond("list_dir", { $by: "path", values: { "/notes": [{ name: "旅行", path: "/notes/旅行", isDir: true }], "/notes/旅行": [{ name: "產品", path: "/notes/旅行/產品", isDir: true }] } }));
  await page.dispatchEvent(tree("/notes/旅行"), "drop", { dataTransfer: data });
  await page.waitForFunction(() => window.__fake.calls.some((c) => c.cmd === "ado_wiki_download"));
  assert.deepEqual(await downloads(page), [{ ...ARGS, path: "/產品", into: "/notes/旅行" }]);
  await page.locator(".toast", { hasText: "已下載 3 頁、2 個附件到「/notes/旅行/產品」" }).waitFor();
  assert.equal(await page.locator(tree("/notes/旅行")).evaluate((el) => el.classList.contains("tree-drop")), false);

  // 放在檔案上：它所在的資料夾；放在空白處：最上層。
  await page.dispatchEvent(tree("/notes/旅行"), "dragover", { dataTransfer: data });
  await page.dispatchEvent("#file-tree", "drop", { dataTransfer: data });
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_wiki_download").length === 2);
  assert.equal((await downloads(page))[1].into, "/notes");
  // 原本的下載（按鈕）照舊問位置：不帶資料夾。
  await page.click("#side-tab-wiki");
  await row(page, "/首頁").hover();
  await row(page, "/首頁").locator(".wiki-download").click();
  await page.waitForFunction(() => window.__fake.calls.filter((c) => c.cmd === "ado_wiki_download").length === 3);
  assert.equal((await downloads(page))[2].into, null);
  assert.deepEqual(errors, []);
  await context.close();
});
