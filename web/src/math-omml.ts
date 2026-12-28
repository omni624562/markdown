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

/** 字體（`\\mathbb`、`\\mathbf`、`\\mathcal`…）：MathML 的 mathvariant → Word 的字型種類（scr）與樣式（sty）。 */
const VARIANTS: Record<string, [scr: string, sty: string]> = {
  normal: ["", "p"],
  bold: ["", "b"],
  italic: ["", "i"],
  "bold-italic": ["", "bi"],
  "double-struck": ["double-struck", "p"],
  script: ["script", "p"],
  "bold-script": ["script", "b"],
  fraktur: ["fraktur", "p"],
  "bold-fraktur": ["fraktur", "b"],
  "sans-serif": ["sans-serif", "p"],
  "bold-sans-serif": ["sans-serif", "b"],
  "sans-serif-italic": ["sans-serif", "i"],
  "sans-serif-bold-italic": ["sans-serif", "bi"],
  monospace: ["monospace", "p"],
};
/** 常見的顏色名稱（`\\color{red}`）；其他的寫 `#rgb`、`#rrggbb` 才認得。 */
const COLORS: Record<string, string> = {
  black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", orange: "FFA500",
  purple: "800080", gray: "808080", grey: "808080", brown: "A52A2A", pink: "FFC0CB", cyan: "00FFFF", magenta: "FF00FF",
  teal: "008080", navy: "000080", maroon: "800000", olive: "808000", lime: "00FF00", violet: "EE82EE",
};
function hexColor(value: string): string | null {
  const v = value.trim().toLowerCase();
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (!m) return COLORS[v] ?? null;
  return (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toUpperCase();
}

/** 目前的文字顏色（`\\color`、`\\textcolor` 裡面）；空字串是預設的顏色。 */
let color = "";
const run = (text: string, variant = "") => {
  if (!text) return "";
  const [scr, sty] = VARIANTS[variant] ?? ["", ""];
  const props = (scr ? `<m:scr m:val="${scr}"/>` : "") + (sty ? `<m:sty m:val="${sty}"/>` : "");
  const font = `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/>${color ? `<w:color w:val="${color}"/>` : ""}</w:rPr>`;
  return `<m:r>${props ? `<m:rPr>${props}</m:rPr>` : ""}${font}<m:t xml:space="preserve">${escape(text)}</m:t></m:r>`;
};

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
    if (isFence(el)) {
      const beg = fenceChar(el);
      const close = closingFence(children, i);
      const delimited = (end: string, inner: El[]) =>
        `<m:d><m:dPr><m:begChr m:val="${escape(beg)}"/><m:endChr m:val="${escape(end)}"/></m:dPr><m:e>${row(inner, depth)}</m:e></m:d>`;
      if (close > i) {
        out += delimited(fenceChar(children[close]), children.slice(i + 1, close));
        i = close;
        continue;
      }
      // 分段函數（cases）：只有左邊的大括號，包住後面的表格。
      if (OPENING.has(beg) && children[i + 1]?.tag === "mtable") {
        out += delimited("", [children[i + 1]]);
        i++;
        continue;
      }
      // \\left. … \\right|：看不見的那一邊 KaTeX 不輸出，只剩結尾的；包住前面整段。
      if (i > 0 && i === children.length - 1 && !el.attrs.minsize && !OPENING.has(beg)) {
        return `<m:d><m:dPr><m:begChr m:val=""/><m:endChr m:val="${escape(beg)}"/></m:dPr><m:e>${out}</m:e></m:d>`;
      }
    }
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

const OPENING = new Set([..."([{⟨⌈⌊"]);
const CLOSING = new Set([...")]}⟩⌉⌋"]);
const isFence = (el: El) => el.tag === "mo" && el.attrs.fence === "true";
/** 括號的字：KaTeX 的直線是「整除」的符號（∣、∥），Word 的括號用一般的直線。 */
const fenceChar = (el: El) => textOf(el).trim().replace(/∣/g, "|").replace(/∥/g, "‖");
/** 和 `children[start]` 這個括號成對的那一個在哪裡（中間可以有別的成對括號）；沒有時回傳 -1。 */
function closingFence(children: El[], start: number): number {
  const beg = fenceChar(children[start]);
  if (CLOSING.has(beg)) return -1;
  let open = 0;
  for (let j = start + 1; j < children.length; j++) {
    if (!isFence(children[j])) continue;
    const c = fenceChar(children[j]);
    if (OPENING.has(c)) open++;
    else if (CLOSING.has(c)) {
      if (open === 0) return j;
      open--;
    } else if (open === 0 && (c === beg || c === "" || !OPENING.has(beg))) {
      // 直線這類左右同一個字的（|x|、‖v‖）或看不見的那一邊（\\left.、\\right.）：和開頭的配成一對。
      return j;
    }
  }
  return -1;
}

/** 刪除線、外框（`\\cancel`、`\\boxed`）。 */
function enclosed(el: El, depth: number): string {
  const notation = new Set((el.attrs.notation ?? "").split(/\s+/));
  const body = row(el.children, depth);
  const flag = (name: string, on: boolean) => (on ? `<m:${name} m:val="1"/>` : "");
  const box = notation.has("box") || notation.has("roundedbox");
  const strikes = flag("strikeH", notation.has("horizontalstrike")) + flag("strikeV", notation.has("verticalstrike")) + flag("strikeBLTR", notation.has("updiagonalstrike")) + flag("strikeTLBR", notation.has("downdiagonalstrike"));
  if (!box && !strikes) return body;
  const hidden = box ? "" : ["hideTop", "hideBot", "hideLeft", "hideRight"].map((n) => flag(n, true)).join("");
  return `<m:borderBox>${hidden || strikes ? `<m:borderBoxPr>${hidden}${strikes}</m:borderBoxPr>` : ""}<m:e>${body}</m:e></m:borderBox>`;
}

/** 蓋在式子上面或下面、跟著式子變寬的記號：橫線（`\\overline`、`\\underline`）和大括號（`\\overbrace`、`\\underbrace`）。 */
function stretched(el: El, top: boolean, depth: number): string | null {
  const mark = el.children[1] ? textOf(el.children[1]).trim() : "";
  const body = el.children[0] ? node(el.children[0], depth) : "";
  if (mark === "‾" || mark === "¯" || mark === "_" || mark === "―") return `<m:bar><m:barPr><m:pos m:val="${top ? "top" : "bot"}"/></m:barPr><m:e>${body}</m:e></m:bar>`;
  if (mark === "⏞" || mark === "⏟") return `<m:groupChr><m:groupChrPr><m:chr m:val="${mark}"/><m:pos m:val="${top ? "top" : "bot"}"/><m:vertJc m:val="${top ? "bot" : "top"}"/></m:groupChrPr><m:e>${body}</m:e></m:groupChr>`;
  return null;
}

const MAX_DEPTH = 60;

function node(el: El, depth = 0): string {
  if (depth > MAX_DEPTH) return run(textOf(el));
  const d = depth + 1;
  const kids = el.children;
  const arg = (i: number) => (kids[i] ? node(kids[i], d) : "");
  switch (el.tag) {
    case "math":
    case "mpadded":
    case "merror":
      return row(kids, d);
    case "mstyle": {
      const inner = el.attrs.mathcolor ? hexColor(el.attrs.mathcolor) : null;
      if (!inner) return row(kids, d);
      const outer = color;
      color = inner;
      try {
        return row(kids, d);
      } finally {
        color = outer;
      }
    }
    case "menclose":
      return enclosed(el, d);
    case "semantics":
      return kids[0] ? node(kids[0], d) : "";
    case "annotation":
    case "annotation-xml":
    case "mphantom":
      return "";
    case "mrow":
      return row(kids, d);
    case "mi": {
      const text = textOf(el);
      // 單一個字母是變數（斜體）；sin、log 這類名稱是正體；指定字體的（粗體、雙線體…）照指定的。
      return run(text, el.attrs.mathvariant ?? ([...text].length > 1 ? "normal" : ""));
    }
    case "mn":
      return run(textOf(el), el.attrs.mathvariant);
    case "mo":
      // 看不見的運算子（函數作用、隱形乘號等）不用寫出來。
      return run(textOf(el).replace(/[\u2061-\u2064]/g, ""), el.attrs.mathvariant);
    case "mtext":
    case "ms":
      return run(textOf(el), el.attrs.mathvariant ?? "normal");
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
    case "munder": {
      const line = stretched(el, false, d);
      if (line) return line;
      return `<m:limLow><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limLow>`;
    }
    case "mover": {
      const line = stretched(el, true, d);
      if (line) return line;
      const mark = kids[1] ? ACCENTS[textOf(kids[1]).trim()] : undefined;
      if (mark) return `<m:acc><m:accPr><m:chr m:val="${mark}"/></m:accPr><m:e>${arg(0)}</m:e></m:acc>`;
      return `<m:limUpp><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limUpp>`;
    }
    case "munderover":
      return `<m:limUpp><m:e><m:limLow><m:e>${arg(0)}</m:e><m:lim>${arg(1)}</m:lim></m:limLow></m:e><m:lim>${arg(2)}</m:lim></m:limUpp>`;
    case "mtable": {
      const rows = kids.filter((r) => r.tag === "mtr" || r.tag === "mlabeledtr");
      const cells = (r: El) => r.children.filter((c) => c.tag === "mtd");
      // 有編號的公式（\\tag）：KaTeX 排成一列四格（空、公式、空、編號）。公式照常輸出，編號接在後面。
      if (el.attrs.width === "100%" && rows.length === 1 && cells(rows[0]).length === 4) {
        const [, formula, , tag] = cells(rows[0]);
        return `${row(formula.children, d)}${run("\u2003\u2003")}${row(tag.children, d)}`;
      }
      const columns = Math.max(1, ...rows.map((r) => cells(r).length));
      const body = rows
        .map((r) => `<m:mr>${Array.from({ length: columns }, (_, i) => `<m:e>${cells(r)[i] ? row(cells(r)[i].children, d) : ""}</m:e>`).join("")}</m:mr>`)
        .join("");
      // 每一欄靠哪一邊（對齊的多行算式是「右、左」，在等號對齊；分段函數都靠左）；沒指定的置中。
      const aligns = (el.attrs.columnalign ?? "").split(/\s+/).filter(Boolean);
      const align = (i: number) => {
        const a = aligns[Math.min(i, aligns.length - 1)];
        return a === "left" || a === "right" ? a : "center";
      };
      const cols = Array.from({ length: columns }, (_, i) => `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${align(i)}"/></m:mcPr></m:mc>`).join("");
      // 對齊用的表格欄與欄之間不留空隙（等號兩邊才不會分太開）。
      const gap = /^0(\.0+)?[a-z]*$/.test(el.attrs.columnspacing ?? "") ? '<m:cGpRule m:val="3"/><m:cGp m:val="0"/>' : "";
      return `<m:m><m:mPr>${gap}<m:mcs>${cols}</m:mcs></m:mPr>${body}</m:m>`;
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
  color = "";
  const body = node(root);
  return body ? `<m:oMath>${body}</m:oMath>` : null;
}
