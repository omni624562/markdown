import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPARE_LIMIT, compareAllowed, compareContent, compareKind, comparePrompt, compareStatus } from "./assistant-compare.ts";
import { PROJECT_LIMITS } from "./assistant-text.ts";

const ROOT = "C:\\Users\\me\\Documents\\產品";

test("可以比較的檔案：Markdown、純文字與 Word", () => {
  assert.equal(compareKind("規格 v1.md"), "text");
  assert.equal(compareKind("合約.MARKDOWN"), "text");
  assert.equal(compareKind("備註.txt"), "text");
  assert.equal(compareKind("合約 v2.docx"), "word");
  assert.equal(compareKind("報價.xlsx"), null);
  assert.equal(compareKind("掃描.pdf"), null);
  assert.equal(compareKind("設定.json"), null);
});

test("只有目前的文件和允許 AI 的專案資料夾裡的檔案可以送", () => {
  assert.equal(compareAllowed({ path: `${ROOT}\\規格 v1.md`, current: false }, ROOT), true);
  assert.equal(compareAllowed({ path: `${ROOT}\\合約\\v2.md`, current: false }, ROOT), true);
  // 目前編輯區裡的文件（還沒存檔也可以，和一般問答一樣）。
  assert.equal(compareAllowed({ path: null, current: true }, ROOT), true);
  // 其他分頁裡還沒存檔的、專案外面的、名稱只是開頭一樣的資料夾：都不行。
  assert.equal(compareAllowed({ path: null, current: false }, ROOT), false);
  // Azure DevOps 的內容：只有地端模型允許讀時可以，和在不在專案資料夾無關。
  assert.equal(compareAllowed({ path: null, current: false, ado: true }, ROOT), false);
  assert.equal(compareAllowed({ path: null, current: false, ado: true }, ROOT, true), true);
  assert.equal(compareAllowed({ path: null, current: true, ado: true }, ROOT), false);
  assert.equal(compareAllowed({ path: "C:\\Users\\me\\Downloads\\合約.md", current: false }, ROOT), false);
  assert.equal(compareAllowed({ path: `${ROOT}-機密\\合約.md`, current: false }, ROOT), false);
  assert.equal(compareAllowed({ path: `${ROOT}\\規格 v1.md`, current: false }, null), false);
});

test("送出的內容：兩份文件都在，標明新舊與名稱，要求放最後", () => {
  const content = compareContent({ name: "規格 v1.md", text: "保固一年。" }, { name: '規格 "v2".md', text: "保固兩年。" }, comparePrompt());
  assert.equal(
    content,
    [
      '<document version="old" name="規格 v1.md">\n保固一年。\n</document>',
      "<document version=\"new\" name=\"規格 'v2'.md\">\n保固兩年。\n</document>",
      comparePrompt(),
    ].join("\n\n"),
  );
  assert.ok(content.indexOf("保固一年。") < content.indexOf("保固兩年。"));
  assert.match(comparePrompt(), /實質的差異/);
  assert.match(comparePrompt(), /規定、數字、期限、責任歸屬/);
  assert.match(comparePrompt(), /version="old"> 是舊的版本/);
});

test("能不能比較：要選好兩份、都有內容、內容不同、加起來不超過上限（不截斷）", () => {
  assert.equal(COMPARE_LIMIT, PROJECT_LIMITS.total);
  assert.deepEqual(compareStatus("舊", null), { ok: false, reason: "missing", chars: 1 });
  assert.deepEqual(compareStatus(null, "新的"), { ok: false, reason: "missing", chars: 2 });
  assert.deepEqual(compareStatus("  \n", "新的"), { ok: false, reason: "empty-old", chars: 5 });
  assert.deepEqual(compareStatus("舊的", ""), { ok: false, reason: "empty-new", chars: 2 });
  assert.deepEqual(compareStatus("一樣", "一樣"), { ok: false, reason: "same", chars: 4 });
  assert.deepEqual(compareStatus("舊的", "新的"), { ok: true, chars: 4 });
  const half = "字".repeat(COMPARE_LIMIT / 2);
  assert.deepEqual(compareStatus(half, `${half.slice(1)}新`), { ok: true, chars: COMPARE_LIMIT });
  assert.deepEqual(compareStatus(half, `${half}新`), { ok: false, reason: "too-long", chars: COMPARE_LIMIT + 1 });
  assert.deepEqual(compareStatus("舊的文件", "新的文件", 7), { ok: false, reason: "too-long", chars: 8 });
});
