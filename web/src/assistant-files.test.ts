import assert from "node:assert/strict";
import { test } from "node:test";
import { dirListing, estimateTokens, fitToTokens, mentionedPaths, searchTerms } from "./assistant-files.ts";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const file = (rel: string) => ({ rel, path: `${ROOT}\\${rel.replace(/\//g, "\\")}` });
const FILES = [
  "README.md",
  "src/main/java/app/OrderService.java",
  "src/main/java/app/OrderController.java",
  "src/main/java/app/util/Dates.java",
  "src/test/java/app/OrderServiceTest.java",
  "docs/規格.md",
].map(file);
const rels = (question: string) => {
  const m = mentionedPaths(question, FILES, ROOT);
  return { files: m.files.map((f) => f.rel), dirs: m.dirs, outside: m.outside };
};

test("問題裡的絕對路徑：專案裡的資料夾列清單、檔案附內容；專案以外的不讀", () => {
  assert.deepEqual(rels(`請看 ${ROOT}\\src`), { files: [], dirs: ["src"], outside: 0 });
  assert.deepEqual(rels(`${ROOT}\\src\\main\\java\\app\\OrderService.java 有什麼問題？`), {
    files: ["src/main/java/app/OrderService.java"],
    dirs: [],
    outside: 0,
  });
  // 專案本身。
  assert.deepEqual(rels(ROOT), { files: [], dirs: [""], outside: 0 });
  // 大小寫、斜線方向不同也認得。
  assert.deepEqual(rels("c:/users/me/documents/產品/SRC/MAIN").dirs, ["src/main"]);
  assert.deepEqual(rels("C:\\Users\\me\\Desktop\\密碼.txt 和 /etc/passwd"), { files: [], dirs: [], outside: 2 });
});

test("相對路徑、檔名與類別名稱", () => {
  assert.deepEqual(rels("src/main/java/app/util/Dates.java").files, ["src/main/java/app/util/Dates.java"]);
  // 只寫後半段。
  assert.deepEqual(rels("看一下 util/Dates.java").files, ["src/main/java/app/util/Dates.java"]);
  assert.deepEqual(rels("java/app/util 裡有什麼").dirs, ["src/main/java/app/util"]);
  // 檔名：句子結尾的標點不算在內。
  assert.deepEqual(rels("OrderController.java。").files, ["src/main/java/app/OrderController.java"]);
  assert.deepEqual(rels("請改「規格.md」").files, ["docs/規格.md"]);
  // 類別名稱（沒有副檔名）。
  assert.deepEqual(rels("OrderService 的 save 為什麼會慢").files, ["src/main/java/app/OrderService.java"]);
  // 一般的字不會被當成檔名；`..` 不處理。
  assert.deepEqual(rels("幫我整理 readme 的重點，order 的部分"), { files: [], dirs: [], outside: 0 });
  assert.deepEqual(rels("../README.md src/../README.md").files, []);
});

test("同一個檔案只附一次；同名的檔案太多時不猜", () => {
  assert.deepEqual(rels("README.md README.md ./README.md").files, ["README.md"]);
  const many = Array.from({ length: 8 }, (_, i) => file(`m${i}/pom.xml`));
  assert.deepEqual(mentionedPaths("pom.xml", many, ROOT).files, []);
});

test("資料夾清單：含子資料夾，太多時說還有幾個", () => {
  assert.equal(
    dirListing("src/main", FILES).text,
    ["src/main/java/app/OrderController.java", "src/main/java/app/OrderService.java", "src/main/java/app/util/Dates.java"].join("\n"),
  );
  const cut = dirListing("", FILES, 2);
  assert.equal(cut.total, 6);
  assert.match(cut.text, /還有 4 個檔案沒有列出/);
});

test("裁到模型讀得下：放不下的只留前面，後面的不附", () => {
  assert.equal(estimateTokens("abcdefgh"), 2);
  assert.equal(estimateTokens("中文字"), 3);
  const notes = [
    { name: "a.java", text: "x".repeat(4000) },
    { name: "b.java", text: "y".repeat(8000) },
    { name: "c.java", text: "z".repeat(400) },
  ];
  const all = fitToTokens(notes, 10_000);
  assert.equal(all.cut, false);
  assert.equal(all.notes.length, 3);
  const some = fitToTokens(notes, 2000);
  assert.equal(some.cut, true);
  assert.deepEqual(some.notes.map((n) => n.name), ["a.java", "b.java"]);
  assert.match(some.notes[1].text, /後面沒有附上/);
  const used = some.notes.reduce((n, x) => n + estimateTokens(x.text) + estimateTokens(x.name) + 12, 0);
  assert.ok(used <= 2000, String(used));
  // 連一小段都放不下：不附。
  assert.deepEqual(fitToTokens(notes, 100), { notes: [], cut: true });
});

test("搜尋用的詞：長的優先，太短的不用", () => {
  assert.deepEqual(searchTerms(["id", "save", "orderservice", "訂單", "單"], 2), ["orderservice", "save"]);
  assert.deepEqual(searchTerms(["id", "訂單", "單"]), ["訂單"]);
});
