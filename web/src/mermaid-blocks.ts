/**
 * 找出 Markdown 裡的 ```mermaid 區塊（匯出 Word 時換成圖片）；Azure DevOps Wiki 的 `::: mermaid` … `:::` 也算。
 * 只認獨立成段的圍欄：開頭可以有縮排或引言的「>」；寫在其他程式碼區塊裡面的不算。
 */

export interface MermaidBlock {
  /** 開頭、結尾那一行的行號（從 0 開始，都包含）。 */
  start: number;
  end: number;
  /** 圍欄前面的縮排或「>」，換成圖片時保留，圖才會留在原本的清單或引言裡。 */
  prefix: string;
  code: string;
}

const FENCE = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
/** `::: mermaid`（最多縮排三格；和預覽的判斷一樣，見 md-core 的 colon_mermaid）。 */
const COLON_OPEN = /^( {0,3}):::[ \t]*mermaid[ \t]*$/i;
const COLON_CLOSE = /^ {0,3}:::[ \t]*$/;

export interface ColonMermaid {
  /** 整個區塊在文件裡的位置（從 `:::` 那一行的開頭到結尾那一行的最後）。 */
  from: number;
  to: number;
  code: string;
}

const colonCache = new WeakMap<object, ColonMermaid[]>();

/**
 * 文件裡的 `::: mermaid` 區塊在哪裡（編輯器用：畫成圖、不檢查裡面的字）。
 * `doc` 是 CodeMirror 的文件（換行一律是 `\n`）；同一份文件只算一次。
 */
export function colonMermaid(doc: { toString(): string; length: number }): ColonMermaid[] {
  const hit = colonCache.get(doc);
  if (hit) return hit;
  const text = doc.toString();
  const out: ColonMermaid[] = [];
  if (text.includes(":::")) {
    const lines = text.split("\n");
    const starts: number[] = [];
    let at = 0;
    for (const line of lines) {
      starts.push(at);
      at += line.length + 1;
    }
    for (const b of mermaidBlocks(text)) {
      if (!COLON_OPEN.test(lines[b.start])) continue;
      out.push({ from: starts[b.start], to: starts[b.end] + lines[b.end].length, code: b.code });
    }
  }
  colonCache.set(doc, out);
  return out;
}

export function mermaidBlocks(markdown: string): MermaidBlock[] {
  const lines = markdown.split("\n");
  const blocks: MermaidBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const colon = COLON_OPEN.exec(lines[i].replace(/\r$/, ""));
    if (colon) {
      let end = i + 1;
      while (end < lines.length && !COLON_CLOSE.test(lines[end].replace(/\r$/, ""))) end++;
      // 沒有結尾的照原樣留著。
      if (end >= lines.length) continue;
      const code = lines.slice(i + 1, end).map((line) => line.replace(/\r$/, ""));
      blocks.push({ start: i, end, prefix: colon[1], code: code.join("\n") });
      i = end;
      continue;
    }
    const open = FENCE.exec(lines[i].replace(/\r$/, ""));
    if (!open) continue;
    const [, prefix, fence, info] = open;
    const close = new RegExp(`^(?:[ \\t]*>)*[ \\t]*${fence[0]}{${fence.length},}[ \\t]*$`);
    let end = i + 1;
    while (end < lines.length && !close.test(lines[end].replace(/\r$/, ""))) end++;
    // 沒有結尾的圍欄一路到文件最後：不是完整的圖，照原樣留著。
    if (end < lines.length && info.toLowerCase() === "mermaid") {
      const code = lines.slice(i + 1, end).map((line) => unprefix(line.replace(/\r$/, ""), prefix));
      blocks.push({ start: i, end, prefix, code: code.join("\n") });
    }
    i = end;
  }
  return blocks;
}

/** 拿掉每一行前面和圍欄一樣的縮排或「>」。 */
function unprefix(line: string, prefix: string): string {
  if (line.startsWith(prefix)) return line.slice(prefix.length);
  const quotes = (prefix.match(/>/g) ?? []).length;
  let rest = line;
  for (let n = 0; n < quotes; n++) rest = rest.replace(/^[ \t]*>[ \t]?/, "");
  return quotes ? rest : rest.trimStart();
}

/** 把指定的區塊換成別的內容（一個區塊一行）；`replacement` 回傳 null 的照原樣留著。 */
export function replaceBlocks(markdown: string, blocks: MermaidBlock[], replacement: (index: number) => string | null): string {
  const lines = markdown.split("\n");
  for (let n = blocks.length - 1; n >= 0; n--) {
    const text = replacement(n);
    if (text === null) continue;
    const { start, end, prefix } = blocks[n];
    // 前後空一行：圖自己一段，不會接在上一段文字後面。
    lines.splice(start, end - start + 1, prefix.trimEnd(), prefix + text, prefix.trimEnd());
  }
  return lines.join("\n");
}

/**
 * 圖自己的標題：開頭設定裡的 `title:`、圓餅圖的 `pie title 來源`、甘特圖等的 `title 上線計畫`。沒有時回傳 null。
 * 用在圖片的說明文字，所以拿掉 Markdown 裡有意義的符號（`[]`、`|` 是指定圖片大小用的）。
 */
export function diagramTitle(code: string): string | null {
  const front = /^\s*---\s*\n([\s\S]*?)\n\s*---/.exec(code)?.[1];
  const found = (front && /^\s*title:\s*(.+)$/m.exec(front)?.[1]) || /^\s*(?:pie\s+(?:showData\s+)?)?title\s+(.+)$/m.exec(code)?.[1];
  const title = found
    ?.trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .replace(/[[\]|\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return title || null;
}

const SIDEWAYS = /^(\s*(?:---[\s\S]*?---\s*)?(?:%%.*\n\s*)*(?:graph|flowchart)[ \t]+)(?:LR|RL)\b/;

/** 橫向（LR、RL）的流程圖改成由上往下；不是橫向的流程圖回傳 null。 */
export function topDown(code: string): string | null {
  return SIDEWAYS.test(code) ? code.replace(SIDEWAYS, "$1TB") : null;
}

/** 放進頁面（最寬 `maxWidth`、最高 `maxHeight`）要縮到多少倍；不用縮是 1。 */
export function pageScale(width: number, height: number, maxWidth: number, maxHeight: number): number {
  return Math.min(1, maxWidth / width, maxHeight / height);
}
