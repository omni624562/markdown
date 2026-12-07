import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { tabKey } from "./tab-key.ts";

/** 在 `doc` 上按 Tab；`|` 是游標，`«` `»` 是選取範圍。 */
function tab(doc: string): string {
  const a = doc.indexOf("«");
  const plain = doc.replace("«", "").replace("»", "").replace("|", "");
  const selection = a >= 0 ? EditorSelection.range(a, doc.indexOf("»") - 1) : EditorSelection.cursor(doc.indexOf("|"));
  let state = EditorState.create({ doc: plain, selection });
  tabKey({ state, dispatch: (tr) => (state = tr.state) });
  const { from, to } = state.selection.main;
  const text = state.doc.toString();
  return from === to ? text.slice(0, from) + "|" + text.slice(from) : `${text.slice(0, from)}«${text.slice(from, to)}»${text.slice(to)}`;
}

test("在游標的位置插入 Tab，不推整行：文字後面、中間、行首、清單的項目都一樣", () => {
  assert.equal(tab("123|"), "123\t|");
  assert.equal(tab("王小|明"), "王小\t|明");
  assert.equal(tab("第一行\n名稱|值"), "第一行\n名稱\t|值");
  assert.equal(tab("|123"), "\t|123");
  assert.equal(tab("- 項|目"), "- 項\t|目");
});

test("選取了同一行裡的文字：換成 Tab；跨好幾行：那幾行一起縮排", () => {
  assert.equal(tab("王«小»明"), "王\t|明");
  assert.equal(tab("«a\nb»"), "  «a\n  b»");
});
