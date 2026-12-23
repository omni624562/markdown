/**
 * 工作項目編輯框（Markdown 的文字框）工具列的動作：粗體、清單、縮排、連結、表格、# 連結工作項目。
 * 只處理文字與選取範圍（不碰畫面，方便測試）；畫面在 app/md-toolbar.ts。
 */
import { anchorsIn, stripTags } from "./html-anchors.ts";

/** 改完的文字與新的選取範圍。 */
export interface TextEdit {
  text: string;
  start: number;
  end: number;
}

/** 選取範圍涵蓋的整行：第一行的開頭到最後一行的結尾。 */
function lineRange(text: string, start: number, end: number): { from: number; to: number } {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  // 選到下一行開頭（整行選取）時不算下一行。
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const nl = text.indexOf("\n", last);
  return { from, to: nl < 0 ? text.length : nl };
}

/**
 * 粗體、斜體、刪除線、行內程式碼：選取的文字前後加上記號；已經加了就拿掉。
 * 沒有選取時插入 `記號＋提示文字＋記號`，選取提示文字，直接打字就換掉。
 */
export function toggleInline(text: string, start: number, end: number, marker: string, placeholder: string): TextEdit {
  const m = marker.length;
  const sel = text.slice(start, end);
  // 記號在選取範圍外面（**選取**）：拿掉。斜體的 `*` 不要誤把粗體的 `**` 當成斜體。
  const single = (pos: number) => m > 1 || (text[pos - 1] !== marker && text[pos + m] !== marker);
  if (text.slice(start - m, start) === marker && text.slice(end, end + m) === marker && single(start - m) && single(end)) {
    return { text: text.slice(0, start - m) + sel + text.slice(end + m), start: start - m, end: end - m };
  }
  // 記號在選取範圍裡面：拿掉。
  if (sel.length > 2 * m && sel.startsWith(marker) && sel.endsWith(marker)) {
    const inner = sel.slice(m, -m);
    return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
  }
  const body = sel || placeholder;
  return { text: text.slice(0, start) + marker + body + marker + text.slice(end), start: start + m, end: start + m + body.length };
}

/** 程式碼：選了好幾行時變成程式碼區塊，一行以內是行內程式碼。 */
export function toggleCode(text: string, start: number, end: number, placeholder: string): TextEdit {
  const sel = text.slice(start, end);
  if (!sel.includes("\n")) return toggleInline(text, start, end, "`", placeholder);
  const { from, to } = lineRange(text, start, end);
  const block = text.slice(from, to);
  const fenced = /^```[^\n]*\n([\s\S]*)\n```$/.exec(block);
  const out = fenced ? fenced[1] : "```\n" + block + "\n```";
  return { text: text.slice(0, from) + out + text.slice(to), start: from, end: from + out.length };
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+/;
const QUOTE = /^(\s*)/;

/**
 * 項目清單、編號清單：選到的每一行加上 `- ` 或 `1. `（編號依序遞增）；都已經是這種清單時拿掉。
 * 另一種清單的記號會換掉；空白行不動。
 */
export function toggleList(text: string, start: number, end: number, kind: "ul" | "ol"): TextEdit {
  const { from, to } = lineRange(text, start, end);
  const lines = text.slice(from, to).split("\n");
  const filled = lines.filter((l) => l.trim());
  const same = (l: string) => {
    const m = LIST.exec(l);
    return !!m && (kind === "ul" ? /^[-*+]$/.test(m[2]) : /^\d/.test(m[2]));
  };
  const remove = filled.length > 0 && filled.every(same);
  let n = 0;
  const out = lines
    .map((l) => {
      if (!l.trim()) return l;
      const m = LIST.exec(l);
      const indent = m ? m[1] : QUOTE.exec(l)![1];
      const body = m ? l.slice(m[0].length) : l.slice(indent.length);
      if (remove) return indent + body;
      return indent + (kind === "ul" ? "- " : `${++n}. `) + body;
    })
    .join("\n");
  // 只有游標（沒選取）：游標留在同一個字前面。
  if (start === end) {
    const caret = Math.max(from, start + (out.length - (to - from)));
    return { text: text.slice(0, from) + out + text.slice(to), start: caret, end: caret };
  }
  return { text: text.slice(0, from) + out + text.slice(to), start: from, end: from + out.length };
}

/** 縮排一層的空白：四個（項目清單、編號清單都能當成下一層）。 */
const INDENT = "    ";

/** 增加、減少縮排：選到的每一行前面加上或拿掉一層（清單變成下一層、回到上一層）。 */
export function indentLines(text: string, start: number, end: number, dir: 1 | -1): TextEdit {
  const { from, to } = lineRange(text, start, end);
  const lines = text.slice(from, to).split("\n");
  let firstShift = 0;
  const out = lines
    .map((l, i) => {
      if (dir > 0) {
        if (!l.trim()) return l;
        if (i === 0) firstShift = INDENT.length;
        return INDENT + l;
      }
      const cut = l.startsWith("\t") ? 1 : (/^ {1,4}/.exec(l)?.[0].length ?? 0);
      if (i === 0) firstShift = -cut;
      return l.slice(cut);
    })
    .join("\n");
  const delta = out.length - (to - from);
  const s = Math.max(from, start + firstShift);
  return { text: text.slice(0, from) + out + text.slice(to), start: s, end: start === end ? s : Math.max(s, end + delta) };
}

/**
 * 連結：選的是網址時變成 `[連結文字](網址)`，選取「連結文字」；選的是文字時變成 `[文字](網址)`，選取「網址」。
 * `labels`：提示文字（介面語言）。
 */
export function insertLink(text: string, start: number, end: number, labels: { text: string; url: string }): TextEdit {
  const sel = text.slice(start, end);
  if (/^https?:\/\/\S+$/i.test(sel.trim())) {
    const out = `[${labels.text}](${sel.trim()})`;
    return { text: text.slice(0, start) + out + text.slice(end), start: start + 1, end: start + 1 + labels.text.length };
  }
  const body = sel || labels.text;
  const out = `[${body}](${labels.url})`;
  const at = start + body.length + 3;
  return {
    text: text.slice(0, start) + out + text.slice(end),
    start: sel ? at : start + 1,
    end: sel ? at + labels.url.length : start + 1 + body.length,
  };
}

/** 在游標那一行的下面插入一段（前後空一行）；`select` 是插入後要選取的文字。 */
export function insertBlockAt(text: string, start: number, end: number, block: string, select = ""): TextEdit {
  const { to } = lineRange(text, start, end);
  const lineEmpty = !text.slice(text.lastIndexOf("\n", start - 1) + 1, to).trim();
  const at = lineEmpty ? text.lastIndexOf("\n", start - 1) + 1 : to;
  const before = text.slice(0, at);
  const after = text.slice(lineEmpty ? to : at);
  const lead = !before ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trail = !after ? "" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const out = text.slice(0, at) + lead + block + trail + after;
  const base = at + lead.length;
  const i = select ? block.indexOf(select) : -1;
  return i < 0 ? { text: out, start: base + block.length, end: base + block.length } : { text: out, start: base + i, end: base + i + select.length };
}

/** 表格：兩欄、一列空白的表格，選取第一個欄位名稱。 */
export function insertTable(text: string, start: number, end: number, column: (n: number) => string): TextEdit {
  const a = column(1);
  const b = column(2);
  return insertBlockAt(text, start, end, `| ${a} | ${b} |\n| --- | --- |\n|  |  |`, a);
}

/**
 * 在游標的位置插入 `@` 或 `#`（打開提及、工作項目的清單）：前面是英數字時先空一格，免得被當成信箱或網址的一部分。
 */
export function insertTrigger(text: string, start: number, end: number, ch: "@" | "#"): TextEdit {
  const prev = text[start - 1] ?? "";
  const lead = prev && /[A-Za-z0-9_]/.test(prev) ? " " : "";
  const out = lead + ch;
  return { text: text.slice(0, start) + out + text.slice(end), start: start + out.length, end: start + out.length };
}

/**
 * 游標前面正在打的 `#…`（連結工作項目）：`#` 的位置與後面打的字。
 * 行首的 `#` 後面還沒打字時不算（可能是要打標題 `# 標題`）；`##` 也不算。
 */
export function hashQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  // 只看游標前面這一段（不能用多行模式：`$` 會對到前面每一行的行尾，例如標題連結的 `(#…`）。
  const m = /(^|[^A-Za-z0-9_&/#\\])#([^\s#]{0,40})$/.exec(before);
  if (!m) return null;
  const start = caret - m[2].length - 1;
  // Markdown 連結的目標（`[文字](#標題)`）不是工作項目。
  if (before.slice(start - 2, start) === "](") return null;
  const lineStart = before.lastIndexOf("\n", start - 1) + 1;
  if (start === lineStart && !m[2]) return null;
  return { start, query: m[2] };
}

/** 選了工作項目之後：`#…` 換成 `#編號 `，回傳新的文字與游標位置。 */
export function insertHash(text: string, start: number, caret: number, id: number): { text: string; caret: number } {
  const insert = `#${id} `;
  const after = text.slice(caret).replace(/^ /, "");
  return { text: text.slice(0, start) + insert + after, caret: start + insert.length };
}

/** 連到的工作項目：編號與網址。 */
export interface WorkItemLink {
  id: number;
  url: string;
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const SAFE_URL = /^https?:\/\//i;

/** 比對網址用：專案名稱是中文時，轉成 HTML 後會變成 `%E7…`。 */
function plainUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/**
 * 轉好的 HTML 裡，文字中的 `#編號`（這次選過、或原本就連著的工作項目）換成 Azure DevOps 的工作項目連結
 * （和網頁版打 # 選的一樣）；連結、程式碼裡的不換，`#123abc`、`a#123` 這類也不換。
 */
export function applyWorkItemLinks(html: string, links: readonly WorkItemLink[]): string {
  const byId = new Map(links.filter((l) => SAFE_URL.test(l.url)).map((l) => [String(l.id), l.url]));
  if (!byId.size) return html;
  // 網頁上提到的「Task 123: 標題」在編輯框裡是一般連結：補回提及的標記，網頁上才會照樣顯示標題和狀態。
  const urls = new Set([...byId.values()].map(plainUrl));
  let skip = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith("<")) {
        const href = /^<a\b[^>]*\bhref="([^"]*)"/i.exec(part)?.[1];
        if (href !== undefined && urls.has(plainUrl(href.replace(/&amp;/g, "&"))) && !part.includes("data-vss-mention")) part = `${part.slice(0, -1)} data-vss-mention="version:1.0">`;
        const tag = /^<(\/?)(a|code|pre)\b/i.exec(part);
        if (tag) skip = Math.max(0, skip + (tag[1] ? -1 : 1));
        return part;
      }
      if (skip || !part.includes("#")) return part;
      return part.replace(/(^|[^A-Za-z0-9_&#/])#(\d+)(?![\w])/g, (all, lead: string, id: string) => {
        const url = byId.get(id);
        return url ? `${lead}<a href="${escapeAttr(url)}" data-vss-mention="version:1.0">#${id}</a>` : all;
      });
    })
    .join("");
}

/**
 * 渲染好的 HTML 換成存到 Azure DevOps 的樣子：拿掉標題旁邊的錨點，
 * `![說明|600](…)` 的寬度寫成 `width`（說明文字去掉尺寸），網頁上看到的大小和這裡一樣。
 */
export function htmlForAdo(html: string): string {
  return stripHeadingAnchors(html).replace(/<img\b[^>]*>/gi, (tag) =>
    tag.replace(/\balt="([^"]*?)\s*\|\s*(\d{1,4})(?:\s*x\s*(\d{1,4}))?"/, (_m, alt: string, w: string, h?: string) => `alt="${alt}" width="${w}"${h ? ` height="${h}"` : ""}`),
  );
}

/** 拿掉標題旁邊的錨點（`<a class="anchor"></a>`，本機預覽用的；存到 Azure DevOps 會變成看不到的空連結）。 */
export function stripHeadingAnchors(html: string): string {
  return html.replace(/<a\b[^>]*\bclass="anchor"[^>]*><\/a>/g, "");
}

/** HTML 裡已經有的工作項目連結（`#編號`）：編輯時保留，存回去還是連結。 */
export function workItemLinksIn(html: string): WorkItemLink[] {
  const out: WorkItemLink[] = [];
  for (const { attrs, inner } of anchorsIn(html)) {
    const text = stripTags(inner).trim();
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]?.replace(/&amp;/g, "&");
    // 「#123」，或網頁上提到的「Task 123: 標題」（有提及的標記，編號在網址裡）。
    const id = /^#(\d+)$/.exec(text)?.[1] ?? (/data-vss-mention/i.test(attrs) ? /\/_workitems\/edit\/(\d+)/i.exec(href ?? "")?.[1] : undefined);
    if (id && href && SAFE_URL.test(href) && !out.some((x) => x.id === Number(id))) out.push({ id: Number(id), url: href });
  }
  return out;
}

/** 預覽用：文字裡的 `#編號`（連到的工作項目）換成 Markdown 連結，預覽才看得到連結和狀態標籤；程式碼裡的不換。 */
export function linkHashes(markdown: string, links: readonly WorkItemLink[]): string {
  const byId = new Map(links.map((l) => [String(l.id), l.url]));
  if (!byId.size) return markdown;
  let fence = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) {
        fence = !fence;
        return line;
      }
      if (fence) return line;
      return line
        .split(/(`[^`]*`)/)
        .map((part) =>
          part.startsWith("`")
            ? part
            : part.replace(/(^|[^A-Za-z0-9_&#/[])#(\d+)(?![\w\]])/g, (all, lead: string, id: string) => {
                const url = byId.get(id);
                return url ? `${lead}[#${id}](${url})` : all;
              }),
        )
        .join("");
    })
    .join("\n");
}
