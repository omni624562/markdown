import assert from "node:assert/strict";
import { test } from "node:test";
import { entryOf } from "./folder-list.ts";
import { type ZipEntry, type ZipListing, asFolderListing, extractedMessage, isZipName, zipCrumbs, zipEntryKind, zipEntryOf, zipErrorMarkdown, zipListingMarkdown } from "./zip-list.ts";

const NOW = new Date(2026, 10, 20, 12, 0).getTime();
const file = (name: string, index: number, size = 2048, dir = ""): ZipEntry => ({ name, path: dir ? `${dir}/${name}` : name, isDir: false, size, modified: new Date(2026, 10, 19, 9, 5).getTime(), index });
const folder = (name: string): ZipEntry => ({ name, path: name, isDir: true, size: null, modified: null, index: null });
const listing = (over: Partial<ZipListing> = {}): ZipListing => ({ name: "測試報告.zip", path: "", parent: null, entries: [], more: false, files: 0, skipped: 0, depth: 1, ...over });

test("只做 .zip；每一項依類型決定怎麼開", () => {
  assert.ok(isZipName("測試報告.zip") && isZipName("壓測報告.ZIP"));
  assert.ok(!isZipName("封存.7z") && !isZipName("封存.rar") && !isZipName("報告.zip.exe"));
  const kind = (name: string) => zipEntryKind({ name, isDir: false });
  assert.equal(zipEntryKind({ name: "截圖.png", isDir: true }), "folder");
  assert.deepEqual(["登入畫面.png", "圖.JPG", "動畫.gif"].map(kind), ["image", "image", "image"]);
  assert.deepEqual(["規格書.pdf", "報告.docx", "預算.xlsx", "簡報.pptx", "通知.msg"].map(kind), ["doc", "doc", "doc", "doc", "doc"]);
  assert.deepEqual(["說明.txt", "README.md", "系統.log", "設定.json", "資料.xml", "清單.csv", "首頁.html", "main.py", "部署.ps1"].map(kind), Array(9).fill("text"));
  assert.equal(kind("內層.zip"), "zip");
  // 執行檔、看不懂的格式、舊版 Office、可能帶指令碼的 SVG、沒有副檔名的：不能直接看。
  assert.deepEqual(["安裝程式.exe", "元件.dll", "封存.7z", "舊版.doc", "圖.svg", "捷徑.lnk", "資料", "報告.pdf.exe"].map(kind), Array(8).fill("other"));
});

test("清單排成和附件資料夾同一種表格：上一層寫名稱、空的壓縮檔與沒列出的項目各有一句話", () => {
  const top = listing({ entries: [folder("截圖"), file("SIT 報告_v1.2.docx", 3, 1_468_006), file("說明.txt", 0, 300)], files: 5 });
  const md = zipListingMarkdown(top, NOW).split("\n");
  assert.equal(md[0], "3 個項目");
  assert.equal(md[2], "| 名稱 | 修改日期 | 大小 |");
  assert.deepEqual(md.slice(4), [
    "| [截圖](omarker-entry/0) |  | 資料夾 |",
    "| [SIT 報告\\_v1.2.docx](omarker-entry/1) | 11/19 09:05 | 1.4 MB |",
    "| [說明.txt](omarker-entry/2) | 11/19 09:05 | 300 位元組 |",
  ]);
  assert.equal(entryOf("omarker-entry/1", top), top.entries[1]);
  assert.equal(entryOf("omarker-entry/up", top), null, "最上層沒有上一層");
  // 第一層的資料夾：上一層是壓縮檔本身；更裡面的寫上一層資料夾的名稱。
  const sub = listing({ path: "截圖", parent: "", entries: [file("登入畫面.png", 1, 40_960, "截圖")] });
  assert.match(zipListingMarkdown(sub, NOW), /\| \[上一層（測試報告\.zip）\]\(omarker-entry\/up\) \| \| \|/);
  // 上一層是最上層（空字串）時也認得出「上一層」那一列（點了回到最上層）。
  assert.equal(zipEntryOf("omarker-entry/up", sub), "up");
  assert.equal(zipEntryOf("omarker-entry/0", sub), sub.entries[0]);
  assert.equal(zipEntryOf("omarker-entry/9", sub), null);
  assert.equal(zipEntryOf("omarker-entry/up", top), null);
  assert.equal(zipEntryOf("https://example.com/", sub), null);
  assert.equal(entryOf("omarker-entry/up", asFolderListing(sub)), "up");
  assert.equal(asFolderListing(sub).parent, "測試報告.zip");
  const deep = listing({ path: "截圖/原圖", parent: "截圖", entries: [] });
  assert.match(zipListingMarkdown(deep, NOW), /上一層（截圖）/);
  // 空的壓縮檔；有沒列出的項目；項目太多。
  assert.equal(zipListingMarkdown(listing(), NOW), "這個壓縮檔是空的。");
  assert.match(zipListingMarkdown(listing({ entries: [file("a.txt", 0)], skipped: 2 }), NOW), /另外有 2 個項目沒有列出（路徑不安全，或是符號連結）。$/);
  assert.match(zipListingMarkdown(listing({ entries: [file("a.txt", 0)], more: true }), NOW), /^只列出前 1 個項目/);
  // 檔名裡的符號不會變成 Markdown 語法（表格不會被 | 拆開）。
  assert.match(zipListingMarkdown(listing({ entries: [file("a|b_[1]*.txt", 0)] }), NOW), /\[a\\\|b\\_\\\[1\\\]\\\*\.txt\]/);
});

test("路徑的每一層可以往回走", () => {
  assert.deepEqual(zipCrumbs(""), []);
  assert.deepEqual(zipCrumbs("截圖/原圖"), [{ name: "截圖", path: "截圖" }, { name: "原圖", path: "截圖/原圖" }]);
});

test("全部解壓縮的說明：解到哪裡，以及哪些沒解", () => {
  const done = { folder: "C:\\Users\\me\\Downloads\\測試報告", files: 12, failed: [], failedCount: 0, skipped: 0, stopped: null };
  assert.equal(extractedMessage(done), "已解壓縮 12 個檔案到 C:\\Users\\me\\Downloads\\測試報告");
  const partial = { ...done, files: 3, failed: [{ path: "大檔.bin", reason: "解開後超過 200 MB，oMarker 不直接解開" }], failedCount: 2, skipped: 1, stopped: "解開後總共超過 1024 MB，已經停下來" };
  const text = extractedMessage(partial);
  assert.match(text, /^已解壓縮 3 個檔案到 /);
  assert.match(text, /中途停下來了：解開後總共超過 1024 MB/);
  assert.match(text, /有 2 個檔案沒有解出來（例如「大檔\.bin」：解開後超過 200 MB/);
  assert.match(text, /1 個項目的路徑不安全或是符號連結，沒有解$/);
  assert.equal(zipErrorMarkdown("「a_b.zip」有密碼"), "**沒辦法顯示這個壓縮檔的內容**\n\n「a\\_b.zip」有密碼");
});
