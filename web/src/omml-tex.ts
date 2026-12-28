/**
 * 把 Word 的方程式（OMML）換回 TeX：匯入 Word 檔時公式變成 `$…$`、`$$…$$`，不會整個不見。
 * math-omml.ts 的反方向；Word 自己打的、pandoc 產生的、oMarker 匯出的方程式都讀。
 */
import { parseXml } from "./math-omml.ts";

type El = NonNullable<ReturnType<typeof parseXml>>;

/** 符號 → TeX 指令（KaTeX 大多也認得符號本身，換成指令是為了原始碼好讀、好改）。 */
const SYMBOLS: Record<string, string> = {
  α: "\\alpha", β: "\\beta", γ: "\\gamma", δ: "\\delta", ε: "\\varepsilon", ϵ: "\\epsilon", ζ: "\\zeta", η: "\\eta", θ: "\\theta", ϑ: "\\vartheta",
  ι: "\\iota", κ: "\\kappa", λ: "\\lambda", μ: "\\mu", ν: "\\nu", ξ: "\\xi", π: "\\pi", ρ: "\\rho", σ: "\\sigma", τ: "\\tau", υ: "\\upsilon",
  φ: "\\varphi", ϕ: "\\phi", χ: "\\chi", ψ: "\\psi", ω: "\\omega", Γ: "\\Gamma", Δ: "\\Delta", Θ: "\\Theta", Λ: "\\Lambda", Ξ: "\\Xi", Π: "\\Pi",
  Σ: "\\Sigma", Φ: "\\Phi", Ψ: "\\Psi", Ω: "\\Omega",
  "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "≈": "\\approx", "≡": "\\equiv", "∼": "\\sim", "≪": "\\ll", "≫": "\\gg", "∝": "\\propto",
  "±": "\\pm", "∓": "\\mp", "×": "\\times", "÷": "\\div", "⋅": "\\cdot", "·": "\\cdot", "∘": "\\circ", "∗": "\\ast", "⊕": "\\oplus", "⊗": "\\otimes",
  "→": "\\to", "←": "\\leftarrow", "↔": "\\leftrightarrow", "⇒": "\\Rightarrow", "⇐": "\\Leftarrow", "⇔": "\\Leftrightarrow", "↦": "\\mapsto",
  "∞": "\\infty", "∂": "\\partial", "∇": "\\nabla", "∀": "\\forall", "∃": "\\exists", "∅": "\\emptyset", "¬": "\\neg", "∧": "\\land", "∨": "\\lor",
  "∈": "\\in", "∉": "\\notin", "⊂": "\\subset", "⊃": "\\supset", "⊆": "\\subseteq", "⊇": "\\supseteq", "∪": "\\cup", "∩": "\\cap", "∖": "\\setminus",
  "…": "\\dots", "⋯": "\\cdots", "⋮": "\\vdots", "⋱": "\\ddots", "′": "'", "∣": "\\mid", "∥": "\\parallel", "⊥": "\\perp", "∠": "\\angle", "°": "^\\circ",
  "ℏ": "\\hbar", "ℓ": "\\ell", "√": "\\surd", "−": "-", "\u2003": "\\quad", "\u2002": "\\enspace", "\u2009": "\\,", "\u00a0": "~", " ": "\\ ",
  "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "∮": "\\oint", "⋃": "\\bigcup", "⋂": "\\bigcap",
  "⋁": "\\bigvee", "⋀": "\\bigwedge", "⨁": "\\bigoplus", "⨂": "\\bigotimes", "⨀": "\\bigodot", "⨄": "\\biguplus", "⨆": "\\bigsqcup",
  "⟨": "\\langle", "⟩": "\\rangle", "⌈": "\\lceil", "⌉": "\\rceil", "⌊": "\\lfloor", "⌋": "\\rfloor", "‖": "\\|",
  "\\": "\\backslash", "{": "\\{", "}": "\\}", "#": "\\#", $: "\\$", "%": "\\%", "&": "\\&", _: "\\_", "^": "\\hat{}", "~": "\\sim",
};
/** 寫成正體的函數名稱：TeX 有對應的指令。 */
const FUNCTIONS = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp lim liminf limsup max min sup inf det dim ker gcd deg arg hom Pr".split(" "));
const ACCENTS: Record<string, string> = { "\u0302": "\\hat", "\u0303": "\\tilde", "\u0305": "\\bar", "\u0304": "\\bar", "\u20d7": "\\vec", "\u0307": "\\dot", "\u0308": "\\ddot", "\u030c": "\\check", "\u0306": "\\breve", "\u0301": "\\acute", "\u0300": "\\grave" };
const SCRIPTS: Record<string, string> = { "double-struck": "\\mathbb", script: "\\mathcal", fraktur: "\\mathfrak", "sans-serif": "\\mathsf", monospace: "\\mathtt" };

const child = (el: El | undefined, tag: string) => el?.children.find((c) => c.tag === tag);
/** 屬性設定的值（`<m:chr m:val="∑"/>`）；沒有這個設定時回傳 undefined。 */
const prop = (pr: El | undefined, tag: string) => child(pr, tag)?.attrs["m:val"];
const on = (value: string | undefined) => value !== undefined && value !== "0" && value !== "off" && value !== "false";
const flag = (pr: El | undefined, tag: string) => (child(pr, tag) ? on(child(pr, tag)!.attrs["m:val"] ?? "1") : false);

/** 指令後面接字母時要隔開（`\alpha x`，不是 `\alphax`）。 */
function join(parts: string[]): string {
  let out = "";
  for (const p of parts) {
    if (!p) continue;
    out += /\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(p) ? ` ${p}` : p;
  }
  return out;
}
const symbols = (text: string) => join([...text].map((c) => SYMBOLS[c] ?? c));
const textMode = (text: string) => `\\text{${text.replace(/[\\{}$%#&_^~]/g, (c) => (c === "\\" ? "\\textbackslash{}" : c === "^" || c === "~" ? `\\${c}{}` : `\\${c}`))}}`;
/** 只有一個字（或一個指令）時不用大括號包：`c^2`，不是 `{c}^{2}`。 */
const group = (tex: string) => (/^([A-Za-z0-9]|\\[a-zA-Z]+)$/.test(tex) ? tex : `{${tex}}`);
const sup = (tex: string) => `^${group(tex)}`;
const sub = (tex: string) => `_${group(tex)}`;

function runTex(el: El): string {
  const text = el.children.filter((c) => c.tag === "m:t").map((c) => c.text).join("");
  if (!text) return "";
  const pr = child(el, "m:rPr");
  const sty = prop(pr, "m:sty");
  const scr = prop(pr, "m:scr");
  let tex: string;
  if (flag(pr, "m:nor")) tex = textMode(text);
  else if (scr && SCRIPTS[scr]) tex = `${SCRIPTS[scr]}{${symbols(text)}}`;
  else if (sty === "b") tex = `\\mathbf{${symbols(text)}}`;
  else if (sty === "bi") tex = `\\boldsymbol{${symbols(text)}}`;
  else if (sty === "p" && /^[A-Za-z]+$/.test(text)) tex = FUNCTIONS.has(text) ? `\\${text}` : `\\mathrm{${text}}`;
  // 正體、裡面有空白或非英文的字：一般的文字。
  else if (sty === "p" && [...text].length > 1 && /[^\x20-\x7e]|[A-Za-z]{2}/.test(text) && !/^[^A-Za-z\u00ff-\uffff]*$/.test(text)) tex = textMode(text);
  else tex = symbols(text);
  const color = child(child(el, "w:rPr"), "w:color")?.attrs["w:val"];
  return color && /^[0-9a-fA-F]{6}$/.test(color) && !/^0{6}$/.test(color) ? `\\textcolor{#${color.toLowerCase()}}{${tex}}` : tex;
}

const MAX_DEPTH = 60;
/** 一個容器（`m:e`、`m:num`、`m:oMath`…）裡面的內容。 */
function inside(el: El | undefined, depth: number): string {
  if (!el) return "";
  if (depth > MAX_DEPTH) return "";
  return join(el.children.map((c) => node(c, depth + 1))).trim();
}

const DELIMITERS: Record<string, string> = { "{": "\\{", "}": "\\}", "‖": "\\|", "⟨": "\\langle", "⟩": "\\rangle", "⌈": "\\lceil", "⌉": "\\rceil", "⌊": "\\lfloor", "⌋": "\\rfloor", "": "." };

function matrixRows(m: El, depth: number, separator = " & "): string {
  return m.children
    .filter((r) => r.tag === "m:mr")
    .map((r) => r.children.filter((c) => c.tag === "m:e").map((c) => inside(c, depth)).join(separator))
    .join(" \\\\ ");
}
/** 欄的對齊：每一欄一個（`count` 是連續幾欄一樣）。 */
function columnAligns(m: El): string[] {
  const out: string[] = [];
  for (const mc of child(child(m, "m:mPr"), "m:mcs")?.children ?? []) {
    const pr = child(mc, "m:mcPr");
    const count = Math.min(50, Math.max(1, parseInt(prop(pr, "m:count") ?? "1", 10) || 1));
    for (let i = 0; i < count; i++) out.push(prop(pr, "m:mcJc") ?? "center");
  }
  return out;
}

function node(el: El, depth: number): string {
  const e = () => inside(child(el, "m:e"), depth);
  const part = (tag: string) => inside(child(el, tag), depth);
  switch (el.tag) {
    case "m:r":
      return runTex(el);
    case "m:f": {
      const type = prop(child(el, "m:fPr"), "m:type");
      if (type === "noBar") return `\\genfrac{}{}{0pt}{}{${part("m:num")}}{${part("m:den")}}`;
      if (type === "lin") return `${group(part("m:num"))}/${group(part("m:den"))}`;
      return `\\frac{${part("m:num")}}{${part("m:den")}}`;
    }
    case "m:rad": {
      const deg = flag(child(el, "m:radPr"), "m:degHide") ? "" : part("m:deg");
      return `\\sqrt${deg ? `[${deg}]` : ""}{${e()}}`;
    }
    case "m:sSup":
      return `${group(e())}${sup(part("m:sup"))}`;
    case "m:sSub":
      return `${group(e())}${sub(part("m:sub"))}`;
    case "m:sSubSup":
      return `${group(e())}${sub(part("m:sub"))}${sup(part("m:sup"))}`;
    case "m:sPre":
      return `{}_{${part("m:sub")}}^{${part("m:sup")}}${group(e())}`;
    case "m:nary": {
      const pr = child(el, "m:naryPr");
      const chr = prop(pr, "m:chr") ?? "∫";
      const lower = flag(pr, "m:subHide") ? "" : part("m:sub");
      const upper = flag(pr, "m:supHide") ? "" : part("m:sup");
      return join([SYMBOLS[chr] ?? chr, lower ? `_{${lower}}` : "", upper ? `^{${upper}}` : "", " ", e()]);
    }
    case "m:limLow": {
      // pandoc 把 underbrace 寫成「下面放一個大括號」的極限。
      if (part("m:lim") === "⏟") return `\\underbrace{${e()}}`;
      return `${limitBase(el, depth)}_{${part("m:lim")}}`;
    }
    case "m:limUpp": {
      if (part("m:lim") === "⏞") return `\\overbrace{${e()}}`;
      return `${limitBase(el, depth)}^{${part("m:lim")}}`;
    }
    case "m:func":
      return join([part("m:fName"), " ", e()]);
    case "m:d": {
      const pr = child(el, "m:dPr");
      const beg = prop(pr, "m:begChr") ?? "(";
      const end = prop(pr, "m:endChr") ?? ")";
      const items = el.children.filter((c) => c.tag === "m:e");
      const only = items.length === 1 && items[0].children.length === 1 ? items[0].children[0] : undefined;
      if (only?.tag === "m:m") {
        // 括號包著表格：矩陣；只有左邊的大括號是分段函數。
        const env = beg === "{" && end === "" ? "cases" : beg === "(" && end === ")" ? "pmatrix" : beg === "[" && end === "]" ? "bmatrix" : beg === "|" && end === "|" ? "vmatrix" : beg === "‖" && end === "‖" ? "Vmatrix" : "";
        if (env) return `\\begin{${env}} ${matrixRows(only, depth)} \\end{${env}}`;
      }
      if (only?.tag === "m:f" && prop(child(only, "m:fPr"), "m:type") === "noBar" && beg === "(" && end === ")") {
        return `\\binom{${inside(child(only, "m:num"), depth)}}{${inside(child(only, "m:den"), depth)}}`;
      }
      const sep = prop(pr, "m:sepChr") ?? "|";
      const body = items.map((c) => inside(c, depth)).join(` \\middle${DELIMITERS[sep] ?? sep} `);
      return `\\left${DELIMITERS[beg] ?? beg} ${body} \\right${DELIMITERS[end] ?? end}`;
    }
    case "m:acc": {
      const chr = prop(child(el, "m:accPr"), "m:chr") ?? "\u0302";
      const body = e();
      const wide = [...body].length > 1;
      const cmd = chr === "\u0305" || chr === "\u0304" ? (wide ? "\\overline" : "\\bar") : chr === "\u0302" && wide ? "\\widehat" : chr === "\u0303" && wide ? "\\widetilde" : chr === "\u20d7" && wide ? "\\overrightarrow" : ACCENTS[chr];
      return cmd ? `${cmd}{${body}}` : body;
    }
    case "m:bar":
      return `${prop(child(el, "m:barPr"), "m:pos") === "top" ? "\\overline" : "\\underline"}{${e()}}`;
    case "m:groupChr": {
      const pr = child(el, "m:groupChrPr");
      const chr = prop(pr, "m:chr") ?? "⏟";
      const top = prop(pr, "m:pos") === "top";
      if (chr === "⏞" || chr === "⏟") return `${chr === "⏞" ? "\\overbrace" : "\\underbrace"}{${e()}}`;
      if (chr === "→") return `${top ? "\\overrightarrow" : "\\underrightarrow"}{${e()}}`;
      return e();
    }
    case "m:borderBox": {
      const pr = child(el, "m:borderBoxPr");
      const body = e();
      if (flag(pr, "m:strikeBLTR") && flag(pr, "m:strikeTLBR")) return `\\xcancel{${body}}`;
      if (flag(pr, "m:strikeBLTR")) return `\\cancel{${body}}`;
      if (flag(pr, "m:strikeTLBR")) return `\\bcancel{${body}}`;
      if (flag(pr, "m:strikeH")) return `\\sout{${body}}`;
      return ["m:hideTop", "m:hideBot", "m:hideLeft", "m:hideRight"].every((n) => flag(pr, n)) ? body : `\\boxed{${body}}`;
    }
    case "m:m": {
      const aligns = columnAligns(el);
      // 兩欄「右、左」：在等號對齊的多行算式。
      if (aligns.length === 2 && aligns[0] === "right" && aligns[1] === "left") return `\\begin{aligned} ${matrixRows(el, depth, " &")} \\end{aligned}`;
      return `\\begin{matrix} ${matrixRows(el, depth)} \\end{matrix}`;
    }
    case "m:eqArr": {
      const rows = el.children.filter((c) => c.tag === "m:e").map((c) => inside(c, depth));
      return `\\begin{aligned} ${rows.join(" \\\\ ")} \\end{aligned}`;
    }
    case "m:phant":
      return `\\phantom{${e()}}`;
    case "m:box":
      return e();
    default:
      // 屬性（…Pr）不是內容；其他不認得的元素照它裡面的內容輸出。
      if (el.tag.endsWith("Pr") || !el.tag.startsWith("m:")) return "";
      return inside(el, depth);
  }
}

/** 上下限的主體：函數名稱（lim、max）直接接上下限，其他的要 `\mathop`。 */
function limitBase(el: El, depth: number): string {
  const base = inside(child(el, "m:e"), depth);
  if (/^\\[a-zA-Z]+$/.test(base) || /^\\(over|under)brace\{/.test(base)) return base;
  return `\\mathop{${base}}\\limits`;
}

/** `<m:oMath>…</m:oMath>` → TeX；解析不了或沒有內容時回傳 null。 */
export function ommlToTex(omml: string): string | null {
  const root = parseXml(omml.trim());
  if (!root) return null;
  const maths = root.tag === "m:oMathPara" ? root.children.filter((c) => c.tag === "m:oMath") : root.tag === "m:oMath" ? [root] : [];
  const lines = maths.map((m) => inside(m, 0)).filter(Boolean);
  if (!lines.length) return null;
  const tex = lines.length === 1 ? lines[0] : `\\begin{gathered} ${lines.join(" \\\\ ")} \\end{gathered}`;
  return tex.replace(/ {2,}/g, " ").trim();
}
