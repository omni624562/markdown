/**
 * 編輯器的 Tab 鍵：游標在文字中間或後面時在游標的位置插入 Tab（和記事本一樣），不是把整行往右推。
 * 這些情況照舊縮排整行（`indentMore`）：選取了文字、游標在行首的空白裡、清單的項目（Markdown 的子清單）。
 * Shift+Tab 一律減少縮排。
 */
import { indentLess, indentMore } from "@codemirror/commands";
import { EditorSelection, type StateCommand } from "@codemirror/state";

/** 清單的項目：`- `、`* `、`+ `、`1. `、`1) `（可以是待辦）。 */
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

export const tabKey: StateCommand = (target) => {
  const { state, dispatch } = target;
  const indent = state.selection.ranges.some((r) => {
    if (!r.empty) return true;
    const line = state.doc.lineAt(r.head);
    const before = line.text.slice(0, r.head - line.from);
    return !before.trim() || LIST_ITEM.test(line.text);
  });
  if (indent) return indentMore(target);
  dispatch(
    state.update(
      state.changeByRange((r) => ({ changes: { from: r.head, insert: "\t" }, range: EditorSelection.cursor(r.head + 1) })),
      { scrollIntoView: true, userEvent: "input" },
    ),
  );
  return true;
};

export const shiftTabKey: StateCommand = indentLess;
