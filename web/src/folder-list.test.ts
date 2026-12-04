import assert from "node:assert/strict";
import { test } from "node:test";
import { type FolderListing, entryOf, escapeName, fileSize, folderName, listingMarkdown, modifiedLabel } from "./folder-list.ts";

const NOW = new Date(2026, 10, 30, 9, 0).getTime();
const at = (m: number, d: number, h = 14, min = 5, y = 2026) => new Date(y, m - 1, d, h, min).getTime();
const LIST: FolderListing = {
  path: "\\\\tfs-nas\\產品文件\\報告\\6、額度調整",
  parent: "\\\\tfs-nas\\產品文件\\報告",
  entries: [
    { name: "截圖", path: "\\\\tfs-nas\\產品文件\\報告\\6、額度調整\\截圖", isDir: true, size: null, modified: at(11, 20) },
    { name: "SIT 報告_v1.2 [定稿].docx", path: "\\\\tfs-nas\\產品文件\\報告\\6、額度調整\\SIT 報告_v1.2 [定稿].docx", isDir: false, size: 1_468_006, modified: at(11, 27) },
    { name: "舊版|備份.xlsx", path: "x", isDir: false, size: 512, modified: at(3, 2, 8, 0, 2025) },
  ],
  more: false,
};

test("大小、修改日期、資料夾名稱", () => {
  assert.equal(fileSize(512), "512 位元組");
  assert.equal(fileSize(1536), "1.5 KB");
  assert.equal(fileSize(1_468_006), "1.4 MB");
  assert.equal(fileSize(300 * 1024 * 1024), "300 MB");
  assert.equal(fileSize(5 * 1024 ** 3), "5.0 GB");
  assert.equal(modifiedLabel(at(11, 27), NOW), "11/27 14:05");
  assert.equal(modifiedLabel(at(3, 2, 8, 0, 2025), NOW), "2025/3/2");
  assert.equal(folderName("\\\\tfs-nas\\產品文件\\報告\\"), "報告");
  assert.equal(folderName("C:/Users/me/報告"), "報告");
});

test("清單排成表格：上一層、資料夾、檔案；檔名裡的符號不會弄壞表格", () => {
  const md = listingMarkdown(LIST, NOW);
  assert.deepEqual(md.split("\n"), [
    "3 個項目",
    "",
    "| 名稱 | 修改日期 | 大小 |",
    "|---|---|---|",
    "| [上一層（報告）](omarker-entry/up) | | |",
    "| [截圖](omarker-entry/0) | 11/20 14:05 | 資料夾 |",
    "| [SIT 報告\\_v1.2 \\[定稿\\].docx](omarker-entry/1) | 11/27 14:05 | 1.4 MB |",
    "| [舊版\\|備份.xlsx](omarker-entry/2) | 2025/3/2 | 512 位元組 |",
  ]);
  assert.equal(escapeName("a*b`c<d>"), "a\\*b\\`c\\<d\\>");
  assert.equal(listingMarkdown({ ...LIST, parent: null, entries: [] }, NOW), "這個資料夾是空的。");
  assert.match(listingMarkdown({ ...LIST, more: true }, NOW), /^只列出前 3 個項目（資料夾裡還有更多）/);
});

test("連結指到哪一項：只認清單自己的連結", () => {
  assert.equal(entryOf("omarker-entry/up", LIST), "up");
  assert.equal(entryOf("omarker-entry/up", { ...LIST, parent: null }), null);
  assert.equal(entryOf("omarker-entry/1", LIST), LIST.entries[1]);
  assert.equal(entryOf("omarker-entry/9", LIST), null);
  assert.equal(entryOf("omarker-entry/-1", LIST), null);
  assert.equal(entryOf("https://ado.test/x", LIST), null);
  assert.equal(entryOf("../omarker-entry/1", LIST), null);
});
