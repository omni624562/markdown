/**
 * 編輯器的 Tab 鍵：和記事本一樣，在游標的位置插入 Tab（選取了同一行裡的文字時換成 Tab），
 * 游標在行首、清單的項目上也一樣，不會把整行往右推。
 * 只有選取範圍跨了好幾行時才把那幾行一起縮排（`indentMore`）。Shift+Tab 一律減少縮排。
 */
import { indentLess, indentMore } from "@codemirror/commands";
import { EditorSelection, type StateCommand } from "@codemirror/state";

export const tabKey: StateCommand = (target) => {
  const { state, dispatch } = target;
  const multiLine = state.selection.ranges.some((r) => state.doc.lineAt(r.from).number !== state.doc.lineAt(r.to).number);
  if (multiLine) return indentMore(target);
  dispatch(
    state.update(
      state.changeByRange((r) => ({ changes: { from: r.from, to: r.to, insert: "\t" }, range: EditorSelection.cursor(r.from + 1) })),
      { scrollIntoView: true, userEvent: "input" },
    ),
  );
  return true;
};

export const shiftTabKey: StateCommand = indentLess;
