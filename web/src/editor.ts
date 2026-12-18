import { defaultKeymap, history, historyKeymap, isolateHistory } from "@codemirror/commands";
import { shiftTabKey, tabKey } from "./tab-key.ts";
import { json } from "@codemirror/lang-json";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  HighlightStyle,
  LanguageDescription,
  type LanguageSupport,
  bracketMatching,
  codeFolding,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { type Diagnostic, forceLinting, linter } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Prec, type StateCommand, type StateEffect, type Text } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { SourceError } from "../pkg/md_wasm.js";
import { bracketPairing } from "./brackets.ts";
import type { DocKind } from "./kinds.ts";
import { type Formatter, newRow, nextCell, previousCell } from "./table.ts";
import { formatKeys } from "./commands.ts";
import { currentLang, t } from "./i18n.ts";
import { cjkWords } from "./words.ts";
import { findMarks } from "./ui/find-marks.ts";
import { createFindPanel } from "./ui/find-panel.ts";

/** 顏色全部走 CSS 變數，深淺色主題只要在 styles.css 切換變數即可。 */
export const syntaxColors = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "700", color: "var(--syn-heading)" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--syn-link)" },
  { tag: tags.monospace, color: "var(--syn-code)" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.quote], color: "var(--syn-meta)" },
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--syn-keyword)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--syn-string)" },
  { tag: [tags.number, tags.bool, tags.atom, tags.null], color: "var(--syn-number)" },
  { tag: tags.propertyName, color: "var(--syn-function)" },
  { tag: tags.comment, color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.typeName, tags.className], color: "var(--syn-function)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--fg)", backgroundColor: "var(--bg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--editor-font-size)",
    lineHeight: "1.75",
    // 原始碼要顯示真正的字元，不要把 `|-`、`->` 之類合成連字。
    fontVariantLigatures: "none",
    fontFeatureSettings: '"liga" 0, "calt" 0',
  },
  ".cm-content": { padding: "20px 0 40vh", caretColor: "var(--accent)" },
  ".cm-line": { padding: "0 20px" },
  // 行號：數字小一點靠右、等寬；目前這一行的行號用內文的顏色、底色和目前這一行接在一起。
  // 打開行號時和內容之間的分隔線在 styles.css（只有摺疊的箭頭時不畫）。
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--subtle)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "2ch", padding: "0 3px 0 4px", fontSize: "0.85em", fontVariantNumeric: "tabular-nums" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)", color: "var(--fg)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--selection) !important",
  },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  ".cm-placeholder": { color: "var(--subtle)" },
  ".cm-panels": { backgroundColor: "var(--surface)", color: "var(--fg)", borderColor: "var(--border)" },
  ".cm-tooltip": { backgroundColor: "var(--surface-raised)", color: "var(--fg)", border: "1px solid var(--border)", borderRadius: "8px" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--danger)" },
});

export interface EditorOptions {
  lineNumbers: boolean;
  autoPairBrackets: boolean;
  /** 表格排版器；不需要自動對齊時傳入原樣回傳的函式。 */
  formatTable: Formatter;
  /** 即時預覽（只用在 Markdown）。 */
  livePreview?: boolean;
  /** 即時預覽的擴充（由呼叫端建立，需要圖片網址、表格轉換等）。 */
  live?: Extension;
  /** Markdown 專用的擴充（例如選取文字時浮出的格式按鈕）。 */
  markdownTools?: Extension;
  /** 純文字與程式碼檔案用的擴充（例如選取文字時浮出的助理、AI 協作按鈕）。 */
  textTools?: Extension;
  /** 其他擴充（例如差異檢視）。 */
  extra?: Extension[];
}

export interface EditorHandlers {
  /** 內容改變時（傳 CodeMirror 的文件物件，需要字串時再轉，免得每次按鍵都把整份文件轉成字串）。 */
  onChange(doc: Text, view: EditorView): void;
  onSelection(view: EditorView): void;
  onScroll(topLine: number, view: EditorView): void;
  /** JSON 解析錯誤，用於編輯器內的紅色底線提示。 */
  getError(view: EditorView): SourceError | null;
}

function placeholderText(kind: DocKind): string {
  switch (kind) {
    case "markdown":
      return t("開始寫 Markdown…（輸入 / 插入表格、圖片等；按 {keys} 開啟指令面板）", { keys: formatKeys("Mod-Shift-p") });
    case "text":
      return t("開始輸入純文字…");
    case "json":
      return t('貼上或輸入 JSON，例如 {"name": "值"}');
  }
}

/** CodeMirror 內建介面（尋找與取代列、跳到行、摺疊）的中文字串；選項的名稱和自己的尋找列（find-panel.ts）、資料夾搜尋一樣；英文介面直接用 CodeMirror 內建的英文。 */
const PHRASES = {
  Find: "尋找", // i18n-ignore
  Replace: "取代", // i18n-ignore
  next: "下一個", // i18n-ignore
  previous: "上一個", // i18n-ignore
  all: "全選", // i18n-ignore
  "match case": "區分大小寫", // i18n-ignore
  regexp: "使用正規表示式", // i18n-ignore
  "by word": "全字拼寫須相符", // i18n-ignore
  replace: "取代", // i18n-ignore
  "replace all": "全部取代", // i18n-ignore
  close: "關閉", // i18n-ignore
  "current match": "目前的符合項目", // i18n-ignore
  "replaced $ matches": "已取代 $ 處", // i18n-ignore
  "replaced match on line $": "已取代第 $ 行的符合項目", // i18n-ignore
  "on line": "在第", // i18n-ignore
  "Go to line": "跳到第幾行", // i18n-ignore
  go: "前往", // i18n-ignore
  "Selection deleted": "已刪除選取範圍", // i18n-ignore
  "Control character": "控制字元", // i18n-ignore
  "folded code": "摺疊的內容", // i18n-ignore
  unfold: "展開", // i18n-ignore
  "Fold line": "摺疊", // i18n-ignore
  "Unfold line": "展開", // i18n-ignore
  "Folded lines": "已摺疊", // i18n-ignore
  "Unfolded lines": "已展開", // i18n-ignore
  Completions: "自動完成", // i18n-ignore
  to: "到", // i18n-ignore
};

export class Editor {
  readonly view: EditorView;
  #language = new Compartment();
  #gutter = new Compartment();
  #extensions: Extension[];
  #handlers: EditorHandlers;
  #kind: DocKind;
  #options: EditorOptions;
  /** 目前文件的檔名；純文字類型依副檔名替程式碼、YAML、HTML 等上色。 */
  #fileName = "";
  /** 依檔名載入好的語法（`null` 表示這個檔名沒有對應的語法）。 */
  #syntax: LanguageSupport | null = null;
  /** 使用者選的語言（見 setLanguage）；`null` 是依副檔名。 */
  #languageOverride: string | null = null;
  /** 目前上色用的語言名稱。 */
  #syntaxName: string | null = null;
  /** 每次換語言加一，比較晚載入完成的舊語言不套用。 */
  #syntaxSeq = 0;

  /**
   * `share`：和另一個編輯器共用擴充（並排編輯的兩個編輯器）。同一份文件的狀態（內容、游標、復原紀錄）
   * 才能在兩個編輯器之間搬來搬去；事件處理也共用，靠傳進去的 view 分辨是哪一個。
   */
  constructor(parent: HTMLElement, doc: string, kind: DocKind, handlers: EditorHandlers, options: EditorOptions, share?: Editor) {
    this.#handlers = handlers;
    this.#kind = kind;
    this.#options = { ...options };
    if (share) {
      this.#language = share.#language;
      this.#gutter = share.#gutter;
      this.#extensions = share.#extensions;
      this.view = new EditorView({ parent, state: this.#createState(doc) });
      this.#watchScroll(handlers);
      return;
    }
    this.#extensions = [
      this.#gutter.of(this.#gutterFor(options)),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ createPanel: createFindPanel, literal: true }),
      findMarks,
      EditorView.lineWrapping,
      EditorState.phrases.of(currentLang() === "en" ? {} : PHRASES),
      EditorView.contentAttributes.of({ "aria-label": t("文件內容"), spellcheck: "false" }),
      cjkWords(),
      folding(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, { key: "Tab", run: tabKey, shift: shiftTabKey }]),
      syntaxHighlighting(syntaxColors),
      theme,
      this.#language.of(this.#languageFor(kind)),
      ...(options.extra ?? []),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) handlers.onChange(u.state.doc, u.view);
        if (u.docChanged || u.selectionSet) handlers.onSelection(u.view);
      }),
    ];
    this.view = new EditorView({ parent, state: this.#createState(doc) });
    this.#watchScroll(handlers);
  }

  #watchScroll(handlers: EditorHandlers): void {
    const scroller = this.view.scrollDOM;
    scroller.addEventListener(
      "scroll",
      () => {
        const block = this.view.lineBlockAtHeight(scroller.scrollTop - this.view.documentPadding.top);
        handlers.onScroll(this.view.state.doc.lineAt(block.from).number, this.view);
      },
      { passive: true },
    );
  }

  get kind(): DocKind {
    return this.#kind;
  }

  get text(): string {
    return this.view.state.doc.toString();
  }

  #createState(doc: string): EditorState {
    return EditorState.create({ doc, extensions: this.#extensions });
  }

  /**
   * 行號、語言的設定物件留著重複用（設定、語法上色換了才重做）：切換分頁換回留著的 state 時，
   * 設定一樣就不用重新套用（重新套用會整份重新解析語法、重畫即時預覽，長文件切換時卡一下）。
   */
  #extCache = new Map<string, Extension>();
  /** 離開某份狀態時的捲動位置，換回來時直接用（狀態不再用到就跟著被回收）。 */
  #snapshots = new WeakMap<EditorState, { effect: StateEffect<unknown>; top: number }>();

  #cached(key: string, make: () => Extension): Extension {
    let ext = this.#extCache.get(key);
    if (!ext) this.#extCache.set(key, (ext = make()));
    return ext;
  }

  #gutterFor(options: EditorOptions): Extension {
    // 即時預覽像在看文件，不顯示行號。
    const live = options.livePreview && this.#kind === "markdown";
    const on = !!options.lineNumbers && !live;
    return this.#cached(`gutter:${on}`, () => (on ? [lineNumbers(), highlightActiveLineGutter()] : []));
  }

  #languageFor(kind: DocKind): Extension {
    return this.#cached(`language:${kind}`, () => this.#makeLanguage(kind));
  }

  #makeLanguage(kind: DocKind): Extension {
    const common = placeholder(placeholderText(kind));
    const brackets = this.#options.autoPairBrackets ? bracketPairing() : [];
    switch (kind) {
      case "markdown": {
        const fmt = (b: string) => this.#options.formatTable(b);
        const composing = () => this.view.composing;
        return [
          common,
          brackets,
          this.#options.livePreview ? (this.#options.live ?? []) : [],
          this.#options.markdownTools ?? [],
          // 表格按鍵優先於縮排與清單延續；不在表格中時會交給下一個處理者。
          Prec.high(
            keymap.of([
              { key: "Tab", run: nextCell(fmt, composing) },
              { key: "Shift-Tab", run: previousCell(fmt, composing) },
              { key: "Enter", run: newRow(fmt, composing) },
            ]),
          ),
          // 選取文字後貼上網址變成連結由 app/paste-link.ts 處理（程式碼裡不轉）；內建的那個連程式碼區塊也會轉，關掉。
          markdown({ base: markdownLanguage, codeLanguages: languages, pasteURLAsLink: false }),
        ];
      }
      case "json":
        return [common, json(), linter(() => this.#diagnostics(), { delay: 300 })];
      case "text":
        return [common, brackets, this.#options.textTools ?? [], this.#syntax ?? []];
    }
  }

  /** 套用新的設定（行號、括號配對、表格排版）。 */
  configure(options: Partial<EditorOptions>): void {
    this.#options = { ...this.#options, ...options };
    this.#extCache.clear();
    this.view.dispatch({
      effects: [
        this.#gutter.reconfigure(this.#gutterFor(this.#options)),
        this.#language.reconfigure(this.#languageFor(this.#kind)),
      ],
    });
  }

  #diagnostics(): Diagnostic[] {
    const err = this.#handlers.getError(this.view);
    if (!err) return [];
    const doc = this.view.state.doc;
    const line = doc.line(Math.min(Math.max(err.line, 1), doc.lines));
    const from = Math.min(line.from + Math.max(err.column - 1, 0), line.to);
    return [{ from, to: Math.min(from + 1, line.to), severity: "error", message: err.message }];
  }

  /** 切換文件類型（語法上色、提示等）。 */
  setKind(kind: DocKind): void {
    this.#kind = kind;
    this.view.dispatch({
      effects: [
        this.#gutter.reconfigure(this.#gutterFor(this.#options)),
        this.#language.reconfigure(this.#languageFor(kind)),
      ],
    });
  }

  /** 告訴編輯器目前文件的檔名：純文字類型會依副檔名載入對應的語法上色（例如 .py、.yaml、.html）。 */
  setFileName(name: string): void {
    if (name === this.#fileName) return;
    this.#fileName = name;
    if (this.#languageOverride === null) this.#loadSyntax();
  }

  /**
   * 使用者在狀態列選的語言（app/doc-language.ts）：`null` 是依副檔名，`""` 是純文字（不上色），
   * 其他是 @codemirror/language-data 的語言名稱（例如 "YAML"、"Python"）。
   */
  setLanguage(name: string | null): void {
    if (name === this.#languageOverride) return;
    this.#languageOverride = name;
    this.#loadSyntax();
  }

  /** 純文字目前用哪個語言上色（依副檔名或使用者選的）；不上色時是 `null`。 */
  get languageName(): string | null {
    return this.#syntaxName;
  }

  #loadSyntax(): void {
    const name = this.#languageOverride;
    const description =
      name === null ? LanguageDescription.matchFilename(languages, this.#fileName) : name ? LanguageDescription.matchLanguageName(languages, name, false) : null;
    this.#syntaxName = description?.name ?? null;
    const had = this.#syntax !== null;
    this.#syntax = null;
    this.#extCache.delete("language:text");
    // 這個方法可能在編輯器更新的過程中被呼叫，所以稍後再套用。
    if (had) queueMicrotask(() => this.#applySyntax());
    if (!description) return;
    const token = ++this.#syntaxSeq;
    description
      .load()
      .then((support) => {
        // 載入期間可能已經換了檔案或語言。
        if (token !== this.#syntaxSeq) return;
        this.#syntax = support;
        this.#extCache.delete("language:text");
        this.#applySyntax();
      })
      .catch(console.error);
  }

  #applySyntax(): void {
    if (this.#kind === "text") this.view.dispatch({ effects: this.#language.reconfigure(this.#languageFor("text")) });
  }

  /** 重新檢查錯誤（JSON 解析結果更新後呼叫）。 */
  relint(): void {
    if (this.#kind === "json") forceLinting(this.view);
  }

  /** 換成另一份文件，並清空復原紀錄（開新檔時不該能復原到上一個檔案）。 */
  load(doc: string, kind: DocKind): void {
    this.#kind = kind;
    this.view.setState(this.#createState(doc));
    // 新的 state 會用建立編輯器時的初始設定，所以要重新套用目前的設定。
    this.view.dispatch({
      effects: [
        this.#gutter.reconfigure(this.#gutterFor(this.#options)),
        this.#language.reconfigure(this.#languageFor(kind)),
      ],
    });
    this.view.scrollDOM.scrollTop = 0;
    this.#handlers.onSelection(this.view);
  }

  /** 目前的完整狀態（內容、游標、復原紀錄），切換分頁時保存。 */
  get state(): EditorState {
    return this.view.state;
  }

  /** 換回先前保存的狀態，並套用目前的設定（保存後設定可能已經改過）。 */
  restore(state: EditorState, kind: DocKind, scrollTop = 0): void {
    this.#kind = kind;
    const leaving = this.view.state;
    if (leaving !== state) {
      this.#snapshots.set(leaving, { effect: this.view.scrollSnapshot(), top: this.view.scrollDOM.scrollTop });
    }
    this.view.setState(state);
    // 留著的 state 用的設定和現在一樣（多半如此）：不用重新套用。
    const gutter = this.#gutterFor(this.#options);
    const language = this.#languageFor(kind);
    if (this.#gutter.get(state) !== gutter || this.#language.get(state) !== language) {
      this.view.dispatch({ effects: [this.#gutter.reconfigure(gutter), this.#language.reconfigure(language)] });
    }
    // 同一個編輯器先前離開這份狀態時記下的位置：交給 CodeMirror 第一次量版面時就捲到那裡，
    // 不用先畫出頂端再捲過去重畫一次（長文件切換分頁時明顯比較快）。
    const snap = this.#snapshots.get(state);
    if (snap && Math.abs(snap.top - scrollTop) < 1) this.view.dispatch({ effects: snap.effect });
    else requestAnimationFrame(() => (this.view.scrollDOM.scrollTop = scrollTop));
    this.#handlers.onSelection(this.view);
  }

  /** 把游標移到指定行（與欄）並捲到畫面上方。 */
  reveal(line: number, column = 1): void {
    const doc = this.view.state.doc;
    const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
    const pos = Math.min(l.from + column - 1, l.to);
    this.view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }),
    });
    this.view.focus();
  }

  /**
   * 換掉整份內容（可復原）。只替換有差異的中間段落，游標和捲動位置才不會跳走。
   * `isolate` 為 true 時自成一個復原步驟，不會和前後的輸入合併。
   */
  replaceAll(text: string, { userEvent = "input.format", isolate = false } = {}): void {
    const old = this.view.state.doc.toString();
    const max = Math.min(old.length, text.length);
    let start = 0;
    while (start < max && old.charCodeAt(start) === text.charCodeAt(start)) start++;
    let end = 0;
    while (end < max - start && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
    if (start === old.length && old.length === text.length) return;
    this.view.dispatch({
      changes: { from: start, to: old.length - end, insert: text.slice(start, text.length - end) },
      userEvent,
      annotations: isolate ? isolateHistory.of("full") : undefined,
    });
  }

  /** 對編輯器執行一個 StateCommand，並把焦點拉回編輯器。 */
  exec(cmd: StateCommand): void {
    cmd({ state: this.view.state, dispatch: (tr) => this.view.dispatch(tr) });
    this.view.focus();
  }
}

/** 游標位置與選取字數，給狀態列使用。 */
export function cursorInfo(view: EditorView): { line: number; column: number; selected: number } {
  const sel = view.state.selection.main;
  const line = view.state.doc.lineAt(sel.head);
  let selected = 0;
  for (const r of view.state.selection.ranges) {
    // 依字元（不是 UTF-16 單位）計算；不展開成陣列，全選大文件時才不會配置大量記憶體。
    const text = view.state.sliceDoc(r.from, r.to);
    let n = text.length;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) n--;
    }
    selected += n;
  }
  // 欄位以字元（code point）計算；長行也不必為了數字切出新陣列。
  let column = 1;
  for (let i = 0, end = sel.head - line.from; i < end; i++) {
    const c = line.text.charCodeAt(i);
    if (!(c >= 0xdc00 && c <= 0xdfff)) column++;
  }
  return { line: line.number, column, selected };
}

/**
 * 摺疊：標題左邊的箭頭可以收起整個章節（到下一個同級或更高的標題為止），程式碼區塊、清單、JSON 也能摺疊。
 * 箭頭平常隱藏，滑鼠移到左邊才出現；摺起來的地方顯示「⋯」，點一下展開。
 * 快速鍵：Ctrl+Shift+[ 摺疊、Ctrl+Shift+] 展開、Ctrl+Alt+[ 全部摺疊、Ctrl+Alt+] 全部展開。
 */
function folding(): Extension {
  return [
    codeFolding({
      placeholderDOM(_view, onclick) {
        const el = document.createElement("span");
        el.className = "cm-foldPlaceholder";
        el.textContent = "⋯";
        el.title = t("已摺疊，按一下展開");
        el.setAttribute("aria-label", t("已摺疊的內容，按一下展開"));
        el.onclick = onclick;
        return el;
      },
    }),
    foldGutter({
      markerDOM(open) {
        const el = document.createElement("span");
        el.className = `cm-fold-marker${open ? "" : " folded"}`;
        el.textContent = "›";
        el.title = open ? t("摺疊這個章節") : t("展開");
        return el;
      },
    }),
  ];
}

