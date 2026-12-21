/**
 * 工作項目的編輯框（說明、驗收條件、重現步驟、留言、草稿內容）：和改文件時一樣的即時預覽編輯器（CodeMirror）。
 * 游標所在的那一行才露出 `-`、`**` 等符號，其他行看起來就是存回去的樣子；圖片顯示縮圖，
 * `#編號` 變成看得到類型與標題的標籤（退格一次整個刪掉），選過的 `@同事` 標上顏色。
 *
 * 回傳的元素用起來像 `<textarea>`（`value`、`selectionStart`、`setSelectionRange`、`input`／`keydown`／`paste` 事件），
 * @ 與 # 的清單、工具列、貼上圖片都沿用同一套程式。`keydown`、`paste` 在編輯器自己處理之前執行，
 * 呼叫 `preventDefault()` 就不會再交給編輯器（例如清單開著時 Enter 是選，不是換行）。
 */
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  drawSelection,
  keymap,
  placeholder as placeholderText,
} from "@codemirror/view";
import { render as renderMarkdown } from "../../pkg/md_wasm.js";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { syntaxColors } from "../editor.ts";
import { t } from "../i18n.ts";
import { livePreview } from "../live-preview.ts";
import type { WorkItemLink } from "../md-edit.ts";
import { openLightbox } from "../ui/lightbox.ts";
import { kindKey } from "../work-item-colors.ts";
import { app } from "./context.ts";
import { followLink } from "./follow-link.ts";
import { reportError } from "./git-actions.ts";
import { offlineImage } from "./offline-copies.ts";

/** 編輯框（看起來、用起來像 `<textarea>` 的元素）。 */
export interface TextField extends HTMLElement {
  value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  placeholder: string;
  setSelectionRange(start: number, end: number): void;
  setRangeText(text: string, start: number, end: number, mode?: "end" | "select" | "preserve"): void;
  /** 把 `from`～`to` 換成 `text`，選取 `selStart`～`selEnd`（進到復原的紀錄）。 */
  replace(from: number, to: number, text: string, selStart: number, selEnd: number): void;
  /** 會換成工作項目連結的 `#編號`（顯示成標籤）。 */
  setLinks(links: readonly WorkItemLink[]): void;
  /** 選過的 `@同事`（標上顏色）。 */
  setMentions(names: readonly string[]): void;
  readonly view: EditorView;
}

/** 讀過的工作項目（標籤上的類型與標題）。 */
const known = new Map<number, Pick<AdoWorkItem, "id" | "kind" | "title" | "state" | "assignedTo">>();
const wanted = new Set<number>();
const asked = new Set<number>();
const views = new Set<EditorView>();
let timer = 0;
const refresh = StateEffect.define<null>();

/** 記下工作項目的類型與標題（# 清單選到的、讀到的）。 */
export function rememberWorkItem(w: AdoWorkItem): void {
  known.set(w.id, { id: w.id, kind: w.kind, title: w.title, state: w.state, assignedTo: w.assignedTo });
}

function want(id: number): void {
  if (known.has(id) || asked.has(id) || !desktop || !app.ado?.account) return;
  wanted.add(id);
  clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), 200);
}

async function flush(): Promise<void> {
  const ids = [...wanted];
  wanted.clear();
  for (const id of ids) asked.add(id);
  if (!ids.length) return;
  try {
    for (const w of await desktop!.adoWorkItemsByIds(ids)) rememberWorkItem(w);
  } catch {
    // 讀不到：標籤只顯示編號。
  }
  for (const v of views) {
    if (v.dom.isConnected) v.dispatch({ effects: refresh.of(null) });
    else views.delete(v);
  }
}

const setLinksEffect = StateEffect.define<ReadonlySet<number>>();
const linkedIds = StateField.define<ReadonlySet<number>>({
  create: () => new Set(),
  update: (v, tr) => tr.effects.reduce((acc, e) => (e.is(setLinksEffect) ? e.value : acc), v),
});
const setMentionsEffect = StateEffect.define<readonly string[]>();
const mentionNames = StateField.define<readonly string[]>({
  create: () => [],
  update: (v, tr) => tr.effects.reduce((acc, e) => (e.is(setMentionsEffect) ? e.value : acc), v),
});

class WorkItemChip extends WidgetType {
  constructor(
    readonly id: number,
    readonly kind: string,
    readonly title: string,
    readonly tip: string,
  ) {
    super();
  }
  eq(o: WorkItemChip): boolean {
    return o.id === this.id && o.kind === this.kind && o.title === this.title && o.tip === this.tip;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "md-field-wi";
    el.title = this.tip;
    if (this.kind) el.dataset.wiKind = kindKey(this.kind);
    const dot = Object.assign(document.createElement("span"), { className: "md-field-wi-kind" });
    dot.setAttribute("aria-hidden", "true");
    const id = Object.assign(document.createElement("b"), { textContent: this.title ? String(this.id) : `#${this.id}` });
    el.append(dot, id);
    if (this.title) el.append(Object.assign(document.createElement("span"), { className: "md-field-wi-title", textContent: this.title }));
    return el;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

/** 不在程式碼、連結裡（那裡的 `#123` 存回去也不會變成連結）。 */
const SKIP = /^(InlineCode|FencedCode|CodeBlock|CodeText|Link|URL|Image|Autolink|HTMLBlock|HTMLTag|Comment)$/;
function plain(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (SKIP.test(n.name)) return false;
  }
  return true;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentionMark = Decoration.mark({ class: "md-field-at" });

function buildRefs(view: EditorView): DecorationSet {
  const ids = view.state.field(linkedIds);
  const names = view.state.field(mentionNames);
  const b = new RangeSetBuilder<Decoration>();
  if (!ids.size && !names.length) return b.finish();
  const at = names.length ? new RegExp(`@(?:${[...names].sort((a, c) => c.length - a.length).map(escapeRe).join("|")})`, "g") : null;
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    const hits: { from: number; to: number; deco: Decoration }[] = [];
    if (ids.size) {
      for (const m of text.matchAll(/(^|[^A-Za-z0-9_&#/])#(\d+)(?![\w])/g)) {
        const id = Number(m[2]);
        if (!ids.has(id)) continue;
        const start = from + m.index + m[1].length;
        if (!plain(view.state, start)) continue;
        const w = known.get(id);
        if (!w) want(id);
        const tip = w
          ? t("{kind} {id}・{state}{who}（Ctrl＋點一下開啟）", { kind: w.kind, id, state: w.state, who: w.assignedTo ? `・${w.assignedTo}` : "" })
          : t("工作項目 {id}（Ctrl＋點一下開啟）", { id });
        hits.push({ from: start, to: start + 1 + m[2].length, deco: Decoration.replace({ widget: new WorkItemChip(id, w?.kind ?? "", w?.title ?? "", tip) }) });
      }
    }
    if (at) {
      for (const m of text.matchAll(at)) {
        const start = from + m.index;
        if (plain(view.state, start)) hits.push({ from: start, to: start + m[0].length, deco: mentionMark });
      }
    }
    hits.sort((a, c) => a.from - c.from);
    let last = -1;
    for (const h of hits) {
      if (h.from < last) continue;
      b.add(h.from, h.to, h.deco);
      last = h.to;
    }
  }
  return b.finish();
}

const refs = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildRefs(view);
    }
    update(u: ViewUpdate) {
      const changed =
        u.docChanged ||
        u.viewportChanged ||
        syntaxTree(u.state) !== syntaxTree(u.startState) ||
        u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh) || e.is(setLinksEffect) || e.is(setMentionsEffect)));
      if (changed) this.decorations = buildRefs(u.view);
    }
  },
  {
    decorations: (v) => v.decorations,
    provide: (p) => EditorView.atomicRanges.of((view) => view.plugin(p)?.decorations ?? Decoration.none),
  },
);

/** Ctrl（⌘）＋點工作項目標籤：在 oMarker 開啟。 */
const openChip = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
    const chip = (e.target as HTMLElement).closest<HTMLElement>(".md-field-wi");
    if (!chip) return false;
    const pos = view.posAtDOM(chip);
    const m = /^#(\d+)/.exec(view.state.doc.sliceString(pos, pos + 12));
    const id = m ? Number(m[1]) : NaN;
    const url = linksOf(view).get(id);
    if (!url) return false;
    e.preventDefault();
    void followLink(url).catch(reportError);
    return true;
  },
});
const linkUrls = new WeakMap<EditorView, Map<number, string>>();
const linksOf = (view: EditorView) => linkUrls.get(view) ?? new Map<number, string>();

/** 伺服器上的圖片（附件）要帶登入資訊才讀得到：和預覽一樣先讀下來（離線時用存下來的）。 */
function imageUrl(src: string): string | null | Promise<string | null> {
  if (/^data:image\//i.test(src)) return src;
  if (!/^https?:/i.test(src)) return null;
  const base = app.ado?.account?.url;
  let same = false;
  try {
    same = !!base && new URL(src).origin === new URL(base).origin;
  } catch {
    same = false;
  }
  if (!same || !desktop) return src;
  return offlineImage(`ado-img:${src}`, () => desktop!.adoImage(src)).catch(() => null);
}

const fieldTheme = EditorView.theme({
  "&": { color: "var(--fg)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  "&.cm-editor.cm-lp": { "--lp-pad": "12px" },
  "&.cm-editor.cm-lp .cm-scroller": { fontSize: "14px", lineHeight: "1.75" },
  "&.cm-editor.cm-lp .cm-content": {
    maxWidth: "none",
    minHeight: "var(--md-field-min, 140px)",
    margin: "0",
    padding: "8px 0",
    caretColor: "var(--accent)",
  },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection) !important",
  },
  ".cm-placeholder": { color: "var(--subtle)" },
});

export interface MdFieldOptions {
  value?: string;
  placeholder?: string;
  /** 加在元素上的 class（沿用原本 `<textarea>` 的樣式名稱）。 */
  className?: string;
}

/** 建立編輯框。 */
export function mdField(opts: MdFieldOptions = {}): TextField {
  let ph = opts.placeholder ?? "";
  const inputEvent = () => queueMicrotask(() => el.dispatchEvent(new Event("input", { bubbles: true })));
  const extensions: Extension[] = [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown({ base: markdownLanguage, pasteURLAsLink: false }),
    syntaxHighlighting(syntaxColors),
    EditorView.lineWrapping,
    drawSelection(),
    placeholderText(() => {
      const span = document.createElement("span");
      span.textContent = ph;
      return span;
    }),
    livePreview({
      imageUrl,
      renderTable: (md) => renderMarkdown(md, { kind: "markdown" }).html,
      openLink: (href) => void followLink(href).catch(reportError),
      openImage: (url, alt, editSource) => openLightbox(url, alt, editSource),
    }),
    linkedIds,
    mentionNames,
    refs,
    openChip,
    fieldTheme,
    // CodeMirror 自己管理外層的 class：要加的 class 交給它，不要直接改 classList。
    EditorView.editorAttributes.of({ class: ["md-field", opts.className ?? ""].join(" ").trim() }),
    EditorView.contentAttributes.of({ "aria-multiline": "true" }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) inputEvent();
    }),
  ];
  const view = new EditorView({ doc: opts.value ?? "", extensions });
  const el = view.dom as TextField;
  views.add(view);

  // 瀏覽器自己的 input 事件（內容還沒更新）不往外送；內容改了之後才送出自己的 input 事件。
  const add = el.addEventListener.bind(el);
  add("input", (e) => {
    if (e.isTrusted) e.stopImmediatePropagation();
  });
  el.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
    const call = (e: Event) => (typeof fn === "function" ? fn.call(el, e) : fn.handleEvent(e));
    if (type === "focus") return add("focusin", fn, o);
    if (type === "blur") return add("focusout", fn, o);
    if (type === "keydown" || type === "paste") {
      // 在編輯器處理之前：擋下來（preventDefault）的就不再交給編輯器。
      return add(
        type,
        (e: Event) => {
          call(e);
          if (e.defaultPrevented) e.stopPropagation();
        },
        true,
      );
    }
    return add(type, fn, o);
  }) as typeof el.addEventListener;

  const dispatchText = (from: number, to: number, insert: string, anchor: number, head: number) => {
    view.dispatch({ changes: { from, to, insert }, selection: { anchor, head }, scrollIntoView: true, userEvent: "input" });
  };
  Object.defineProperties(el, {
    view: { value: view },
    value: {
      get: () => view.state.doc.toString(),
      set: (text: string) => {
        const old = view.state.doc.toString();
        if (old === text) return;
        let p = 0;
        while (p < old.length && p < text.length && old[p] === text[p]) p++;
        let s = 0;
        while (s < old.length - p && s < text.length - p && old[old.length - 1 - s] === text[text.length - 1 - s]) s++;
        const caret = text.length - s;
        view.dispatch({ changes: { from: p, to: old.length - s, insert: text.slice(p, caret) }, selection: { anchor: caret } });
      },
    },
    selectionStart: { get: () => view.state.selection.main.from },
    selectionEnd: { get: () => view.state.selection.main.to },
    placeholder: {
      get: () => ph,
      set: (v: string) => {
        ph = v;
        view.dispatch({});
      },
    },
    setSelectionRange: { value: (a: number, b: number) => view.dispatch({ selection: { anchor: a, head: b }, scrollIntoView: true }) },
    setRangeText: {
      value: (text: string, a: number, b: number, mode: "end" | "select" | "preserve" = "preserve") => {
        const sel = view.state.selection.main;
        const after = mode === "end" ? [a + text.length, a + text.length] : mode === "select" ? [a, a + text.length] : [sel.anchor, sel.head];
        const len = view.state.doc.length + text.length - (b - a);
        dispatchText(a, b, text, Math.min(after[0], len), Math.min(after[1], len));
      },
    },
    replace: { value: (a: number, b: number, text: string, s: number, e: number) => dispatchText(a, b, text, s, e) },
    setLinks: {
      value: (links: readonly WorkItemLink[]) => {
        linkUrls.set(view, new Map(links.map((l) => [l.id, l.url])));
        view.dispatch({ effects: setLinksEffect.of(new Set(links.map((l) => l.id))) });
      },
    },
    setMentions: { value: (names: readonly string[]) => view.dispatch({ effects: setMentionsEffect.of([...names]) }) },
    focus: { value: () => view.focus() },
    blur: { value: () => view.contentDOM.blur() },
  });
  // aria-* 屬性放在真正打字的地方（螢幕閱讀器讀到的是 contenteditable 的那一層）。
  const setAttr = el.setAttribute.bind(el);
  const removeAttr = el.removeAttribute.bind(el);
  el.setAttribute = (name: string, value: string) => (name.startsWith("aria-") ? view.contentDOM.setAttribute(name, value) : setAttr(name, value));
  el.removeAttribute = (name: string) => (name.startsWith("aria-") ? view.contentDOM.removeAttribute(name) : removeAttr(name));
  return el;
}

/** @、# 的清單放在游標下面（內容很長時不會離打字的地方很遠）；算不出位置時照 CSS 接在框的下面。 */
export function placeNearCaret(list: HTMLElement, field: TextField): void {
  const parent = list.offsetParent as HTMLElement | null;
  const pos = field.view.coordsAtPos(field.selectionStart);
  if (!parent || !pos) {
    list.style.top = "";
    list.style.left = "";
    return;
  }
  const r = parent.getBoundingClientRect();
  // 下面放不下、上面比較寬時開在游標上面（清單一律留在視窗內）。
  const h = list.offsetHeight;
  const above = pos.bottom + 4 + h > window.innerHeight && pos.top - 4 - h >= 0;
  list.style.top = `${Math.round((above ? pos.top - h - 4 : pos.bottom + 4) - r.top)}px`;
  list.style.left = `${Math.round(Math.max(0, Math.min(pos.left - r.left - 8, r.width - list.offsetWidth)))}px`;
}

/** 助理放進來的文字：淡綠色底標出來（跟著編輯移動），看得出哪些是新加的、還沒儲存。 */
const setAdded = StateEffect.define<{ from: number; to: number }>();
const addedMark = Decoration.mark({ class: "cm-answer-added" });
const addedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setAdded)) next = e.value.from < e.value.to ? Decoration.set([addedMark.range(e.value.from, e.value.to)]) : Decoration.none;
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** 把 `from`～`to` 標成助理放進來的（之前標的換掉），捲到看得到。 */
export function markAdded(field: TextField, from: number, to: number): void {
  const view = field.view;
  // 第一次用：先把標記的欄位加進這個編輯器（同一次加進去的欄位收不到同一次的標記，分兩次）。
  if (!view.state.field(addedField, false)) view.dispatch({ effects: StateEffect.appendConfig.of(addedField) });
  view.dispatch({ effects: [setAdded.of({ from, to }), EditorView.scrollIntoView(to, { y: "nearest" })] });
}
