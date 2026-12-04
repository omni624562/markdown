import assert from "node:assert/strict";
import { test } from "node:test";
import { changelogVersions, compareVersions, notesBetween, notesForVersion, parseReleaseNotes } from "./release-notes.ts";

test("parseReleaseNotes 依分類列出項目", () => {
  const notes = parseReleaseNotes(
    "這一版是全面的安全檢查。\n\n### 新功能\n\n- 設定「封鎖遠端圖片」\n- `Ctrl+Shift+T` 重新開啟\n\n### 修正\n\n- **流程圖**連結\n  接續的說明\n",
  );
  assert.deepEqual(notes.intro, ["這一版是全面的安全檢查。"]);
  assert.deepEqual(notes.sections, [
    { title: "新功能", items: ["設定「封鎖遠端圖片」", "Ctrl+Shift+T 重新開啟"] },
    { title: "修正", items: ["流程圖連結接續的說明"] },
  ]);
  assert.deepEqual(parseReleaseNotes("- 只有項目").sections, [{ title: "", items: ["只有項目"] }]);
  assert.deepEqual(parseReleaseNotes(""), { intro: [], sections: [] });
});

test("notesForVersion 取出 CHANGELOG 中某一版的說明", () => {
  const log = "# 更新紀錄\n\n## 1.2.0 — 2026-10-23\n\n### 新功能\n\n- 甲\n\n## 1.1.0 — 2026-10-22\n\n- 乙\n";
  assert.equal(notesForVersion(log, "1.2.0"), "### 新功能\n\n- 甲");
  assert.equal(notesForVersion(log, "1.1.0"), "- 乙");
  assert.equal(notesForVersion(log, "1.1"), "");
  assert.equal(notesForVersion(log, "9.9.9"), "");
});

const LOG = `# 更新紀錄

## 1.3.0 — 2026-12-10

### 新功能

- 工作項目可以釘選。

### 修正

- 預覽不再閃一下。

## 1.2.1 — 2026-12-08

### 修正

- 存檔時不會跳回開頭。

## 1.2.0 — 2026-12-01

### 新功能

- 新的起始頁。
`;

test("compareVersions 依數字比較（1.10.0 比 1.9.0 新）", () => {
  assert.ok(compareVersions("1.10.0", "1.9.0") > 0);
  assert.ok(compareVersions("1.2.0", "1.2.1") < 0);
  assert.equal(compareVersions("v1.2.0", "1.2.0"), 0);
});

test("notesBetween：跳過好幾版時，同一個分類的項目合在一起，新的在前；不含起點那一版", () => {
  const { changes, count } = notesBetween(changelogVersions(LOG), "1.2.0", "1.3.0");
  assert.equal(count, 2);
  assert.deepEqual(parseReleaseNotes(changes).sections, [
    { title: "新功能", items: ["工作項目可以釘選。"] },
    { title: "修正", items: ["預覽不再閃一下。", "存檔時不會跳回開頭。"] },
  ]);
});

test("notesBetween：只差一版時就是那一版的說明；沒有可列的時是空的", () => {
  assert.equal(notesBetween(changelogVersions(LOG), "1.2.1", "1.3.0").changes, notesForVersion(LOG, "1.3.0"));
  assert.deepEqual(notesBetween(changelogVersions(LOG), "1.3.0", "1.3.0"), { changes: "", count: 0 });
});
