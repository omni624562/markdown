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

/** 把文字切成每段 `lines` 行（接起來和原本一模一樣）。 */
export function chunkLines(text: string, lines = CHUNK_LINES): string[] {
  const out: string[] = [];
  let start = 0;
  let count = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    if (++count % lines) continue;
    out.push(text.slice(start, i + 1));
    start = i + 1;
  }
  if (start < text.length) out.push(text.slice(start));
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
  const parts = chunkLines(text).map((part) => {
    const el = document.createElement("span");
    el.className = "code-chunk";
    el.textContent = part;
    // 還沒排版過的段落先用行數估高度，捲軸的長度才對。
    el.style.containIntrinsicBlockSize = `auto ${part.split("\n").length - (part.endsWith("\n") ? 1 : 0)}lh`;
    watch?.observe(el);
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
