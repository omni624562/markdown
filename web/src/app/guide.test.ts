import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { guideText } from "./guide-text.ts";

const en = readFileSync(new URL("../sample.en.md", import.meta.url), "utf8");
const zh = readFileSync(new URL("../sample.md", import.meta.url), "utf8");

const template = `# 標題

## 甲

<!-- if:desktop -->
## 乙

<!-- end -->
<!-- if:ado -->
## 丙（已連上）

<!-- end -->
<!-- if:no-ado -->
## 丙（還沒連上）

<!-- end -->
## 丁
`;

test("桌面版、已連上：留下桌面版與已連上的段落，號碼連續", () => {
  assert.equal(guideText(template, { desktop: true, ado: true }), "# 標題\n\n## 1. 甲\n\n## 2. 乙\n\n## 3. 丙（已連上）\n\n## 4. 丁\n");
});

test("桌面版、還沒連上：只留連線的那一段", () => {
  assert.ok(guideText(template, { desktop: true, ado: false }).includes("## 3. 丙（還沒連上）"));
});

test("網頁版：沒有桌面版與 Azure DevOps 的段落", () => {
  assert.equal(guideText(template, { desktop: false, ado: true }), "# 標題\n\n## 1. 甲\n\n## 2. 丁\n");
});

test("中英文的導覽有同樣的段落與按鈕", () => {
  for (const state of [{ desktop: true, ado: true }, { desktop: true, ado: false }, { desktop: false, ado: false }]) {
    const actions = (s: string) => [...guideText(s, state).matchAll(/\(#do:([a-z-]+)\)/g)].map((m) => m[1]);
    const headings = (s: string) => guideText(s, state).match(/^## \d+\./gm);
    assert.deepEqual(actions(en), actions(zh));
    assert.deepEqual(headings(en), headings(zh));
    assert.ok(!guideText(zh, state).includes("<!--"));
  }
});
