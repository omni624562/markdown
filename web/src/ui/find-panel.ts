/**
 * 編輯器的「尋找與取代」列（取代 CodeMirror 內建的版面）：選項與按鈕改成圖示，
 * 說明與快速鍵放在滑鼠提示；顯示「第幾個／共幾個」。
 *
 * 搜尋框內：Enter 下一個、Shift+Enter 上一個、Alt+Enter 選取全部；
 * 取代框內：Enter 取代、Ctrl+Alt+Enter 全部取代；Alt+C／W／R／E 切換大小寫、全字、正規表示式、延伸模式。
 *
 * - 延伸模式：搜尋與取代的文字裡 `\n` 是換行、`\t` 是 Tab、`\r` 是歸位、`\\` 是反斜線（和 Notepad++ 一樣）；
 *   沒開時照字面找。正規表示式本來就認得這些寫法。
 * - 「在所有分頁全部取代」：開著的每一個分頁都全部取代（由 app 登記怎麼做，見 `setReplaceInTabs`）。
 */
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  selectMatches,
  setSearchQuery,
} from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import { type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from "@codemirror/view";
import { formatKeys } from "../commands.ts";
import { t } from "../i18n.ts";
import { icon } from "./icons.ts";

/** 最多算到幾個符合項目（再多就顯示「1000+」）。 */
const COUNT_LIMIT = 1000;

export interface MatchCount {
  /** 目前選取範圍是第幾個符合項目（從 1 開始）；不在任何一個上面時是 0。 */
  current: number;
  total: number;
  /** 超過上限，沒有算完。 */
  more: boolean;
}

/** 算出符合項目的數量，以及目前的選取範圍是第幾個。 */
export function countMatches(state: EditorState, query: SearchQuery, limit = COUNT_LIMIT): MatchCount {
  const result: MatchCount = { current: 0, total: 0, more: false };
  if (!query.search || !query.valid) return result;
  const { from, to } = state.selection.main;
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    if (result.total >= limit) {
      result.more = true;
      break;
    }
    result.total++;
    if (next.value.from === from && next.value.to === to) result.current = result.total;
  }
  return result;
}

/** 「3／12」「12 個結果」「沒有結果」。 */
export function countLabel(c: MatchCount, valid = true): string {
  if (!valid) return t("格式錯誤");
  if (!c.total) return t("沒有結果");
  const total = c.more ? `${c.total}+` : String(c.total);
  return c.current ? t("{current}／{total}", { current: c.current, total }) : t("{n} 個結果", { n: total });
}

type Option = "caseSensitive" | "wholeWord" | "regexp" | "extended";

const OPTIONS: { key: Option; icon: string; label: string; code: string }[] = [
  { key: "caseSensitive", icon: "case-sensitive", label: t("區分大小寫"), code: "KeyC" },
  { key: "wholeWord", icon: "whole-word", label: t("全字拼寫須相符"), code: "KeyW" },
  { key: "regexp", icon: "regex", label: t("使用正規表示式"), code: "KeyR" },
  { key: "extended", icon: "corner-down-left", label: t("延伸模式（\\n 換行、\\t Tab）"), code: "KeyE" },
];

/** 在所有分頁全部取代（app 登記；沒登記時不顯示按鈕）。 */
let replaceInTabs: ((view: EditorView, query: SearchQuery) => void) | null = null;

export function setReplaceInTabs(run: (view: EditorView, query: SearchQuery) => void): void {
  replaceInTabs = run;
}

/** 照搜尋條件把取代的文字換成要插入的內容：延伸模式、正規表示式時認得 `\n` 等；正規表示式的 `$1`、`$&`。 */
export function replacementFor(query: SearchQuery, match: RegExpExecArray | null): string {
  const text = query.literal ? query.replace : query.replace.replace(/\\([nrt\\])/g, (_, ch: string) => (ch === "n" ? "\n" : ch === "r" ? "\r" : ch === "t" ? "\t" : "\\"));
  if (!query.regexp || !match) return text;
  return text.replace(/\$([$&]|\d+)/g, (m, i: string) => {
    if (i === "&") return match[0];
    if (i === "$") return "$";
    for (let l = i.length; l > 0; l--) {
      const n = +i.slice(0, l);
      if (n > 0 && n < match.length) return (match[n] ?? "") + i.slice(l);
    }
    return m;
  });
}

/** 一份文件全部取代的變更（位置都是原本文件的，一次套用）。 */
export function replaceChanges(state: EditorState, query: SearchQuery): { from: number; to: number; insert: string }[] {
  const out: { from: number; to: number; insert: string }[] = [];
  if (!query.search || !query.valid) return out;
  const cursor = query.getCursor(state) as Iterator<{ from: number; to: number; match?: RegExpExecArray }>;
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    const { from, to, match } = next.value;
    out.push({ from, to, insert: replacementFor(query, match ?? null) });
  }
  return out;
}

function tip(label: string, keys?: string): string {
  return keys ? t("{label}（{keys}）", { label, keys: formatKeys(keys) }) : label;
}

function iconButton(name: string, iconName: string, label: string, keys: string | undefined, run: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.name = name;
  b.className = "find-btn";
  b.title = tip(label, keys);
  b.setAttribute("aria-label", label);
  b.append(icon(iconName));
  // 按鈕不搶走焦點，搜尋框裡的游標位置保持不動。
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", run);
  return b;
}

/** 圖示按鈕改成寫字的（提示只留快速鍵，系統會藏掉和文字重複的提示）。 */
function textButton(b: HTMLButtonElement): HTMLButtonElement {
  b.classList.add("find-text-btn");
  b.replaceChildren(b.getAttribute("aria-label") ?? "");
  return b;
}

class FindPanel implements Panel {
  dom: HTMLElement;
  #view: EditorView;
  #query: SearchQuery;
  #search: HTMLInputElement;
  #replace: HTMLInputElement;
  #toggles = new Map<Option, HTMLButtonElement>();
  #count: HTMLElement;
  /** 剛全部取代完的說明（「已取代 3 處」）與當時找的字。 */
  #done = "";
  #doneFor = "";
  #frame = 0;

  constructor(view: EditorView) {
    this.#view = view;
    this.#query = getSearchQuery(view.state);
    const commit = () => this.#commit();

    this.#search = this.#input("search", t("尋找"), commit);
    this.#search.setAttribute("main-field", "true");
    this.#replace = this.#input("replace", t("取代"), commit);

    const findBox = document.createElement("div");
    findBox.className = "find-box";
    findBox.append(this.#search);
    for (const opt of OPTIONS) {
      const b = iconButton(opt.key, opt.icon, opt.label, `Alt-${opt.code.slice(3).toLowerCase()}`, () => this.#toggle(opt.key));
      b.classList.add("find-toggle");
      this.#toggles.set(opt.key, b);
      findBox.append(b);
    }

    this.#count = document.createElement("span");
    this.#count.className = "find-count";
    this.#count.setAttribute("aria-live", "polite");

    const findRow = document.createElement("div");
    findRow.className = "find-row";
    findRow.append(
      findBox,
      this.#count,
      iconButton("prev", "arrow-up", t("上一個"), "Shift-Enter", () => findPrevious(view)),
      iconButton("next", "arrow-down", t("下一個"), "Enter", () => findNext(view)),
      iconButton("select", "text-cursor-input", t("選取所有符合項目"), "Alt-Enter", () => selectMatches(view)),
      iconButton("close", "x", t("關閉"), "Esc", () => closeSearchPanel(view)),
    );
    this.dom = document.createElement("div");
    this.dom.className = "cm-search find-panel";
    this.dom.append(findRow);

    if (!view.state.readOnly) {
      const replaceBox = document.createElement("div");
      replaceBox.className = "find-box";
      replaceBox.append(this.#replace);
      const replaceRow = document.createElement("div");
      replaceRow.className = "find-row";
      replaceRow.append(
        replaceBox,
        // 兩個圖示長得很像：直接寫字。
        textButton(iconButton("replace", "replace", t("取代"), "Enter", () => replaceNext(view))),
        textButton(iconButton("replaceAll", "replace-all", t("全部取代"), "Mod-Alt-Enter", () => this.#replaceAll())),
      );
      if (replaceInTabs) {
        const run = replaceInTabs;
        replaceRow.append(iconButton("replaceInTabs", "files", t("在所有分頁全部取代…"), undefined, () => run(view, this.#query)));
      }
      this.dom.append(replaceRow);
    }
    this.dom.addEventListener("keydown", (e) => this.#keydown(e));
    this.#sync();
  }

  #input(name: string, label: string, commit: () => void): HTMLInputElement {
    const input = document.createElement("input");
    input.className = "cm-textfield";
    input.name = name;
    input.placeholder = label;
    input.setAttribute("aria-label", label);
    input.spellcheck = false;
    input.autocomplete = "off";
    input.addEventListener("input", commit);
    input.addEventListener("change", commit);
    return input;
  }

  #commit(): void {
    const regexp = this.#pressed("regexp");
    const query = new SearchQuery({
      search: this.#search.value,
      replace: this.#replace.value,
      caseSensitive: this.#pressed("caseSensitive"),
      wholeWord: this.#pressed("wholeWord"),
      regexp,
      // 照字面找；延伸模式、正規表示式才認得 \n、\t。
      literal: !regexp && !this.#pressed("extended"),
    });
    // CodeMirror 的 eq 不比較 literal：切換延伸模式也要更新。
    if (query.eq(this.#query) && query.literal === this.#query.literal) return;
    this.#query = query;
    this.#view.dispatch({ effects: setSearchQuery.of(query) });
  }

  #pressed(key: Option): boolean {
    return this.#toggles.get(key)!.getAttribute("aria-pressed") === "true";
  }

  #toggle(key: Option): void {
    const b = this.#toggles.get(key)!;
    b.setAttribute("aria-pressed", String(!this.#pressed(key)));
    this.#commit();
  }

  #keydown(e: KeyboardEvent): void {
    if (e.isComposing || e.keyCode === 229) return; // 注音選字中不要攔截按鍵
    if (runScopeHandlers(this.#view, e, "search-panel")) {
      e.preventDefault();
      return;
    }
    const opt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey ? OPTIONS.find((o) => o.code === e.code) : undefined;
    if (opt) {
      e.preventDefault();
      this.#toggle(opt.key);
      return;
    }
    if (e.key !== "Enter") return;
    if (e.target === this.#search) {
      e.preventDefault();
      if (e.altKey) selectMatches(this.#view);
      else (e.shiftKey ? findPrevious : findNext)(this.#view);
    } else if (e.target === this.#replace) {
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && e.altKey) this.#replaceAll();
      else replaceNext(this.#view);
    }
  }

  /** 把目前的搜尋條件寫回輸入框與切換鈕（例如從選取的文字開啟搜尋列）。 */
  #sync(): void {
    const q = this.#query;
    if (this.#search.value !== q.search) this.#search.value = q.search;
    if (this.#replace.value !== q.replace) this.#replace.value = q.replace;
    for (const opt of OPTIONS) {
      // 正規表示式時 literal 一定是 false，看不出延伸模式有沒有開：維持原本的樣子。
      if (opt.key === "extended" && q.regexp) continue;
      this.#toggles.get(opt.key)!.setAttribute("aria-pressed", String(opt.key === "extended" ? !q.literal : q[opt.key]));
    }
    this.#recount();
  }

  /** 全部取代，並記下取代了幾處（顯示在結果數的位置）。 */
  #replaceAll(): void {
    const q = this.#query;
    const found = q.search && q.valid ? countMatches(this.#view.state, q) : null;
    if (!found?.total || !replaceAll(this.#view)) return;
    this.#done = t("已取代 {n} 處", { n: found.more ? `${found.total}+` : String(found.total) });
    this.#doneFor = q.search;
    this.#recount();
  }

  #recount(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => {
      const q = this.#query;
      const found = q.search ? countMatches(this.#view.state, q) : null;
      // 剛全部取代完：寫取代了幾處，不是紅色的「沒有結果」。找的字改了、又找得到時就照平常顯示。
      if (found?.total || this.#doneFor !== q.search) this.#done = "";
      const label = this.#done || (found ? countLabel(found, q.valid) : "");
      this.#count.textContent = label;
      this.#count.classList.toggle("find-none", label === t("沒有結果") || label === t("格式錯誤"));
      this.#search.classList.toggle("find-invalid", !!q.search && !q.valid);
    });
  }

  update(u: ViewUpdate): void {
    let changed = u.docChanged || u.selectionSet;
    for (const tr of u.transactions) {
      for (const effect of tr.effects) {
        if (!effect.is(setSearchQuery)) continue;
        changed = true;
        // 從別的地方改了搜尋條件（例如選取文字後按 Ctrl+F）：更新輸入框。
        if (!effect.value.eq(this.#query) || effect.value.literal !== this.#query.literal) {
          this.#query = effect.value;
          this.#sync();
        }
      }
    }
    if (changed) this.#recount();
  }

  mount(): void {
    this.#search.select();
  }

  destroy(): void {
    cancelAnimationFrame(this.#frame);
  }
}

export function createFindPanel(view: EditorView): Panel {
  return new FindPanel(view);
}
