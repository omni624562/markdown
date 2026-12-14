/**
 * Excel 儲存格的樣式（office-read.ts 讀 xl/styles.xml 時用）：顏色（RGB、佈景主題色加深淺、舊式的索引色）、
 * 框線、數字與日期的格式代碼。只有純函式，不碰 DOM，方便測試。
 */

/** 舊式的索引色（`<color indexed>`）：Excel 預設的 64 色。64 是「自動」的文字色，65 是背景。 */
const INDEXED = [
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
  "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
  "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
  "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
  "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
  "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];

/** Office 預設佈景主題的顏色（檔案沒有 theme1.xml 時用），順序和 `<color theme>` 的編號一樣。 */
export const DEFAULT_THEME = ["FFFFFF", "000000", "E7E6E6", "44546A", "4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47", "0563C1", "954F72"];

/** `<a:clrScheme>` 裡的顏色依檔案順序（dk1、lt1、dk2、lt2、accent1…6、hlink、folHlink）換成 `<color theme>` 的編號順序（前兩組要對調）。 */
export function themeOrder(scheme: readonly string[]): string[] {
  const [dk1, lt1, dk2, lt2, ...rest] = scheme;
  return [lt1, dk1, lt2, dk2, ...rest];
}

/** `<color>` 的屬性（rgb、theme、indexed、tint、auto）。 */
export interface ColorAttrs {
  rgb?: string | null;
  theme?: string | null;
  indexed?: string | null;
  tint?: string | null;
  auto?: string | null;
}

/** 換成 `#RRGGBB`；自動、認不得的顏色回傳 undefined（用預設的顏色）。 */
export function colorOf(attrs: ColorAttrs, theme: readonly string[] = DEFAULT_THEME): string | undefined {
  if (attrs.auto === "1" || attrs.auto === "true") return undefined;
  let hex: string | undefined;
  if (attrs.rgb && /^([0-9a-f]{2})?[0-9a-f]{6}$/i.test(attrs.rgb)) hex = attrs.rgb.slice(-6);
  else if (attrs.theme != null && attrs.theme !== "") hex = theme[Number(attrs.theme)];
  else if (attrs.indexed != null && attrs.indexed !== "") hex = INDEXED[Number(attrs.indexed)];
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  const tint = Number(attrs.tint ?? 0);
  return `#${(tint ? applyTint(hex, tint) : hex).toUpperCase()}`;
}

/** 照 Excel 的算法加深（負數）或變淺（正數）：在 HLS 色彩空間調整亮度。 */
export function applyTint(hex: string, tint: number): string {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r1, g1, b1].map((v) => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, "0")).join("");
}

/** 框線的樣式（`<left style>` 等）換成 CSS 的 border；沒有框線回傳 undefined。 */
export function borderCss(style: string | null | undefined, color = "#000000"): string | undefined {
  switch (style) {
    case "thin":
      return `1px solid ${color}`;
    case "hair":
      return `1px solid ${color}`;
    case "medium":
      return `2px solid ${color}`;
    case "thick":
      return `3px solid ${color}`;
    case "double":
      return `3px double ${color}`;
    case "dotted":
      return `1px dotted ${color}`;
    case "dashed":
    case "dashDot":
    case "dashDotDot":
      return `1px dashed ${color}`;
    case "mediumDashed":
    case "mediumDashDot":
    case "mediumDashDotDot":
    case "slantDashDot":
      return `2px dashed ${color}`;
    default:
      return undefined;
  }
}

/**
 * 字的大小（點）換成畫面上的像素：比 Excel 的 100% 小一點（和介面的 13px 對齊：11 點是 13px），
 * 但不小於 12px、不大於 32px（標題常用的 20、24 點看得出比內文大）。檔案裡常把內文設成 8、9 點（在 Excel 裡靠放大比例看），照比例縮小會看不清楚。
 */
export function sheetFontPixels(points: number): number {
  return Math.min(32, Math.max(12, Math.round(points * 1.2)));
}

/** 內建的數字格式（numFmtId → 格式代碼），日期另外處理。 */
export const BUILTIN_FORMATS: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  48: "##0.0E+0",
};

const COLORS: Record<string, string> = { red: "#FF0000", blue: "#0000FF", green: "#008000", magenta: "#FF00FF", cyan: "#00FFFF", yellow: "#FFFF00", black: "#000000", white: "#FFFFFF" };

/** 格式代碼依「;」分成正數、負數、零、文字四段（引號裡的不算）。 */
function sections(code: string): string[] {
  const out = [""];
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '"') quoted = !quoted;
    if (ch === "\\" && !quoted) {
      out[out.length - 1] += ch + (code[++i] ?? "");
      continue;
    }
    if (ch === ";" && !quoted) out.push("");
    else out[out.length - 1] += ch;
  }
  return out;
}

/**
 * 一段格式代碼拆成「字面文字」和「格式字元」：引號裡的、`\x` 是字面文字；`_x`（留空）換成空白；`*x`（填滿）拿掉；
 * `[Red]` 這類顏色另外回傳；`[$NT$-404]` 留下貨幣符號；其他方括號（地區、條件）拿掉。
 */
function tokens(section: string): { parts: { text: string; literal: boolean }[]; color?: string } {
  const parts: { text: string; literal: boolean }[] = [];
  let color: string | undefined;
  const push = (text: string, literal: boolean) => {
    const last = parts[parts.length - 1];
    if (last && last.literal === literal) last.text += text;
    else parts.push({ text, literal });
  };
  for (let i = 0; i < section.length; i++) {
    const ch = section[i];
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      push(section.slice(i + 1, end < 0 ? undefined : end), true);
      i = end < 0 ? section.length : end;
    } else if (ch === "\\") push(section[++i] ?? "", true);
    else if (ch === "_") {
      i++;
      push(" ", true);
    } else if (ch === "*") i++;
    else if (ch === "[") {
      const end = section.indexOf("]", i);
      const inner = section.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? section.length : end;
      if (COLORS[inner.toLowerCase()]) color = COLORS[inner.toLowerCase()];
      else if (inner.startsWith("$")) push(inner.slice(1).split("-")[0], true);
      else if (/^(h+|m+|s+)$/i.test(inner)) push(inner, false);
    } else push(ch, false);
  }
  return { parts, color };
}

/** 千分位。 */
function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * 依格式代碼顯示數字（`#,##0.00`、`0%`、`NT$#,##0`、`#,##0;[Red](#,##0)`、`0.00E+00` 等）。
 * 「通用格式」、文字格式、分數這類不處理的回傳 null（照原本的數字顯示）。
 */
export function formatNumber(value: number, code: string): { text: string; color?: string } | null {
  if (!Number.isFinite(value) || !code || /^(general|@)$/i.test(code.trim())) return null;
  const all = sections(code);
  let section = all[0];
  let sign = value < 0 ? "-" : "";
  if (value < 0 && all.length > 1 && all[1] !== "") {
    section = all[1];
    sign = "";
  } else if (value === 0 && all.length > 2 && all[2] !== "") section = all[2];
  const { parts, color } = tokens(section);
  const raw = parts.filter((p) => !p.literal).map((p) => p.text).join("");
  if (/general/i.test(raw)) return null;
  if (/\?\/|#\/|\d\/\d/.test(raw)) return null;
  // 數字的位置：第一段由 0、#、?、逗號、小數點、E+ 組成的格式字元。
  const pattern = /[0#?][0#?,]*(?:\.[0#?]*)?(?:[Ee][+-][0#]+)?|\.[0#?]+(?:[Ee][+-][0#]+)?/;
  let abs = Math.abs(value);
  if (raw.includes("%")) abs *= 100;
  let done = false;
  let out = "";
  for (const p of parts) {
    if (p.literal || done) {
      out += p.text;
      continue;
    }
    const m = pattern.exec(p.text);
    if (!m) {
      out += p.text;
      continue;
    }
    out += p.text.slice(0, m.index) + numberPart(abs, m[0]) + p.text.slice(m.index + m[0].length);
    done = true;
  }
  if (!done) return null;
  return { text: sign + out, color };
}

function numberPart(abs: number, pattern: string): string {
  const exp = /[Ee][+-]([0#]+)$/.exec(pattern);
  const body = exp ? pattern.slice(0, exp.index) : pattern;
  const [intPat, fracPat = ""] = body.split(".");
  // 整數部分最後面的逗號：每一個除以 1000。
  let scaled = abs;
  for (let i = intPat.length - 1; i >= 0 && intPat[i] === ","; i--) scaled /= 1000;
  const maxFrac = (fracPat.match(/[0#?]/g) ?? []).length;
  const minFrac = (fracPat.match(/0/g) ?? []).length;
  const trim = (s: string) => {
    if (!s.includes(".")) return s;
    let [i, f] = s.split(".");
    while (f.length > minFrac && f.endsWith("0")) f = f.slice(0, -1);
    return f ? `${i}.${f}` : i;
  };
  if (exp) {
    const [mant, e] = scaled.toExponential(maxFrac).split("e");
    const n = Number(e);
    return `${trim(mant)}E${n < 0 ? "-" : "+"}${String(Math.abs(n)).padStart(exp[1].length, "0")}`;
  }
  let [int, frac = ""] = trim(scaled.toFixed(maxFrac)).split(".");
  const minInt = (intPat.match(/0/g) ?? []).length;
  if (int === "0" && minInt === 0 && frac) int = "";
  int = int.padStart(minInt, "0");
  if (/[0#?],[0#?]/.test(intPat)) int = group(int);
  return frac ? `${int}.${frac}` : int;
}

const WEEK_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// i18n-ignore：格式代碼 aaa、上午/下午 本身就是中文的顯示方式，和介面語言無關。
const WEEK_ZH = ["日", "一", "二", "三", "四", "五", "六"];

/**
 * 依格式代碼顯示日期與時間（`yyyy/m/d`、`m月d日`、`hh:mm`、`yyyy-mm-dd ddd`、`上午/下午 hh:mm` 等）。
 * 序號是 1900 年制（Excel 預設）。
 */
export function formatDate(serial: number, code: string): string {
  const section = sections(code)[0];
  const { parts } = tokens(section);
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const Y = d.getUTCFullYear();
  const M = d.getUTCMonth() + 1;
  const D = d.getUTCDate();
  let h = d.getUTCHours();
  const mi = d.getUTCMinutes();
  const s = d.getUTCSeconds();
  const raw = parts.filter((p) => !p.literal).map((p) => p.text).join("");
  const twelve = /AM\/PM|A\/P|上午\/下午/i.test(raw);
  const pm = h >= 12;
  if (twelve) h = h % 12 || 12;
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  // 先切成記號，再決定 m 是月還是分（緊接在 h 後面或 s 前面的是分）。
  const toks: { t: string; lit: boolean }[] = [];
  for (const p of parts) {
    if (p.literal) {
      toks.push({ t: p.text, lit: true });
      continue;
    }
    const re = /AM\/PM|A\/P|上午\/下午|y+|m+|d+|h+|s+|e+|a{3,4}|\.0+|./gi;
    for (const m of p.text.match(re) ?? []) toks.push({ t: m, lit: false });
  }
  const isUnit = (t: string, ch: string) => !!t && t[0].toLowerCase() === ch;
  return toks
    .map((tok, i) => {
      if (tok.lit) return tok.t;
      const t = tok.t;
      const lower = t.toLowerCase();
      // i18n-ignore：格式代碼裡寫的就是「上午/下午」。
      if (/^(am\/pm|a\/p|上午\/下午)$/i.test(t)) return t === "上午/下午" ? (pm ? "下午" : "上午") : lower === "a/p" ? (pm ? "P" : "A") : pm ? "PM" : "AM";
      if (lower[0] === "y" || lower[0] === "e") return lower.length <= 2 && lower[0] === "y" ? pad(Y % 100, 2) : String(Y);
      if (lower[0] === "m") {
        const prev = toks.slice(0, i).reverse().find((x) => !x.lit && /[a-z]/i.test(x.t));
        const next = toks.slice(i + 1).find((x) => !x.lit && /[a-z]/i.test(x.t));
        const minute = (prev && isUnit(prev.t, "h")) || (next && isUnit(next.t, "s"));
        if (minute) return lower.length >= 2 ? pad(mi, 2) : String(mi);
        if (lower.length >= 4) return new Date(Date.UTC(2000, M - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" });
        if (lower.length === 3) return new Date(Date.UTC(2000, M - 1, 1)).toLocaleString("en", { month: "short", timeZone: "UTC" });
        return lower.length === 2 ? pad(M, 2) : String(M);
      }
      if (lower[0] === "d") {
        const w = d.getUTCDay();
        if (lower.length >= 4) return WEEK_EN[w];
        if (lower.length === 3) return WEEK_EN[w].slice(0, 3);
        return lower.length === 2 ? pad(D, 2) : String(D);
      }
      // i18n-ignore：格式代碼 aaaa 是中文的星期。
      if (lower === "aaaa") return `星期${WEEK_ZH[d.getUTCDay()]}`;
      if (lower === "aaa") return WEEK_ZH[d.getUTCDay()];
      if (lower[0] === "h") return lower.length >= 2 ? pad(h, 2) : String(h);
      if (lower[0] === "s") return lower.length >= 2 ? pad(s, 2) : String(s);
      if (lower.startsWith(".0")) return "." + pad(Math.round((ms % 1000) / 10 ** (3 - (t.length - 1))), t.length - 1);
      return t;
    })
    .join("");
}
