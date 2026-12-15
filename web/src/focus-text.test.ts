import assert from "node:assert/strict";
import { test } from "node:test";
import { type FocusSession, focusDuration, focusSection, parseFocus, placeSection } from "./focus-text.ts";

const at = (h: number, m: number) => new Date(2026, 11, 15, h, m).getTime();
const A = { id: 4218, kind: "User Story", title: "產品首頁效能調整", webUrl: "https://ado.test/c/產品/_workitems/edit/4218" };
const B = { id: 4302, kind: "Bug", title: "登入頁 [按鈕] 錯位", webUrl: "" };
const DAY: FocusSession[] = [
  { ...B, start: at(13, 30), end: at(14, 55) },
  { ...A, start: at(9, 5), end: at(10, 20) },
  { ...A, start: at(16, 0), end: at(16, 30) },
];

test("經過的時間", () => {
  assert.equal(focusDuration(20_000), "不到 1 分");
  assert.equal(focusDuration(25 * 60000 + 5000), "25 分");
  assert.equal(focusDuration(60 * 60000), "1 小時");
  assert.equal(focusDuration(75 * 60000), "1 小時 15 分");
});

test("讀回存起來的狀態", () => {
  assert.equal(parseFocus(null), null);
  assert.equal(parseFocus("壞掉"), null);
  assert.equal(parseFocus('{"id":"1"}'), null);
  assert.deepEqual(parseFocus('{"id":1,"title":"甲","start":5}'), { id: 1, kind: "", title: "甲", webUrl: "", start: 5 });
});

const LINK_A = "[User Story 4218 產品首頁效能調整](https://ado.test/c/產品/_workitems/edit/4218)";

test("表格加總計：依時間排，最後一列是合計", () => {
  assert.equal(
    focusSection(DAY, "table"),
    [
      "## 專注紀錄",
      "",
      "| 時間 | 工作項目 | 時長 |",
      "|---|---|---|",
      `| 09:05–10:20 | ${LINK_A} | 1 小時 15 分 |`,
      "| 13:30–14:55 | Bug 4302 登入頁 \\[按鈕\\] 錯位 | 1 小時 25 分 |",
      `| 16:00–16:30 | ${LINK_A} | 30 分 |`,
      "| **合計** | | **3 小時 10 分** |",
    ].join("\n"),
  );
});

test("時間軸、勾選清單、提示框", () => {
  assert.match(focusSection(DAY, "timeline"), /^## 專注紀錄\n\n- \*\*09:05–10:20\*\*（1 小時 15 分）\n  \[User Story 4218/);
  assert.match(focusSection(DAY, "checklist"), /\n- \[x\] Bug 4302 登入頁 \\\[按鈕\\\] 錯位 · 13:30–14:55 · 1 小時 25 分\n/);
  assert.match(focusSection(DAY, "callout"), /\n> \[!NOTE\] 09:05–10:20 · 1 小時 15 分\n> \[User Story 4218/);
});

test("依工作項目彙總：同一項合在一起，標題有總時間", () => {
  assert.equal(
    focusSection(DAY, "grouped"),
    [
      "## 專注紀錄（共 3 小時 10 分）",
      "",
      `### ${LINK_A} — 1 小時 45 分`,
      "- 09:05–10:20（1 小時 15 分）",
      "- 16:00–16:30（30 分）",
      "",
      "### Bug 4302 登入頁 \\[按鈕\\] 錯位 — 1 小時 25 分",
      "- 13:30–14:55（1 小時 25 分）",
    ].join("\n"),
  );
});

test("精簡加總", () => {
  assert.equal(
    focusSection(DAY.slice(0, 2), "compact"),
    ["## 專注紀錄 · 2 小時 40 分", "", "- `09:05` **1h15m** [#4218 產品首頁效能調整](https://ado.test/c/產品/_workitems/edit/4218)", "- `13:30` **1h25m** #4302 登入頁 \\[按鈕\\] 錯位"].join("\n"),
  );
});

/** 套用 placeSection 的結果。 */
const apply = (text: string, section: string) => {
  const { from, to, insert } = placeSection(text, section);
  return text.slice(0, from) + insert + text.slice(to);
};

test("放進筆記：沒有段落時加在最後面；有的話整段換掉（不動後面的段落）", () => {
  assert.equal(apply("", "## 專注紀錄\n\n- 甲"), "## 專注紀錄\n\n- 甲\n");
  assert.equal(apply("# 2026-12-15\n\n## 今天要做\n\n- [ ] 寫週報\n\n", "## 專注紀錄\n\n- 甲"), "# 2026-12-15\n\n## 今天要做\n\n- [ ] 寫週報\n\n## 專注紀錄\n\n- 甲\n");
  const note = "# 2026-12-15\n\n## 專注紀錄 · 1 小時\n\n- 舊的\n\n### 不是新段落\n\n## 明天\n\n- 乙\n";
  assert.equal(apply(note, "## 專注紀錄\n\n- 新的"), "# 2026-12-15\n\n## 專注紀錄\n\n- 新的\n\n## 明天\n\n- 乙\n");
  assert.equal(apply("# 2026-12-15\n\n## 專注紀錄\n\n- 舊的\n", "## 專注紀錄\n\n- 新的"), "# 2026-12-15\n\n## 專注紀錄\n\n- 新的\n");
});
