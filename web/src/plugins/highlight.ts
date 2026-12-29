import type { HLJSApi } from "highlight.js";
import type { PreviewPlugin, Scope } from "../preview.ts";

const CACHE_LIMIT = 500;

let hljs: HLJSApi | null = null;
let loading: Promise<HLJSApi> | null = null;

/** highlight.js 不小（約 160 KB），文件中第一次出現程式碼區塊時才載入。 */
function load(): Promise<HLJSApi> {
  loading ??= import("highlight.js/lib/common").then((m) => (hljs = m.default));
  return loading;
}

/** 超過這個長度的區塊分段處理：一次上色會產生幾十萬個元素，畫面要卡好幾秒。 */
export const BIG_BLOCK = 60_000;
/** 一段幾行。 */
const CHUNK_LINES = 200;
/** 一行寫完一筆的格式：一段一段分開上色，顏色也不會錯。其他語言（跨行的註解、字串）太大時不上色。 */
const LINE_LOCAL = new Set(["json", "jsonc", "yaml", "toml", "ini", "properties", "csv", "tsv", "sql", "xml"]);

/** 一段最多幾個字：沒有換行的檔案（擠成一行的 XML、很長的字串）照長度切。 */
const CHUNK_CHARS = 16_000;

export interface Chunk {
  text: string;
  /** 從很長的一行中間切出來的：顯示時要自動換行。 */
  long: boolean;
  /** 頭尾都切在結構的邊界上（換行、`},`、`><`…），單獨上色顏色才對。 */
  clean: boolean;
}

/** 長的一行裡適合切開的地方（切在這些字串的第幾個字後面）。 */
const CUTS: [string, number][] = [
  ["},", 2],
  ["],", 2],
  ['",', 2],
  ["><", 1],
];

/** `from`～`to` 之間最後一個適合切開的位置；找不到回傳 -1。 */
function safeCut(text: string, from: number, to: number): number {
  let best = -1;
  for (const [sep, at] of CUTS) {
    const i = text.lastIndexOf(sep, to - sep.length);
    if (i >= from && i + at > best) best = i + at;
  }
  return best;
}

/**
 * 把文字切成一段一段（接起來和原本一模一樣）：每段最多 `lines` 行、約 `max` 個字；
 * 比 `max` 長的一行再照長度切開（盡量切在結構的邊界上）。
 */
export function chunkText(text: string, lines = CHUNK_LINES, max = CHUNK_CHARS): Chunk[] {
  const out: Chunk[] = [];
  let start = 0;
  let count = 0;
  const flush = (end: number) => {
    if (end > start) out.push({ text: text.slice(start, end), long: false, clean: true });
    start = end;
    count = 0;
  };
  for (let pos = 0; pos < text.length; ) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl + 1;
    if (end - pos > max) {
      flush(pos);
      let clean = true;
      for (let p = pos; p < end; ) {
        let q = Math.min(p + max, end);
        let ok = true;
        if (q < end) {
          const cut = safeCut(text, p + (max >> 1), q);
          if (cut > p) q = cut;
          else ok = false;
        }
        out.push({ text: text.slice(p, q), long: true, clean: clean && ok });
        clean = ok;
        p = q;
      }
      start = end;
    } else if (++count >= lines || end - start >= max) flush(end);
    pos = end;
  }
  flush(text.length);
  return out;
}

/**
 * 很大的區塊：切成一段一段（`.code-chunk`），畫面外的段落瀏覽器不排版（`content-visibility`），
 * 捲到附近才上色。文字內容不變（複製、搜尋照舊）。沒有標語言的大區塊也切。
 */
function splitBig(code: HTMLElement, lang: string, text: string): void {
  const watch =
    LINE_LOCAL.has(lang) && typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries, io) => {
            for (const e of entries) {
              if (!e.isIntersecting) continue;
              const el = e.target as HTMLElement;
              io.unobserve(el);
              void load().then((api) => {
                if (el.isConnected && api.getLanguage(lang)) el.innerHTML = api.highlight(el.textContent ?? "", { language: lang, ignoreIllegals: true }).value;
              });
            }
          },
          { rootMargin: "1500px 0px" },
        )
      : null;
  const parts = chunkText(text).map((part) => {
    const el = document.createElement("span");
    el.className = part.long ? "code-chunk code-long" : "code-chunk";
    el.textContent = part.text;
    // 還沒排版過的段落先估高度（行數；很長的一行用字數估），捲軸的長度才對。
    const rows = part.long ? Math.ceil(part.text.length / 90) : part.text.split("\n").length - (part.text.endsWith("\n") ? 1 : 0);
    el.style.containIntrinsicBlockSize = `auto ${rows}lh`;
    if (part.clean) watch?.observe(el);
    return el;
  });
  code.replaceChildren(...parts);
  code.classList.add("hljs", "code-big");
}

/**
 * 用 highlight.js 為程式碼區塊上色。
 * 每次按鍵都會重新渲染，所以把結果依「語言 + 內容」快取起來，只處理有變動的區塊。
 */
export function highlightPlugin(): PreviewPlugin {
  const cache = new Map<string, string>();

  const paint = (api: HLJSApi, scope: Scope) => {
    for (const code of scope.querySelectorAll<HTMLElement>("pre > code[class^='language-']:not(.hljs)")) {
      const lang = code.className.slice("language-".length);
      if (!api.getLanguage(lang)) continue;

      const key = `${lang}\u0000${code.textContent}`;
      let html = cache.get(key);
      if (html === undefined) {
        html = api.highlight(code.textContent ?? "", { language: lang, ignoreIllegals: true }).value;
        if (cache.size >= CACHE_LIMIT) cache.clear();
        cache.set(key, html);
      }
      code.innerHTML = html;
      code.classList.add("hljs");
    }
  };

  return {
    name: "highlight",
    apply(_root, scope) {
      // 很大的區塊馬上切段（不等 highlight.js 載入）：整塊留在畫面上，瀏覽器光排版就要好幾秒。
      for (const code of scope.querySelectorAll<HTMLElement>("pre > code:not(.hljs)")) {
        const text = code.textContent ?? "";
        if (text.length > BIG_BLOCK) splitBig(code, /(?:^|\s)language-(\S+)/.exec(code.className)?.[1] ?? "", text);
      }
      if (!scope.querySelector("pre > code[class^='language-']:not(.hljs)")) return;
      if (hljs) return paint(hljs, scope);
      return load().then((api) => paint(api, scope));
    },
  };
}
