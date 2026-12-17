/**
 * 助理的取代、插入建議直接標在文件裡：要取代的文字畫刪除線（紅底），建議的新內容（綠底）接在那一段下面，
 * 旁邊有「放棄」「套用」。助理面板上的卡片是同一個建議（兩邊按哪一個都一樣，見 app/assistant.ts 的 `suggestionCard`）。
 *
 * 一次只有一個建議；在要取代的範圍裡打字（內容改了）建議就收起來，面板上改成完整的差異卡片。
 * 建議記在編輯器的狀態裡：切到別的分頁再回來還在。
 */
import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";

export interface InlineSuggestion {
  id: number;
  /** 要取代的範圍（插入時兩個一樣，是插入的位置）；文件改了會跟著移動。 */
  from: number;
  to: number;
  insert: boolean;
  /** 建議的新內容。 */
  text: string;
  /** 套用（`from`、`to` 是目前的位置）。 */
  apply(view: EditorView, from: number, to: number): void;
  /** 建議收起來了：套用、放棄，或內容改了（`gone`）、被新的建議換掉。 */
  ended(how: "applied" | "discarded" | "gone"): void;
}

const setSuggestion = StateEffect.define<InlineSuggestion | null>();
/** 自己收起來的（套用、放棄）：不再通知「內容改了」。 */
const settled = new Set<number>();

const field = StateField.define<InlineSuggestion | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSuggestion)) return e.value;
    if (!value || !tr.docChanged) return value;
    // 要取代的文字被改了：建議對不上了，收起來。
    if (!value.insert && tr.changes.touchesRange(value.from, value.to)) return null;
    const from = tr.changes.mapPos(value.from, value.insert ? 1 : -1);
    const to = value.insert ? from : tr.changes.mapPos(value.to, 1);
    return from === value.from && to === value.to ? value : { ...value, from, to };
  },
});

/** 新內容接在哪一行後面：範圍最後一行的行尾（選取到下一行開頭時算前一行）。 */
function widgetPos(state: EditorState, s: InlineSuggestion): number {
  const end = s.to > s.from && state.sliceDoc(s.to - 1, s.to) === "\n" ? s.to - 1 : s.to;
  return state.doc.lineAt(end).to;
}

class SuggestWidget extends WidgetType {
  constructor(readonly s: InlineSuggestion) {
    super();
  }
  eq(other: SuggestWidget): boolean {
    return other.s.id === this.s.id && other.s.text === this.s.text;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("div");
    box.className = `cm-ai-suggest${this.s.insert ? " cm-ai-insert" : ""}`;
    const add = document.createElement("div");
    add.className = "cm-ai-add";
    add.textContent = this.s.text;
    const bar = document.createElement("div");
    bar.className = "cm-ai-bar";
    const label = document.createElement("span");
    label.append(icon("sparkles"), document.createTextNode(this.s.insert ? t("助理建議插入") : t("助理建議改成")));
    const button = (text: string, run: () => void, primary = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn btn-small${primary ? " btn-primary" : ""}`;
      b.textContent = text;
      // 按下去不移動游標。
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", run);
      return b;
    };
    bar.append(label, button(t("放棄"), () => discardInline(view, this.s.id)), button(t("套用"), () => applyInline(view, this.s.id), true));
    box.append(add, bar);
    return box;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

const decorations = EditorView.decorations.compute([field], (state): DecorationSet => {
  const s = state.field(field);
  if (!s) return Decoration.none;
  const ranges = [];
  if (!s.insert && s.from < s.to) ranges.push(Decoration.mark({ class: "cm-ai-del" }).range(s.from, s.to));
  ranges.push(Decoration.widget({ widget: new SuggestWidget(s), block: true, side: 1 }).range(widgetPos(state, s)));
  return Decoration.set(ranges, true);
});

/** 建議被換掉或內容改了：通知面板（自己套用、放棄的不算）。 */
const watcher = EditorView.updateListener.of((u) => {
  const before = u.startState.field(field, false);
  if (!before || u.state.field(field, false)?.id === before.id || settled.delete(before.id)) return;
  before.ended("gone");
});

/** 編輯器要加的擴充（main.ts）。 */
export const assistantInline = [field, decorations, watcher];

/** 把建議標在文件裡，捲到看得到。 */
export function showInline(view: EditorView, s: InlineSuggestion): void {
  view.dispatch({
    effects: [setSuggestion.of(s), EditorView.scrollIntoView(widgetPos(view.state, s), { y: "nearest" })],
  });
}

/** 文件裡正標著這個建議嗎（目前分頁）。 */
export function inlineShown(view: EditorView, id: number): boolean {
  return view.state.field(field, false)?.id === id;
}

/** 游標移到建議的開頭、捲到看得到整個建議。 */
export function revealInline(view: EditorView, id: number): void {
  const s = view.state.field(field, false);
  if (!s || s.id !== id) return;
  view.dispatch({ selection: { anchor: s.from }, effects: EditorView.scrollIntoView(widgetPos(view.state, s), { y: "center" }) });
  view.focus();
}

export function applyInline(view: EditorView, id: number): boolean {
  const s = view.state.field(field, false);
  if (!s || s.id !== id) return false;
  settled.add(id);
  view.dispatch({ effects: setSuggestion.of(null) });
  s.apply(view, s.from, s.to);
  s.ended("applied");
  view.focus();
  return true;
}

export function discardInline(view: EditorView, id: number): boolean {
  const s = view.state.field(field, false);
  if (!s || s.id !== id) return false;
  settled.add(id);
  view.dispatch({ effects: setSuggestion.of(null) });
  s.ended("discarded");
  view.focus();
  return true;
}
