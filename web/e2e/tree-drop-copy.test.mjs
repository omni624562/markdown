/**
 * 從電腦把檔案拖進專案的檔案樹（app/tree-drop.ts）：複製到放下的那個資料夾（放在空白處是專案的最上層），
 * 不是開成分頁；樹上框出目標，整個視窗的「放開以開啟檔案」不會蓋上來。
 * 用假的原生端（見 helpers.mjs）。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, open } from "./helpers.mjs";

const ROOT = { kind: "folder", path: "/notes", name: "notes" };
const entry = (path, isDir = false) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, isDir });
const desktop = {
  startup_target: ROOT,
  list_dir: {
    $by: "path",
    values: {
      "/notes": [entry("/notes/旅行", true), entry("/notes/筆記.md")],
      "/notes/旅行": [entry("/notes/旅行/日本.md")],
    },
  },
  list_files: [[{ path: "/notes/筆記.md", rel: "筆記.md" }]],
  scan_docs: [[]],
};

/** WebView2 才有的管道：記下前端交給原生端的訊息與檔案。 */
async function fakeWebView(page) {
  await page.evaluate(() => {
    window.__posted = [];
    window.chrome = { ...(window.chrome ?? {}), webview: { postMessageWithAdditionalObjects: (msg, files) => window.__posted.push({ msg, names: [...files].map((f) => f.name) }) } };
  });
}

async function dragData(page, names) {
  return page.evaluateHandle((names) => {
    const dt = new DataTransfer();
    for (const name of names) dt.items.add(new File(["x"], name));
    return dt;
  }, names);
}

const copies = async (page) => (await calls(page)).filter((c) => c.cmd === "dropped_copy").map((c) => c.args);
const row = (path) => `#file-tree .tree-row[data-path="${path}"]`;

test("把檔案拖到資料夾上：複製進那個資料夾，不開成分頁", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, dropped_copy: "/notes/旅行/行程 2.pdf" } });
  await page.locator(row("/notes/旅行")).waitFor();
  await fakeWebView(page);
  const data = await dragData(page, ["行程.pdf"]);
  await page.dispatchEvent(row("/notes/旅行"), "dragenter", { dataTransfer: data });
  await page.dispatchEvent(row("/notes/旅行"), "dragover", { dataTransfer: data });
  // 框出目標資料夾；整個視窗的覆蓋層不蓋上來。
  assert.ok(await page.locator(row("/notes/旅行")).evaluate((el) => el.classList.contains("tree-drop")));
  assert.equal(await page.locator(".drop-overlay").isHidden(), true);
  await page.dispatchEvent(row("/notes/旅行"), "drop", { dataTransfer: data });
  // 同名時原生端加了編號：訊息用實際的名稱。
  await page.locator(".toast", { hasText: "已把「行程 2.pdf」複製到「旅行」" }).waitFor();
  const posted = await page.evaluate(() => window.__posted);
  assert.deepEqual(posted[0].names, ["行程.pdf"]);
  assert.deepEqual(await copies(page), [{ id: posted[0].msg.slice("omarkerDrop:".length), index: 0, dir: "/notes/旅行" }]);
  const all = await calls(page);
  assert.equal(all.filter((c) => c.cmd === "dropped_file" || c.cmd === "dropped_view_path").length, 0);
  assert.equal(await page.locator("#tab-bar .tab", { hasText: "行程" }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("放在檔案上是它所在的資料夾，放在空白處是最上層；有的沒複製成功會說原因", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, dropped_copy: ["/notes/旅行/a.png", "/notes/b.png", { $error: "「c.png」沒有權限" }] } });
  await page.locator(row("/notes/旅行")).click();
  await page.locator(row("/notes/旅行/日本.md")).waitFor();
  await fakeWebView(page);
  const one = await dragData(page, ["a.png"]);
  await page.dispatchEvent(row("/notes/旅行/日本.md"), "dragover", { dataTransfer: one });
  await page.dispatchEvent(row("/notes/旅行/日本.md"), "drop", { dataTransfer: one });
  await page.locator(".toast", { hasText: "已把「a.png」複製到「旅行」" }).waitFor();

  // 樹佔滿面板剩下的高度：下面的空白也放得下去。
  const tree = await page.locator("#file-tree").boundingBox();
  const lastRow = await page.locator("#file-tree .tree-row").last().boundingBox();
  assert.ok(tree.y + tree.height > lastRow.y + lastRow.height + 100, `樹下面要有可以放的空白：${JSON.stringify({ tree, lastRow })}`);
  const two = await dragData(page, ["b.png", "c.png"]);
  await page.dispatchEvent("#file-tree", "dragover", { dataTransfer: two });
  assert.ok(await page.locator("#file-tree").evaluate((el) => el.classList.contains("tree-drop")));
  await page.dispatchEvent("#file-tree", "drop", { dataTransfer: two });
  await page.locator(".toast", { hasText: "已把「b.png」複製到「notes」" }).waitFor();
  await page.locator(".toast", { hasText: "沒有複製：「c.png」沒有權限" }).waitFor();
  assert.deepEqual((await copies(page)).map((c) => [c.index, c.dir]), [[0, "/notes/旅行"], [0, "/notes"], [1, "/notes"]]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("拖到編輯區還是開啟檔案", async () => {
  const { page, context, errors } = await open({ desktop: { ...desktop, dropped_file: null } });
  await page.locator(row("/notes/筆記.md")).waitFor();
  const data = await dragData(page, ["清單.md"]);
  await page.dispatchEvent(".editor-pane", "dragenter", { dataTransfer: data });
  assert.equal(await page.locator(".drop-overlay").isHidden(), false);
  await page.dispatchEvent(".editor-pane", "drop", { dataTransfer: data });
  await page.locator(".toast", { hasText: "已開啟「清單.md」" }).waitFor();
  assert.equal((await copies(page)).length, 0);
  assert.deepEqual(errors, []);
  await context.close();
});
