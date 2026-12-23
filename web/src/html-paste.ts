/**
 * 智慧貼上（E4）：把從網頁、Google 文件、Word 複製的 HTML 轉成 Markdown，
 * 保留標題、清單、粗體、連結和表格。腳本、樣式、表單等內容一律丟掉。
 */
import TurndownService from "turndown";

type El = HTMLElement;

/** 不轉換、整個丟掉的元素。 */
const DROP = [
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "meta",
  "link",
  "title",
  "head",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "canvas",
  "video",
  "audio",
] as const;

/** HTML 裡有這些結構時才值得轉換；只有純文字時直接貼純文字，保留原本的空白與換行。 */
const STRUCTURE =
  /<(h[1-6]|ul|ol|li|table|blockquote|pre|code|img|strong|b|em|i|del|s|strike)[\s>]|<a\s[^<>]*href|font-weight:\s*(bold|[6-9]00)|font-style:\s*italic/i;

export function hasStructure(html: string): boolean {
  return STRUCTURE.test(html);
}

/** 工作項目的網址（`…/_workitems/edit/123`）。 */
const WORK_ITEM_URL = /^https?:\/\/.*\/_workitems\/edit\/\d+/i;
const SAFE_LINK = /^(https?:|mailto:|#|\.{0,2}\/|[^:/?#]+(?:[/?#]|$))/i;

/**
 * 網路圖片的完整網址：照瀏覽器的解析換成標準寫法（`https:主機/…` 這種少了 `//` 的寫法一樣會連到網路，
 * 存成 `https://主機/…`）；不是 http(s) 的完整網址時回傳 null。
 */
function webImageUrl(src: string): string | null {
  try {
    const url = new URL(src);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function style(node: TurndownService.Node): string {
  return ((node as El).getAttribute?.("style") ?? "").toLowerCase().replace(/\s+/g, "");
}

function isBold(css: string): boolean {
  return /font-weight:(bold|bolder|[6-9]00)/.test(css);
}

/** HTML 標籤裡的純文字：跳脫 `&`、`<`、`>`。 */
function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 表格儲存格內不能換行，`|` 也要跳脫。 */
function cell(content: string): string {
  return content.trim().replace(/\s*\n+\s*/g, " ").replace(/\|/g, "\\|");
}

/**
 * 圖片設定的寬度（`width="600"`、`style="width:600px"`；在 TFS 網頁上把圖拖小就是這樣存的），沒設定、是百分比時是 null。
 * 高度照圖片的比例，不另外記。
 */
function setWidth(img: El): number | null {
  const css = /(?:^|;)\s*width\s*:\s*([\d.]+)px/i.exec(img.getAttribute("style") ?? "")?.[1];
  const attr = /^\s*([\d.]+)(?:px)?\s*$/i.exec(img.getAttribute("width") ?? "")?.[1];
  const n = Math.round(Number(css ?? attr));
  return n >= 1 && n <= 9999 ? n : null;
}

/**
 * `keepImages`：保留相對路徑與 data: 圖片（匯入 Word 時圖片已經存好或內嵌）與圖片設定的寬度（`![說明|600](…)`）；
 * 貼上時只保留網路圖片。
 */
/** 文字裡的網址（拆開時留下網址本身：奇數位置是網址）。 */
const URL_IN_TEXT = /(https?:\/\/[^\s<>"'）」]+)/;

function createService(keepImages = false): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
    hr: "---",
  });
  td.remove([...DROP]);
  td.remove((node) => node.nodeName.toLowerCase() === "svg");
  // 文字裡的網址照原樣留著，不跳脫 `_`、`*` 等符號：跳脫了就變成 `\_apis`，網址壞掉
  // （連到伺服器上的附件、Wiki 時認不出來，只能用瀏覽器開、下載）。預覽會自動把網址變成連結。
  const escapeMarkdown = td.escape.bind(td);
  td.escape = (text: string) =>
    text
      .split(URL_IN_TEXT)
      .map((part, i) => (i % 2 ? part : escapeMarkdown(part)))
      .join("");

  // Google 文件把整段內容包在 <b style="font-weight:normal" id="docs-internal-guid-…"> 裡。
  td.addRule("google-docs-wrapper", {
    filter: (node) => node.nodeName === "B" && /font-weight:(normal|400)/.test(style(node)),
    replacement: (content) => content,
  });
  // Google 文件、部分網頁用 <span style="font-weight:700"> 表示粗體。
  td.addRule("styled-span", {
    filter: (node) => {
      if (node.nodeName !== "SPAN") return false;
      const css = style(node);
      return isBold(css) || css.includes("font-style:italic") || css.includes("line-through");
    },
    replacement: (content, node) => {
      if (!content.trim()) return content;
      const css = style(node);
      let out = content;
      if (css.includes("line-through")) out = `~~${out}~~`;
      if (css.includes("font-style:italic")) out = `*${out}*`;
      if (isBold(css)) out = `**${out}**`;
      return out;
    },
  });
  // Word：清單的項目符號是寫死的文字，真正的項目改用 class 判斷。
  td.addRule("word-list-marker", {
    filter: (node) => node.nodeName === "SPAN" && style(node).includes("mso-list:ignore"),
    replacement: () => "",
  });
  td.addRule("word-list-item", {
    filter: (node) => node.nodeName === "P" && /MsoListParagraph/i.test((node as El).getAttribute?.("class") ?? ""),
    replacement: (content) => `\n- ${content.trim()}\n`,
  });
  // 清單符號後面只空一格（turndown 預設空三格）；續行縮排對齊內容。
  td.addRule("list-item", {
    filter: "li",
    replacement: (content, node, options) => {
      const parent = node.parentNode as El | null;
      let prefix = `${options.bulletListMarker} `;
      if (parent?.nodeName === "OL") {
        const start = Number(parent.getAttribute("start")) || 1;
        prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
      }
      const body = content
        .replace(/^\n+/, "")
        .replace(/\n+$/, "\n")
        .replace(/\n/g, `\n${" ".repeat(prefix.length)}`);
      return prefix + body + (node.nextSibling && !body.endsWith("\n") ? "\n" : "");
    },
  });
  // 底線、螢光、上標、下標：核心看得懂這幾個不帶屬性的標籤。
  td.addRule("format-tags", {
    filter: ["u", "ins", "mark", "sup", "sub"] as TurndownService.Filter,
    replacement: (content, node) => {
      if (!content.trim()) return content;
      const tag = node.nodeName.toLowerCase();
      return `<${tag}>${content}</${tag}>`;
    },
  });
  td.addRule("strikethrough", {
    filter: ["del", "s", "strike"] as TurndownService.Filter,
    replacement: (content) => (content.trim() ? `~~${content}~~` : content),
  });
  // Azure DevOps 留言裡的 @（`<a href="#" data-vss-mention=…>@名字</a>`）：只留「@名字」，不要變成連到 # 的連結。
  // 提到的工作項目用同一種標記，但連結是真的：網頁上寫的「Task 123: 標題」保留連結；只有「#123」的留文字，
  // 顯示時再換成連結（app/work-item-refs.ts），編輯後存回去也會換（md-edit.ts 的 applyWorkItemLinks）。
  td.addRule("ado-mention", {
    filter: (node) => {
      if (node.nodeName !== "A" || !(node as El).getAttribute?.("data-vss-mention")) return false;
      return !WORK_ITEM_URL.test((node as El).getAttribute("href") ?? "") || /^#\d+$/.test((node.textContent ?? "").trim());
    },
    replacement: (content) => content,
  });
  // 沒有文字也沒有圖片的連結（標題旁邊的錨點 `<a class="anchor"></a>` 等）：看不到，拿掉，不要變成 `[](#…)`。
  td.addRule("empty-link", {
    filter: (node) => node.nodeName === "A" && !(node.textContent ?? "").trim() && !(node as El).querySelector?.("img"),
    replacement: () => "",
  });
  // 危險或本機的連結只留文字。
  td.addRule("unsafe-link", {
    filter: (node) => node.nodeName === "A" && !SAFE_LINK.test(((node as El).getAttribute("href") ?? "").trim()),
    replacement: (content) => content,
  });
  // data:、file: 等圖片（例如 Word 的本機暫存圖）沒辦法帶過來，只留替代文字。
  // 網路圖片少了 `//` 這類寫法時換成標準寫法，再交給 turndown 原本的圖片規則。
  td.addRule("unsafe-image", {
    filter: (node) => {
      if (node.nodeName !== "IMG") return false;
      const img = node as El;
      const src = (img.getAttribute("src") ?? "").trim();
      const width = keepImages ? setWidth(img) : null;
      const alt = img.getAttribute("alt") ?? "";
      if (width && !/\|\s*\d+(?:x\d+)?$/.test(alt)) img.setAttribute("alt", `${alt}|${width}`);
      if (keepImages && (/^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i.test(src) || /^(?![a-z][a-z0-9+.-]*:)[^/\\]/i.test(src))) return false;
      const url = webImageUrl(src);
      if (url && !/^https?:\/\//i.test(src)) img.setAttribute("src", url);
      return !url;
    },
    replacement: (_content, node) => ((node as El).getAttribute?.("alt") ?? "").replace(/\|\d+$/, ""),
  });
  // GitHub 等網站的 <pre> 裡沒有 <code>，turndown 預設會把它當一般段落。
  td.addRule("bare-pre", {
    filter: (node) => node.nodeName === "PRE" && node.firstElementChild?.nodeName !== "CODE",
    replacement: (_content, node) => {
      const text = (node.textContent ?? "").replace(/\n$/, "");
      const fence = text.includes("```") ? "~~~" : "```";
      return `\n\n${fence}\n${text}\n${fence}\n\n`;
    },
  });

  // 可收合區塊（TFS、GitHub 的「展開／收合」）：保留 <details>／<summary>，裡面照常轉成 Markdown。
  // 標題只留純文字；預覽只認這種固定寫法（見 md-core 的 details_html）。
  td.addRule("details", {
    filter: "details",
    replacement: (content, node) => {
      const summary = Array.from((node as El).children).find((c) => c.nodeName === "SUMMARY");
      const title = (summary?.textContent ?? "").replace(/\s+/g, " ").trim() || "Details";
      const open = (node as El).hasAttribute?.("open") ? " open" : "";
      return `\n\n<details${open}>\n<summary>${escapeText(title)}</summary>\n\n${content.trim()}\n\n</details>\n\n`;
    },
  });
  td.addRule("summary", {
    filter: "summary",
    replacement: () => "",
  });

  // GFM 表格：第一列當標題列（Markdown 一定要有標題列）。
  td.addRule("table-cell", {
    filter: ["th", "td"],
    replacement: (content, node) => {
      const span = Math.max(1, Number((node as El).getAttribute?.("colspan")) || 1);
      return ` ${cell(content)} |` + " |".repeat(span - 1);
    },
  });
  td.addRule("table-row", {
    filter: "tr",
    replacement: (content, node) => {
      const row = `|${content}\n`;
      const tr = node as HTMLTableRowElement;
      const table = tr.closest?.("table");
      const first = table?.querySelector("tr") === tr;
      if (!first) return row;
      const columns = (content.match(/(?<!\\)\|/g) ?? []).length;
      return `${row}|${" --- |".repeat(Math.max(columns, 1))}\n`;
    },
  });
  td.addRule("table-section", {
    filter: ["thead", "tbody", "tfoot"],
    replacement: (content) => content,
  });
  td.addRule("table", {
    filter: "table",
    replacement: (content) => `\n\n${content.trim()}\n\n`,
  });
  // 表格標題放在表格上方當一般段落。
  td.addRule("table-caption", {
    filter: "caption",
    replacement: (content) => `${content.trim()}\n\n`,
  });
  return td;
}

let service: TurndownService | null = null;
let importService: TurndownService | null = null;

/** 把 HTML 轉成 Markdown（已移除不安全的內容）。`keepImages` 見 createService。 */
export function htmlToMarkdown(html: string, { keepImages = false } = {}): string {
  const td = keepImages ? (importService ??= createService(true)) : (service ??= createService());
  return td
    .turndown(html)
    .replace(/ /g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 決定貼上的內容：有值得保留的格式時回傳轉換後的 Markdown，
 * 否則回傳 null（交給編輯器照原樣貼上純文字）。
 */
export function pasteAsMarkdown(html: string, plain: string): string | null {
  if (!html || !hasStructure(html)) return null;
  const md = htmlToMarkdown(html);
  if (!md || md === plain.trim()) return null;
  return md;
}
