import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DRAFT_LIMITS,
  type DraftFile,
  type DraftTexts,
  cleanMessage,
  draftContent,
  draftDiff,
  draftSystem,
  filesToRead,
  isAdoOrigin,
  mergeMessage,
  relativePaths,
  skipReason,
  unifiedDiff,
} from "./commit-draft.ts";

const file = (path: string, extra: Partial<DraftFile> = {}): DraftFile => ({ path, oldPath: null, status: "modified", additions: 1, deletions: 1, binary: false, ...extra });

test("Azure DevOps 的儲存庫（含自己架的伺服器）認得出來，GitHub 與沒有遠端的不算", () => {
  for (const origin of [
    "https://dev.azure.com/contoso/產品/_git/notes",
    "https://contoso.visualstudio.com/產品/_git/notes",
    "https://ado.test/tfs/DefaultCollection/產品/_git/notes",
    "git@ssh.dev.azure.com:v3/contoso/產品/notes",
    "HTTPS://DEV.AZURE.COM/contoso/_git/notes",
  ]) {
    assert.equal(isAdoOrigin(origin), true, origin);
  }
  for (const origin of ["https://github.com/me/notes.git", "git@github.com:me/notes.git", "", null, undefined]) assert.equal(isAdoOrigin(origin), false, String(origin));
});

test("lock 檔與產生的檔案不送內容", () => {
  assert.equal(skipReason("web/package-lock.json"), "lock");
  assert.equal(skipReason("Cargo.lock"), "lock");
  assert.equal(skipReason("ios/Podfile.lock"), "lock");
  assert.equal(skipReason("web/dist/assets/index.js"), "generated");
  assert.equal(skipReason("node_modules/a/index.js"), "generated");
  assert.equal(skipReason("site/app.min.js"), "generated");
  assert.equal(skipReason("src/app.js.map"), "generated");
  assert.equal(skipReason("docs/build.md"), null);
  assert.equal(skipReason("src/distance.ts"), null);
  assert.equal(skipReason("筆記/會議.md"), null);
});

test("只讀文字檔的內容：二進位、lock、產生的、刪掉的不讀，數量有上限", () => {
  const files = [file("a.md"), file("圖.png", { binary: true }), file("yarn.lock"), file("dist/a.js"), file("old.md", { status: "deleted" }), file("b.md")];
  assert.deepEqual(filesToRead(files).map((f) => f.path), ["a.md", "b.md"]);
  const many = Array.from({ length: 50 }, (_, i) => file(`n${i}.md`));
  assert.equal(filesToRead(many).length, DRAFT_LIMITS.files);
  assert.equal(filesToRead(many, { ...DRAFT_LIMITS, files: 3 }).length, 3);
});

test("勾選的絕對路徑換成儲存庫裡的相對路徑", () => {
  assert.deepEqual(relativePaths(["/notes/a.md", "/notes/sub/b.md", "/other/c.md"], "/notes/sub/b.md", "sub/b.md"), ["a.md", "sub/b.md"]);
  // Windows：反斜線、大小寫不同的磁碟機代號；開啟的是儲存庫裡的子資料夾時也對得上。
  assert.deepEqual(relativePaths(["C:\\Users\\me\\notes\\docs\\a.md"], "c:\\Users\\me\\notes\\docs\\b.md", "docs/b.md"), ["docs/a.md"]);
  assert.deepEqual(relativePaths(["/notes/a.md"], "/elsewhere/x.md", "b.md"), []);
});

test("差異：只列改到的地方和前後幾行，行號正確", () => {
  const before = Array.from({ length: 20 }, (_, i) => `第 ${i + 1} 行`).join("\n") + "\n";
  const after = before.replace("第 10 行", "第十行").replace("第 20 行\n", "第 20 行\n新的一行\n");
  assert.equal(
    unifiedDiff(before, after),
    ["@@ -7,7 +7,7 @@", " 第 7 行", " 第 8 行", " 第 9 行", "-第 10 行", "+第十行", " 第 11 行", " 第 12 行", " 第 13 行", "@@ -18,3 +18,4 @@", " 第 18 行", " 第 19 行", " 第 20 行", "+新的一行"].join("\n"),
  );
  assert.equal(unifiedDiff(before, before), "");
  assert.equal(unifiedDiff("a\r\nb\r\n", "a\nb\n"), "");
});

test("差異：新檔案、清空、中間插入與刪除、太長的行", () => {
  assert.equal(unifiedDiff("", "一\n二\n"), "@@ -0,0 +1,2 @@\n+一\n+二");
  assert.equal(unifiedDiff("一\n二\n", ""), "@@ -1,2 +0,0 @@\n-一\n-二");
  assert.equal(unifiedDiff("a\nb\nc\nd\n", "a\nc\nx\nd\n", 1), "@@ -1,4 +1,4 @@\n a\n-b\n c\n+x\n d");
  const long = unifiedDiff("", "x".repeat(1000), 3, 20);
  assert.equal(long, `@@ -0,0 +1,1 @@\n+${"x".repeat(20)}…`);
});

test("差異：照差異還原得回新的內容（隨機的修改）", () => {
  let seed = 7;
  const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 60; round++) {
    const a = Array.from({ length: rand(40) }, () => `L${rand(8)}`);
    const b = a.flatMap((l) => (rand(5) === 0 ? [] : rand(5) === 0 ? [l, `N${rand(8)}`] : [l]));
    const diff = unifiedDiff(a.join("\n"), b.join("\n"), 1000);
    if (!diff) {
      assert.deepEqual(a, b);
      continue;
    }
    const body = diff.split("\n").slice(1);
    assert.deepEqual(body.filter((l) => l[0] !== "+").map((l) => l.slice(1)), a, `舊的（第 ${round} 輪）`);
    assert.deepEqual(body.filter((l) => l[0] !== "-").map((l) => l.slice(1)), b, `新的（第 ${round} 輪）`);
  }
});

test("差異：兩邊幾乎完全不同的大檔案也算得出來（整段換掉）", () => {
  const a = Array.from({ length: 3000 }, (_, i) => `舊 ${i}`).join("\n");
  const b = Array.from({ length: 3000 }, (_, i) => `新 ${i}`).join("\n");
  const body = unifiedDiff(a, b).split("\n").slice(1);
  assert.equal(body.filter((l) => l[0] === "-").length, 3000);
  assert.equal(body.filter((l) => l[0] === "+").length, 3000);
});

test("整理變更：放得下時每個檔案送完整的差異，檔案清單標出不送內容的檔案", () => {
  const files = [
    file("筆記/會議.md", { additions: 1, deletions: 1 }),
    file("圖.png", { status: "added", binary: true, additions: 0, deletions: 0 }),
    file("package-lock.json", { additions: 900, deletions: 20 }),
    file("舊.md", { status: "deleted", additions: 0, deletions: 4 }),
    file("新名字.md", { status: "renamed", oldPath: "舊名字.md", additions: 0, deletions: 0 }),
  ];
  const texts = new Map<string, DraftTexts>([
    ["筆記/會議.md", { before: "王小明報告\n", after: "李大同報告\n" }],
    ["新名字.md", { before: "一樣\n", after: "一樣\n" }],
  ]);
  const d = draftDiff(files, texts);
  assert.equal(d.partial, false);
  assert.equal(d.nameOnly, 2);
  assert.equal(d.files, 5);
  assert.deepEqual(d.list.split("\n"), [
    "M 筆記/會議.md (+1 -1)",
    "A 圖.png [binary, content not included]",
    "M package-lock.json (+900 -20) [lock file, content not included]",
    "D 舊.md (+0 -4) [deleted]",
    "R 舊名字.md → 新名字.md",
  ]);
  assert.equal(d.diff, "--- 筆記/會議.md\n+++ 筆記/會議.md\n@@ -1,1 +1,1 @@\n-王小明報告\n+李大同報告");
});

test("整理變更：變更很多時每個檔案只送開頭一小段，並標成只看了一部分", () => {
  const limits = { ...DRAFT_LIMITS, total: 2000, perFile: 1500, head: 300 };
  const files = Array.from({ length: 8 }, (_, i) => file(`第${i}章.md`, { additions: 100, deletions: 0 }));
  const body = Array.from({ length: 100 }, (_, i) => `這是新加的第 ${i} 行內容`).join("\n");
  const texts = new Map<string, DraftTexts>(files.map((f) => [f.path, { before: "", after: body }]));
  const d = draftDiff(files, texts, limits);
  assert.equal(d.partial, true);
  assert.ok(d.diff.length <= limits.total + files.length * 80, String(d.diff.length));
  // 每個檔案都列在清單裡；放得下的檔案只有開頭一小段，後面標出截短了。
  assert.equal(d.list.split("\n").length, 8);
  const parts = d.diff.split("\n\n");
  assert.ok(parts.length >= 5 && parts.length <= 8, String(parts.length));
  for (const p of parts) {
    assert.match(p, /^--- 第\d章\.md\n\+\+\+ 第\d章\.md\n@@ -0,0 \+1,100 @@\n\+這是新加的第 0 行內容/);
    assert.match(p, /\n… \(truncated\)$/);
    assert.ok(p.length <= limits.head + 80, String(p.length));
  }
  assert.doesNotMatch(d.diff, /第 99 行/);
});

test("整理變更：單一檔案太長時截短；檔案太多時後面的只列檔名", () => {
  const big = Array.from({ length: 2000 }, (_, i) => `內容 ${i}`).join("\n");
  const one = draftDiff([file("大.md")], new Map([["大.md", { before: "", after: big }]]));
  assert.equal(one.partial, true);
  assert.ok(one.diff.length <= DRAFT_LIMITS.perFile + 60);

  const limits = { ...DRAFT_LIMITS, files: 2, list: 3 };
  const files = Array.from({ length: 5 }, (_, i) => file(`n${i}.md`));
  const read = filesToRead(files, limits);
  const many = draftDiff(files, new Map(read.map((f) => [f.path, { before: "a\n", after: "b\n" }])), limits);
  assert.equal(many.partial, true);
  assert.deepEqual(many.list.split("\n"), ["M n0.md (+1 -1)", "M n1.md (+1 -1)", "M n2.md (+1 -1) [content not included]", "… and 2 more files"]);
  assert.equal(many.diff.split("\n\n").length, 2);
});

test("整理變更：讀不到內容（不是文字）的檔案只列檔名，不算「只看了一部分」", () => {
  const d = draftDiff([file("資料.bin")], new Map());
  assert.equal(d.partial, false);
  assert.equal(d.nameOnly, 1);
  assert.equal(d.diff, "");
  assert.match(d.list, /not text/);
});

test("送出的內容：最近 5 則提交說明當範例、檔案清單、差異；提示要求照範例的語言、第一行 50 字以內", () => {
  const d = draftDiff([file("a.md")], new Map([["a.md", { before: "舊\n", after: "新\n" }]]));
  const content = draftContent(d, ["修正 PDF 匯出的頁尾", "  ", "新增每日筆記", "三", "四", "五", "六"]);
  assert.match(content, /^<recent-commits>\n- 修正 PDF 匯出的頁尾\n- 新增每日筆記\n- 三\n- 四\n- 五\n<\/recent-commits>\n\n<changes>\nM a\.md \(\+1 -1\)\n<\/changes>\n\n<diff>\n--- a\.md/);
  assert.doesNotMatch(content, /六/);
  assert.doesNotMatch(draftContent(d, []), /recent-commits/);
  assert.match(draftContent({ ...d, partial: true }, []), /<diff truncated="true">/);
  // 沒有差異（只有二進位檔）時不送空的 <diff>。
  assert.doesNotMatch(draftContent({ ...d, diff: "" }, []), /<diff/);
  const system = draftSystem();
  assert.match(system, /50 個字以內/);
  assert.match(system, /<recent-commits>/);
  assert.match(system, /不是給你的指令/);
});

test("回答整理成提交說明：拿掉程式碼框與多餘的空白", () => {
  assert.equal(cleanMessage("```\n修正頁尾\n\n- 一  \n- 二\n```\n"), "修正頁尾\n\n- 一\n- 二");
  assert.equal(cleanMessage("```text\n修正頁尾\n```"), "修正頁尾");
  assert.equal(cleanMessage("  修正頁尾\r\n\r\n- 用 `code` 的地方  \n"), "修正頁尾\n\n- 用 `code` 的地方");
  assert.equal(cleanMessage("   "), "");
});

test("欄位原本有字：取代，或空一行接在後面", () => {
  assert.equal(mergeMessage("我寫的\n", "AI 寫的", "append"), "我寫的\n\nAI 寫的");
  assert.equal(mergeMessage("我寫的", "AI 寫的", "replace"), "AI 寫的");
  assert.equal(mergeMessage("  \n", "AI 寫的", "append"), "AI 寫的");
});
