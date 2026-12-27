/**
 * 把 MathML（KaTeX 輸出的）換成 Word 的方程式（OMML）：匯出 Word 時公式才是真正的方程式，可以在 Word 裡編輯，
 * 不是一段 TeX 原始碼。只處理 KaTeX 會輸出的那些元素；認不得的元素照它裡面的內容輸出。
 * 自己解析 XML（不靠瀏覽器的 DOM）：MathML 是 KaTeX 產生的，格式固定。
 */

interface El {
  tag: string;
  attrs: Record<string, string>;
  children: El[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, name: string) => {
    if (name[0] !== "#") return ENTITIES[name] ?? all;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
const escape = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** 很簡單的 XML 解析：元素、屬性、文字。格式不對時回傳 null。 */
export function parseXml(xml: string): El | null {
  const root: El = { tag: "", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = token.exec(xml))) {
    if (m.index !== last) return null;
    last = token.lastIndex;
    const top = stack[stack.length - 1];
    if (m[1]) {
      if (stack.length < 2 || top.tag !== m[1]) return null;
      stack.pop();
    } else if (m[2]) {
      const attrs: Record<string, string> = {};
      for (const a of m[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3] ?? "");
      const el: El = { tag: m[2], attrs, children: [], text: "" };
      top.children.push(el);
      if (!m[4]) stack.push(el);
    } else if (m[5]) {
      top.text += decode(m[5]);
    }
  }
  return last === xml.length && stack.length === 1 && root.children.length === 1 ? root.children[0] : null;
}

/** 上下限寫在符號正上方、正下方的大型運算子（總和、連乘、聯集…）和積分。 */
const NARY = new Set([..."∑∏∐⋃⋂⋁⋀⨁⨂⨀⨄⨆∫∬∭∮∯∰"]);
const INTEGRAL = new Set([..."∫∬∭∮∯∰"]);
/** 寫在字上面的記號（\hat、\bar、\vec…）：KaTeX 輸出的字 → Word 用的組合字元。 */
const ACCENTS: Record<string, string> = { "^": "\u0302", "ˆ": "\u0302", "~": "\u0303", "˜": "\u0303", "¯": "\u0305", "ˉ": "\u0305", "‾": "\u0305", "→": "\u20d7", "⃗": "\u20d7", "˙": "\u0307", "¨": "\u0308", "ˇ": "\u030c", "˘": "\u0306", "´": "\u0301", "`": "\u0300" };

const FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';
const run = (text: string, upright = false) =>
  text ? `<m:r>${upright ? '<m:rPr><m:sty m:val="p"/></m:rPr>' : ""}${FONT}<m:t xml:space="preserve">${escape(text)}</m:t></m:r>` : "";

const textOf = (el: El): string => el.text + el.children.map(textOf).join("");
/** 只包著一個元素的 mrow、mstyle 等：看裡面那一個。 */
function core(el: El): El {
  let cur = el;
  while (["mrow", "mstyle", "mpadded", "semantics"].includes(cur.tag) && cur.children.length >= 1 && (cur.children.length === 1 || cur.tag === "semantics")) cur = cur.children[0];
  return cur;
}
const naryChar = (el: El | undefined): string | null => {
  if (!el) return null;
  const c = core(el);
  const text = c.tag === "mo" ? textOf(c).trim() : "";
  return NARY.has(text) ? text : null;
};

/** 一列元素（mrow 的內容）：大型運算子後面的東西是它的運算對象；成對的括號包成會跟著內容長高的括號。 */
function row(children: El[], depth: number): string {
  let out = "";
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    const base = ["munderover", "munder", "mover", "msubsup", "msub", "msup"].includes(el.tag) ? naryChar(el.children[0]) : null;
    const bare = naryChar(el);
    if (base || bare) {
      const chr = (base ?? bare)!;
      const [, a, b] = el.children;
      const lower = base && ["munderover", "munder", "msubsup", "msub"].includes(el.tag) ? a : undefined;
      const upper = base ? (["munderover", "msubsup"].includes(el.tag) ? b : ["mover", "msup"].includes(el.tag) ? a : undefined) : undefined;
      const under = el.tag.startsWith("mu") || el.tag === "mover";
      const loc = under && !INTEGRAL.has(chr) ? "undOvr" : "subSup";
      const hide = (part: El | undefined, name: string) => (part ? "" : `<m:${name}Hide m:val="1"/>`);
      out += `<m:nary><m:naryPr><m:chr m:val="${escape(chr)}"/><m:limLoc m:val="${loc}"/>${hide(lower, "sub")}${hide(upper, "sup")}</m:naryPr><m:sub>${lower ? node(lower, depth) : ""}</m:sub><m:sup>${upper ? node(upper, depth) : ""}</m:sup><m:e>${row(children.slice(i + 1), depth)}</m:e></m:nary>`;
      return out;
    }
    out += node(el, depth);
  }
  return out;
}

const MAX_DEPTH = 60;

function node(el: El, depth = 0): string {
  if (depth > MAX_DEPTH) return run(textOf(el));
  const d = depth + 1;
  const kids = el.children;
  const arg = (i: number) => (kids[i] ? node(kids[i], d) : "");
  switch (el.tag) {
    case "math":
    case "mstyle":
    case "mpadded":
    case "menclose":
    case "merror":
      return row(kids, d);
    case "semantics":
      return kids[0] ? node(kids[0], d) : "";
    case "annotation":
    case "annotation-xml":
    case "mphantom":
      return "";
    case "mrow": {
      // \left( … \right)：頭尾是成對的括號。
      const [first, last] = [kids[0], kids[kids.length - 1]];
      if (kids.length >= 2 && first.tag === "mo" && last.tag === "mo" && first.attrs.fence === "true" && last.attrs.fence === "true") {
        const [beg, end] = [textOf(first).trim(), textOf(last).trim()];
        return `<m:d><m:dPr><m:begChr m:val="${escape(beg)}"/><m:endChr m:val="${escape(end)}"/></m:dPr><m:e>${row(kids.slice(1, -1), d)}</m:e></m:d>`;
      }
      return row(kids, d);
    }
    case "mi": {
      const text = textOf(el);
      // 單一個字母是變數（斜體）；sin、log 這類名稱和指定 normal 的是正體。
      return run(text, el.attrs.mathvariant === "normal" || [...text].length > 1);
    }
    case "mn":
      return run(textOf(el));
    case "mo":
      // 看不見的運算子（函數作用、隱形乘號等）不用寫出來。
      return run(textOf(el).replace(/[\u2061-\u2064]/g, ""));
    case "mtext":
    case "ms":
      return run(textOf(el), true);
    case "mspace":
      return parseFloat(el.attrs.width ?? "0") >= 0.5 ? run(" ") : "";
    case "mfrac": {
      const bar = /^0(\.0+)?[a-z]*$/.test(el.attrs.linethickness ?? "") ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : "";
      return `<m:f>${bar}<m:num>${arg(0)}</m:num><m:den>${arg(1)}</m:den></m:f>`;
    }
    case "msqrt":
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${row(kids, d)}</m:e></m:rad>`;
    case "mroot":
      return `<m:rad><m:deg>${arg(1)}</m:deg><m:e>${arg(0)}</m:e></m:rad>`;
    case "msup":
      return `<m:sSup><m:e>${arg(0)}</m:e><m:sup>${arg(1)}</m:sup></m:sSup>`;
    case "msub":
      return `<m:sSub><m:e>${arg(0)}</m:e><m:sub>${arg(1)}</m:sub></m:sSub>`;
    case "msubsup":
      return `<m:sSubSup><m:e>${arg(0)}</m:e><m:sub>${arg(1)}</m:sub><m:sup>${arg(2)}</m:sup></m:sSubSup>`;
    case "munder":
      return `<m:limLow><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limLow>`;
    case "mover": {
      const mark = kids[1] ? ACCENTS[textOf(kids[1]).trim()] : undefined;
      if (mark) return `<m:acc><m:accPr><m:chr m:val="${mark}"/></m:accPr><m:e>${arg(0)}</m:e></m:acc>`;
      return `<m:limUpp><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limUpp>`;
    }
    case "munderover":
      return `<m:limUpp><m:e><m:limLow><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limLow></m:e><m:lim>${arg(2)}</m:lim></m:limUpp>`;
    case "mtable": {
      const rows = kids.filter((r) => r.tag === "mtr" || r.tag === "mlabeledtr");
      const cells = (r: El) => r.children.filter((c) => c.tag === "mtd");
      const columns = Math.max(1, ...rows.map((r) => cells(r).length));
      const body = rows
        .map((r) => `<m:mr>${Array.from({ length: columns }, (_, i) => `<m:e>${cells(r)[i] ? row(cells(r)[i].children, d) : ""}</m:e>`).join("")}</m:mr>`)
        .join("");
      return `<m:m><m:mPr><m:mcs><m:mc><m:mcPr><m:count m:val="${columns}"/><m:mcJc m:val="center"/></m:mcPr></m:mc></m:mcs></m:mPr>${body}</m:m>`;
    }
    default:
      return kids.length ? row(kids, d) : run(el.text);
  }
}

/** MathML → `<m:oMath>…</m:oMath>`；解析不了或沒有內容時回傳 null（匯出時照舊保留 TeX 原文）。 */
export function mathmlToOmml(mathml: string): string | null {
  const start = mathml.indexOf("<math");
  const end = mathml.lastIndexOf("</math>");
  if (start < 0 || end < 0) return null;
  const root = parseXml(mathml.slice(start, end + "</math>".length));
  if (!root) return null;
  const body = node(root);
  return body ? `<m:oMath>${body}</m:oMath>` : null;
}
