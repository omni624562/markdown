import { type DocKind, type RenderResult, render, renderDocument } from "../pkg/md_wasm.js";
export { bigCodeBlock } from "./preview-diff.ts";
import { diffRange, lineDelta, partKey, partSourcepos, shiftSourcepos, splitTopLevel, stripSourcepos } from "./preview-diff.ts";
import { logError } from "./error-log.ts";

/** 預覽的外掛出錯：內容照常顯示，錯誤記進錯誤紀錄（「說明：複製錯誤紀錄」看得到）。 */
function previewError(plugin: string, e: unknown): void {
  console.error(`[${plugin}]`, e);
  logError(`preview:${plugin}`, e);
}

/** 可以查詢元素的範圍：整個 DOM 節點，或這次新加入的段落（`Scope`）。 */
export interface Queryable {
  querySelectorAll<E extends Element = Element>(selector: string): Iterable<E>;
}

/**
 * 這次更新新放進預覽的頂層元素。外掛只處理這些（沒改動的段落保留上次處理好的結果）；
 * 查詢時也會比對元素本身。
 */
export class Scope {
  readonly elements: readonly Element[];

  constructor(elements: readonly Element[]) {
    this.elements = elements;
  }

  querySelectorAll<E extends Element = Element>(selector: string): E[] {
    const out: E[] = [];
    for (const el of this.elements) {
      if (el.matches(selector)) out.push(el as E);
      out.push(...el.querySelectorAll<E>(selector));
    }
    return out;
  }

  querySelector<E extends Element = Element>(selector: string): E | null {
    for (const el of this.elements) {
      if (el.matches(selector)) return el as E;
      const found = el.querySelector<E>(selector);
      if (found) return found;
    }
    return null;
  }
}

/**
 * 預覽外掛：在 Rust 產生 HTML 之後，對 DOM 做額外處理。
 * 程式碼語法上色、數學公式（KaTeX）、圖表（Mermaid）等 JS 生態系的套件都從這裡接進來。
 */
/** 匯出的選項。`page`：要印在紙上（PDF）時，一頁放得下多大的內容（px）。 */
export interface ExportOptions {
  page?: { width: number; height: number };
}

export interface PreviewPlugin {
  name: string;
  /** `root` 是整個預覽；`scope` 是這次新加入的段落（只需要處理這些）。 */
  apply(root: HTMLElement, scope: Scope): void | Promise<void>;
  /** 放進畫面之前處理（這時圖片還沒開始載入），例如換掉圖片網址。 */
  prepare?(content: DocumentFragment): void;
  /** 匯出 HTML 時對文件內容做的處理（例如把公式換成 MathML、流程圖換成 SVG）。 */
  exportTransform?(root: HTMLElement, options?: ExportOptions): void | Promise<void>;
}

/** 頂層節點的比對鍵：內容（不含行號）相同就視為同一段。和 `partKey` 用不同的寫法（不能混用）。 */
function nodeKey(node: Node): string {
  if (node instanceof Element) return `dom\u0000${stripSourcepos(node.outerHTML)}`;
  return `${node.nodeName}\u0000${node.textContent ?? ""}`;
}

/** 留著畫面的文件數（畫面佔記憶體）。 */
const SAVED_DOCS = 8;

/**
 * 切換文件時整個預覽元素留在畫面上（藏起來、排好的版面保留著），切回來只要顯示，不用重新排版。
 * 長文件並排顯示時，把內容拿下來再放回去，瀏覽器每次都要從頭排版一次，切換分頁就會卡一下。
 */
export interface PreviewHost {
  /** 新的空白預覽元素（放在畫面上，等一下顯示）。 */
  create(): HTMLElement;
  /** 藏起來留著（版面保留）。 */
  hide(el: HTMLElement): void;
  /** 換成顯示中的預覽。 */
  show(el: HTMLElement): void;
  /** 不再留著：從畫面上拿掉。 */
  drop(el: HTMLElement): void;
}

type Saved = { nodes: Node[]; el: HTMLElement | null; keys: string[]; pos: (string | null)[]; last: RenderResult | null; text: string | null; kind: DocKind | null; stale: boolean };

export class Preview {
  #root: HTMLElement;
  #plugins: PreviewPlugin[];
  #last: RenderResult | null = null;
  /** `#last` 是哪一段文字、哪一種文件算出來的（一樣的話不用再解析一次，見 `update`）。 */
  #lastText: string | null = null;
  #lastKind: DocKind | null = null;
  #stale = false;
  /** 畫面上每個頂層節點的比對鍵與行號（和 `#root.childNodes` 一一對應）；null 代表下次整個重建。 */
  #keys: string[] | null = null;
  /**
   * 上次更新完畫面上的頂層節點（外掛處理之後）。比對前先確認畫面還是這些節點：別人重新排過內容
   * （例如工作項目檢視把段落收進可以收合的區塊）時，數量剛好一樣也不能照位置比對，要整個重建。
   */
  #nodes: Node[] = [];
  #pos: (string | null)[] = [];
  /**
   * 切換文件時留下的畫面（每份文件一份）：切回來直接換上，再照常比對，只更新改過的段落，
   * 不用整份重新解析、重畫流程圖（長文件並排顯示時切換分頁才不會卡）。設定或主題改了就全部丟掉。
   */
  #saved = new Map<string, Saved>();
  /** 每份文件上次解析的結果（大綱、統計），切換分頁回來時文字沒變就直接用。 */
  #results = new Map<string, { last: RenderResult; text: string | null; kind: DocKind | null }>();
  #host: PreviewHost | null;

  constructor(root: HTMLElement, plugins: PreviewPlugin[] = [], host: PreviewHost | null = null) {
    this.#root = root;
    this.#plugins = plugins;
    this.#host = host;
  }

  /** 顯示中的預覽元素（有 `PreviewHost` 時切換文件會換成別的元素）。 */
  get root(): HTMLElement {
    return this.#root;
  }

  /** 上次渲染的結果（大綱、統計、錯誤）；`html` 一律是空字串，需要 HTML 請自己呼叫 `render`。 */
  get result(): RenderResult | null {
    return this.#last;
  }

  /** 上次只更新了大綱與統計，畫面上的預覽還是舊的。 */
  get stale(): boolean {
    return this.#stale;
  }

  /**
   * 重新渲染預覽。Rust 端已移除原始 HTML 與危險連結，可以直接放進 DOM。
   * 文件有語法錯誤時保留上一次成功的畫面，避免輸入到一半整個預覽消失。
   */
  update(text: string, kind: DocKind, skipHtml = false): RenderResult {
    // 文字沒變（例如切換分頁回來、換檢視模式）：上次的結果還能用，不用整份重新解析。
    // 要畫預覽時，畫面也要還是上次畫的那一份（沒被重建要求、沒被別人換掉）。
    const same = this.#last && text === this.#lastText && kind === this.#lastKind;
    if (same && (skipHtml || (!this.#stale && this.#keys && this.#untouched([...this.#root.childNodes])))) return this.#last!;
    this.#lastText = text;
    this.#lastKind = kind;
    if (skipHtml) {
      // 預覽沒有顯示：只算大綱、統計與錯誤，不產生 HTML 也不動畫面（大文件每次按鍵可以省下幾十毫秒）。
      const result = render(text, { kind, skipHtml: true });
      this.#last = result;
      this.#stale = true;
      return result;
    }
    const result = render(text, { kind, sourcepos: true });
    // 留著的結果不含 HTML：大文件的 HTML 字串可能好幾 MB，畫面上已經有一份了。
    this.#last = { ...result, html: "" };
    this.#stale = false;
    if (result.error) return result;

    const parts = splitTopLevel(result.html);
    const added = (parts && this.#patchParts(parts)) ?? this.#patch(this.#parse(result.html));
    const scope = new Scope(added.filter((n): n is Element => n instanceof Element));
    for (const plugin of this.#plugins) {
      try {
        const ret = plugin.apply(this.#root, scope);
        if (ret instanceof Promise) ret.catch((e) => previewError(plugin.name, e));
      } catch (e) {
        previewError(plugin.name, e);
      }
    }
    // 外掛應該一對一替換節點；數量對不上就不再比對，下次整個重建。
    if (this.#keys && this.#root.childNodes.length !== this.#keys.length) this.#keys = null;
    this.#nodes = [...this.#root.childNodes];
    return result;
  }

  /**
   * 整份內容是一個很大的程式碼區塊（`bigCodeBlock` 拆出來的）：直接建立元素，不經過 Markdown 轉 HTML、
   * 再解析 HTML（幾 MB 的資料檔光這兩步就要幾百毫秒，而且結果一樣）。`text` 是原本的整份內容，用來判斷下次有沒有變。
   */
  updateCode(text: string, block: { lang: string; body: string }): RenderResult {
    if (this.#last && text === this.#lastText && this.#lastKind === "markdown" && !this.#stale && this.#keys && this.#untouched([...this.#root.childNodes])) return this.#last;
    // 大綱、統計都是空的（沒有標題；資料檔不算字數）。
    const result = { ...render("", { kind: "markdown", skipHtml: true }), html: "" };
    this.#lastText = text;
    this.#lastKind = "markdown";
    this.#last = result;
    this.#stale = false;
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    if (block.lang) code.className = `language-${block.lang}`;
    code.textContent = block.body;
    pre.append(code);
    const content = document.createDocumentFragment();
    content.append(pre);
    for (const plugin of this.#plugins) {
      try {
        plugin.prepare?.(content);
      } catch (e) {
        previewError(plugin.name, e);
      }
    }
    const added = [...content.childNodes];
    this.#root.replaceChildren(...added);
    // 下次換成別的內容時和這一份對不上，整段換掉。
    this.#keys = added.map(() => "direct\u0000");
    this.#pos = added.map(() => null);
    const scope = new Scope(added.filter((n): n is Element => n instanceof Element));
    for (const plugin of this.#plugins) {
      try {
        const ret = plugin.apply(this.#root, scope);
        if (ret instanceof Promise) ret.catch((e) => previewError(plugin.name, e));
      } catch (e) {
        previewError(plugin.name, e);
      }
    }
    if (this.#root.childNodes.length !== this.#keys.length) this.#keys = null;
    this.#nodes = [...this.#root.childNodes];
    return result;
  }

  /**
   * 解析 HTML：先在 <template> 裡解析（不會載入圖片），讓外掛有機會在發出任何連線前換掉網址。
   */
  #parse(html: string): Node[] {
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    for (const plugin of this.#plugins) {
      try {
        plugin.prepare?.(tpl.content);
      } catch (e) {
        previewError(plugin.name, e);
      }
    }
    return [...tpl.content.childNodes];
  }

  /**
   * 和 `#patch` 相同，但用 HTML 字串比對：只有改動的段落才解析成 DOM（大文件每次按鍵不用整份解析、
   * 再把每個段落序列化回字串）。解析出來的節點數和切出來的段落對不上時回傳 null，改用 `#patch`。
   */
  #patchParts(parts: string[]): Node[] | null {
    const keys = parts.map(partKey);
    const pos = parts.map(partSourcepos);
    const old = [...this.#root.childNodes];
    const oldKeys = this.#keys;
    const oldPos = this.#pos;
    const parseExactly = (from: number, to: number): Node[] | null => {
      if (from === to) return [];
      const nodes = this.#parse(parts.slice(from, to).join(""));
      return nodes.length === to - from ? nodes : null;
    };
    if (!oldKeys || oldKeys.length !== old.length || !this.#untouched(old)) {
      const all = parseExactly(0, parts.length);
      if (!all) return null;
      this.#keys = keys;
      this.#pos = pos;
      this.#root.replaceChildren(...all);
      return all;
    }
    const { prefix, suffix } = diffRange(oldKeys, keys);
    const middle = parseExactly(prefix, parts.length - suffix);
    if (!middle) return null;
    const added: Node[] = [];
    // 保留的節點：內容一樣但行號可能移動了（前面增減了行），平移行號；欄位也變了就換成新的。
    const keep = (oldIndex: number, newIndex: number): boolean => {
      const node = old[oldIndex];
      const delta = lineDelta(oldPos[oldIndex], pos[newIndex]);
      if (delta === 0) return true;
      if (delta === null || !(node instanceof Element)) {
        const fresh = parseExactly(newIndex, newIndex + 1);
        if (!fresh) return false;
        node.replaceWith(fresh[0]);
        added.push(fresh[0]);
        return true;
      }
      const targets = node.hasAttribute("data-sourcepos") ? [node] : [];
      targets.push(...node.querySelectorAll("[data-sourcepos]"));
      for (const el of targets) el.setAttribute("data-sourcepos", shiftSourcepos(el.getAttribute("data-sourcepos")!, delta));
      return true;
    };
    for (let i = 0; i < prefix; i++) if (!keep(i, i)) return this.#rebuild(parts, keys, pos);
    for (let i = 0; i < suffix; i++) {
      if (!keep(old.length - suffix + i, parts.length - suffix + i)) return this.#rebuild(parts, keys, pos);
    }
    this.#keys = keys;
    this.#pos = pos;
    const anchor = suffix ? (this.#root.childNodes[this.#root.childNodes.length - suffix] ?? null) : null;
    for (const node of old.slice(prefix, old.length - suffix)) node.remove();
    for (const node of middle) this.#root.insertBefore(node, anchor);
    return [...added, ...middle];
  }

  /** 畫面上的頂層節點還是上次更新完的那些（沒有被別人換掉、搬走）。 */
  #untouched(old: Node[]): boolean {
    return old.length === this.#nodes.length && old.every((n, i) => n === this.#nodes[i]);
  }

  /** 比對到一半發現對不上：整個重建。 */
  #rebuild(parts: string[], keys: string[], pos: (string | null)[]): Node[] {
    const all = this.#parse(parts.join(""));
    this.#keys = all.length === parts.length ? keys : null;
    this.#pos = pos;
    this.#root.replaceChildren(...all);
    return all;
  }

  /**
   * 把新的頂層節點放進預覽：前後內容沒變的段落保留原本的節點（只更新行號），
   * 只換掉中間有改動的部分。回傳實際放進去的新節點。
   */
  #patch(fresh: Node[]): Node[] {
    const keys = fresh.map(nodeKey);
    const pos = fresh.map((n) => (n instanceof Element ? n.getAttribute("data-sourcepos") : null));
    const old = [...this.#root.childNodes];
    const oldKeys = this.#keys;
    const oldPos = this.#pos;
    this.#keys = keys;
    this.#pos = pos;
    if (!oldKeys || oldKeys.length !== old.length || !this.#untouched(old)) {
      this.#root.replaceChildren(...fresh);
      return fresh;
    }
    const { prefix, suffix } = diffRange(oldKeys, keys);
    const added: Node[] = [];
    // 保留的節點：內容一樣但行號可能移動了（前面增減了行），平移行號；欄位也變了就換成新的。
    const keep = (oldIndex: number, newIndex: number) => {
      const node = old[oldIndex];
      const delta = lineDelta(oldPos[oldIndex], pos[newIndex]);
      if (delta === 0) return;
      if (delta === null || !(node instanceof Element)) {
        node.replaceWith(fresh[newIndex]);
        added.push(fresh[newIndex]);
        return;
      }
      const targets = node.hasAttribute("data-sourcepos") ? [node] : [];
      targets.push(...node.querySelectorAll("[data-sourcepos]"));
      for (const el of targets) el.setAttribute("data-sourcepos", shiftSourcepos(el.getAttribute("data-sourcepos")!, delta));
    };
    for (let i = 0; i < prefix; i++) keep(i, i);
    for (let i = 0; i < suffix; i++) keep(old.length - suffix + i, fresh.length - suffix + i);
    const middle = fresh.slice(prefix, fresh.length - suffix);
    const anchor = suffix ? (this.#root.childNodes[this.#root.childNodes.length - suffix] ?? null) : null;
    for (const node of old.slice(prefix, old.length - suffix)) node.remove();
    for (const node of middle) this.#root.insertBefore(node, anchor);
    return [...added, ...middle];
  }

  /** 產生可單獨開啟的完整 HTML，並讓外掛把公式、流程圖等轉成不需外部資源的形式。 */
  async exportDocument(text: string, kind: DocKind, title: string, options?: ExportOptions): Promise<string> {
    const html = renderDocument(text, { kind, title });
    if (!this.#plugins.some((p) => p.exportTransform)) return html;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const body = doc.querySelector<HTMLElement>("article.markdown-body");
    if (!body) return html;
    for (const plugin of this.#plugins) {
      try {
        await plugin.exportTransform?.(body, options);
      } catch (e) {
        previewError(plugin.name, e);
      }
    }
    return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
  }

  /** 下次更新時整個重建（例如換了主題，流程圖要重畫；沒改動的段落也要重新處理）。 */
  invalidate(): void {
    this.#keys = null;
    this.#dropSaved();
  }

  /** 丟掉留著的畫面（留在畫面上的預覽元素也拿掉）。 */
  #dropSaved(): void {
    for (const saved of this.#saved.values()) if (saved.el) this.#host?.drop(saved.el);
    this.#saved.clear();
  }

  /**
   * 從 `from` 這份文件換到 `to`：留下現在的畫面（之後切回 `from` 時用），換上 `to` 留著的畫面；
   * 沒有留著的就清空，下次更新時整個畫。換上之後照常呼叫 `update`，內容沒變就幾乎不用做事。
   */
  switchDoc(from: string | null, to: string): void {
    // 大綱與統計（解析的結果）另外記著：預覽沒顯示（即時預覽、原始碼）時畫面沒留，切回來也不用重新解析。
    if (from && from !== to && this.#last) {
      this.#results.delete(from);
      this.#results.set(from, { last: this.#last, text: this.#lastText, kind: this.#lastKind });
      if (this.#results.size > SAVED_DOCS) this.#results.delete(this.#results.keys().next().value!);
    }
    const known = this.#results.get(to);
    this.#results.delete(to);
    let leftRoot = false;
    if (from && from !== to && this.#keys && !this.#stale && this.#root.firstChild) {
      const old = this.#saved.get(from);
      if (old?.el) this.#host?.drop(old.el);
      this.#saved.delete(from);
      const host = this.#host;
      if (host) {
        // 整個元素藏起來留著；換上別的元素顯示。
        host.hide(this.#root);
        this.#saved.set(from, { nodes: [], el: this.#root, keys: this.#keys, pos: this.#pos, last: this.#last, text: this.#lastText, kind: this.#lastKind, stale: this.#stale });
        leftRoot = true;
      } else {
        this.#saved.set(from, { nodes: [...this.#root.childNodes], el: null, keys: this.#keys, pos: this.#pos, last: this.#last, text: this.#lastText, kind: this.#lastKind, stale: this.#stale });
      }
      if (this.#saved.size > SAVED_DOCS) {
        const oldest = this.#saved.keys().next().value!;
        const gone = this.#saved.get(oldest)!;
        if (gone.el) this.#host?.drop(gone.el);
        this.#saved.delete(oldest);
      }
    }
    const kept = this.#saved.get(to);
    this.#saved.delete(to);
    if (!kept) {
      if (leftRoot) {
        this.#root = this.#host!.create();
        this.#host!.show(this.#root);
      }
      this.#reset();
      // 畫面是空的（stale），要畫預覽時照常整個畫；只算大綱與統計時用記著的結果。
      if (known) ({ last: this.#last, text: this.#lastText, kind: this.#lastKind } = known);
      return;
    }
    if (kept.el) {
      // 留著的元素：直接顯示（版面還在，不用重新排版）；目前的元素沒有留著就拿掉。
      const old = this.#root;
      this.#root = kept.el;
      this.#host!.show(kept.el);
      if (!leftRoot) this.#host!.drop(old);
    } else {
      this.#root.replaceChildren(...kept.nodes);
    }
    this.#nodes = [...this.#root.childNodes];
    this.#keys = kept.keys;
    this.#pos = kept.pos;
    this.#last = kept.last;
    this.#lastText = kept.text;
    this.#lastKind = kept.kind;
    // 留下時只更新了大綱與統計（預覽沒顯示）：畫面還是舊的，下次要照常比對更新。
    this.#stale = kept.stale;
  }

  /** 換文件時清空，避免錯誤狀態下殘留上一份文件的畫面。 */
  /** 畫面被換掉了（例如切換分頁時換上別的畫面）：忘掉之前畫的，下次整個重畫，不動現在的畫面。 */
  forget(): void {
    this.#last = null;
    this.#stale = true;
    this.#keys = null;
  }

  /** `keepScreen`：只清掉算好的結果，畫面留著（內容區正顯示別的畫面時，例如 Sprint 進度）。 */
  clear(keepScreen = false): void {
    this.#results.clear();
    this.#dropSaved();
    if (keepScreen) this.forget();
    else this.#reset();
  }

  #reset(): void {
    this.#root.replaceChildren();
    this.#last = null;
    this.#stale = true;
    this.#keys = null;
  }
}
