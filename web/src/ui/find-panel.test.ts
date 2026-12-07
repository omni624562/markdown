import assert from "node:assert/strict";
import { test } from "node:test";
import { SearchQuery } from "@codemirror/search";
import { EditorSelection, EditorState } from "@codemirror/state";
import { countLabel, countMatches } from "./find-panel.ts";

const doc = "週報 週報\n週報 weekly Weekly";
const at = (from: number, to: number) => EditorState.create({ doc, selection: EditorSelection.single(from, to) });

test("算出符合數量與目前是第幾個", () => {
  const q = new SearchQuery({ search: "週報" });
  assert.deepEqual(countMatches(at(3, 5), q), { current: 2, total: 3, more: false });
  assert.deepEqual(countMatches(at(0, 0), q), { current: 0, total: 3, more: false });
  assert.equal(countMatches(at(0, 0), new SearchQuery({ search: "weekly" })).total, 2);
  assert.equal(countMatches(at(0, 0), new SearchQuery({ search: "weekly", caseSensitive: true })).total, 1);
  assert.deepEqual(countMatches(at(0, 0), q, 2), { current: 0, total: 2, more: true });
});

test("顯示文字", () => {
  assert.equal(countLabel({ current: 2, total: 3, more: false }), "2／3");
  assert.equal(countLabel({ current: 0, total: 3, more: false }), "3 個結果");
  assert.equal(countLabel({ current: 0, total: 1000, more: true }), "1000+ 個結果");
  assert.equal(countLabel({ current: 0, total: 0, more: false }), "沒有結果");
  assert.equal(countLabel({ current: 0, total: 0, more: false }, false), "格式錯誤");
  // 不合法的正規表示式不會丟例外。
  assert.equal(countMatches(at(0, 0), new SearchQuery({ search: "(", regexp: true })).total, 0);
});

test("取代的文字：照字面、延伸模式（\\n、\\t）、正規表示式的 $1", async () => {
  const { replaceChanges } = await import("./find-panel.ts");
  const state = EditorState.create({ doc: "王小明 李大同" });
  const run = (spec: ConstructorParameters<typeof SearchQuery>[0]) => {
    const changes = replaceChanges(state, new SearchQuery(spec));
    return state.update({ changes }).state.doc.toString();
  };
  assert.equal(run({ search: " ", replace: "\\n", literal: true }), "王小明\\n李大同");
  assert.equal(run({ search: " ", replace: "\\n", literal: false }), "王小明\n李大同");
  assert.equal(run({ search: " ", replace: "\\t", literal: false }), "王小明\t李大同");
  assert.equal(run({ search: "(\\S+) (\\S+)", replace: "$2、$1", regexp: true }), "李大同、王小明");
  assert.equal(run({ search: "沒有", replace: "x" }), "王小明 李大同");
});
