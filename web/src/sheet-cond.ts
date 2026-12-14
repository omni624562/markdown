/**
 * Excel 的設定格式化的條件（`<conditionalFormatting><cfRule>`）與資料驗證的清單（`<dataValidation type="list">`）。
 * 讀檔（office-read.ts）只把規則記下來，畫表格時才照目前的值算（修改儲存格後重畫，顏色跟著變）。
 *
 * 認得的條件：儲存格的值（大於、介於、等於…）、包含／開頭／結尾是某些文字、空白、錯誤、重複／唯一的值、
 * 前幾名／後幾名、高於／低於平均、色階、資料橫條。用公式判斷的條件、圖示集不畫。
 */

/** 一個範圍（從 0 開始；整欄、整列的範圍右下角很大，用的時候再限制在有資料的地方）。 */
export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** 條件成立時套用的樣式（styles.xml 的 `<dxfs><dxf>`）。 */
export interface CondFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
}

/** 算出來的一格的樣式：條件的樣式，加上資料橫條（長度是格子寬度的百分比）。 */
export interface CondStyle extends CondFormat {
  bar?: { width: number; color: string };
}

/** 色階、資料橫條的端點：`min`、`max`、`num`、`percent`、`percentile`。 */
export interface CondPoint {
  type: string;
  val?: string;
}

export interface CondRule {
  type: string;
  priority: number;
  stopIfTrue?: boolean;
  operator?: string;
  formulas: string[];
  text?: string;
  format?: CondFormat;
  rank?: number;
  percent?: boolean;
  bottom?: boolean;
  aboveAverage?: boolean;
  equalAverage?: boolean;
  stdDev?: number;
  scale?: { points: CondPoint[]; colors: string[] };
  bar?: { points: CondPoint[]; color: string };
}

export interface CondBlock {
  areas: Area[];
  rules: CondRule[];
}

/** 一格的值：顯示的文字，數字時另外給數值。 */
export interface CellValue {
  text: string;
  number?: number;
}

/** 欄的字母換成從 0 開始的索引（`A` → 0）。 */
function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 範圍的參照：`A1`、`$A$1:$C$9`、整欄 `A:C`、整列 `2:5`。 */
export function parseArea(ref: string, maxRows: number, maxCols: number): Area | null {
  const [a, b = a] = ref.replace(/\$/g, "").trim().split(":");
  const part = (s: string): { row?: number; col?: number } | null => {
    const m = /^([A-Za-z]{0,3})(\d*)$/.exec(s);
    if (!m || (!m[1] && !m[2])) return null;
    return { col: m[1] ? colIndex(m[1]) : undefined, row: m[2] ? Number(m[2]) - 1 : undefined };
  };
  const from = part(a);
  const to = part(b);
  if (!from || !to) return null;
  return { top: from.row ?? 0, left: from.col ?? 0, bottom: to.row ?? maxRows - 1, right: to.col ?? maxCols - 1 };
}

/** `sqref`：用空白分開的好幾個範圍。 */
export function parseSqref(sqref: string, maxRows: number, maxCols: number): Area[] {
  return sqref
    .split(/\s+/)
    .filter(Boolean)
    .map((r) => parseArea(r, maxRows, maxCols))
    .filter((a): a is Area => !!a);
}

/** 條件裡的值：數字、用引號括起來的文字、儲存格的參照（相對參照照範圍左上角位移）。認不出來是 null。 */
function operand(formula: string, row: number, col: number, origin: Area, value: (r: number, c: number) => CellValue): CellValue | null {
  const f = formula.trim().replace(/^=/, "");
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(f)) return { text: f, number: Number(f) };
  const quoted = /^"((?:[^"]|"")*)"$/.exec(f);
  if (quoted) return { text: quoted[1].replace(/""/g, '"') };
  const ref = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(f);
  if (ref) {
    const c = colIndex(ref[2]) + (ref[1] ? 0 : col - origin.left);
    const r = Number(ref[4]) - 1 + (ref[3] ? 0 : row - origin.top);
    return r >= 0 && c >= 0 ? value(r, c) : null;
  }
  return null;
}

/** 比較兩個值（都是數字時比數字，不然不分大小寫比文字；數字比文字小，和 Excel 一樣）。 */
function compare(a: CellValue, b: CellValue): number {
  if (a.number !== undefined && b.number !== undefined) return a.number - b.number;
  if (a.number !== undefined) return -1;
  if (b.number !== undefined) return 1;
  const x = a.text.toLowerCase();
  const y = b.text.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

const ERRORS = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!)$/;

/** 排好的數字裡第 p 個百分位數（和 Excel 的 PERCENTILE 一樣內插）。 */
function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const at = Math.min(1, Math.max(0, p)) * (sorted.length - 1);
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
}

/** 色階、資料橫條的端點換成數字。 */
function pointValue(p: CondPoint, sorted: number[]): number {
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const v = Number(p.val);
  switch (p.type) {
    case "min":
    case "autoMin":
      return min;
    case "max":
    case "autoMax":
      return max;
    case "percent":
      return min + ((max - min) * (Number.isFinite(v) ? v : 0)) / 100;
    case "percentile":
      return percentile(sorted, (Number.isFinite(v) ? v : 50) / 100);
    default:
      return Number.isFinite(v) ? v : p.type === "num" ? 0 : min;
  }
}

function mix(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** 色階：值在兩個（或三個）端點之間的顏色。 */
function scaleColor(v: number, stops: number[], colors: string[]): string {
  if (v <= stops[0]) return colors[0];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i]) {
      const span = stops[i] - stops[i - 1];
      return mix(colors[i - 1], colors[i], span > 0 ? (v - stops[i - 1]) / span : 1);
    }
  }
  return colors[colors.length - 1];
}

/**
 * 算出每一格要套的條件樣式（鍵是 `列,欄`）。`rows`、`cols` 是有資料的範圍（整欄的規則只算到這裡）。
 * 優先順序小的規則先套；同一種樣式（例如底色）先套到的算數，`stopIfTrue` 成立時這一格不再看後面的規則。
 */
export function conditionalStyles(blocks: readonly CondBlock[], value: (r: number, c: number) => CellValue, rows: number, cols: number): Map<string, CondStyle> {
  const out = new Map<string, CondStyle>();
  const stopped = new Set<string>();
  const ordered = blocks.flatMap((block) => block.rules.map((rule) => ({ rule, areas: block.areas }))).sort((a, b) => a.rule.priority - b.rule.priority);
  for (const { rule, areas } of ordered) {
    const cells: { r: number; c: number; v: CellValue; origin: Area }[] = [];
    for (const area of areas)
      for (let r = area.top; r <= Math.min(area.bottom, rows - 1); r++)
        for (let c = area.left; c <= Math.min(area.right, cols - 1); c++) cells.push({ r, c, v: value(r, c), origin: areas[0] });
    const numbers = cells.flatMap((x) => (x.v.number !== undefined ? [x.v.number] : [])).sort((a, b) => a - b);
    const test = matcher(rule, cells, numbers, value);
    if (!test) continue;
    for (const cell of cells) {
      const key = `${cell.r},${cell.c}`;
      if (stopped.has(key)) continue;
      const style = test(cell);
      if (!style) continue;
      const current = out.get(key) ?? {};
      for (const [k, v] of Object.entries(style) as [keyof CondStyle, never][]) if (v !== undefined && current[k] === undefined) current[k] = v;
      out.set(key, current);
      if (rule.stopIfTrue) stopped.add(key);
    }
  }
  return out;
}

type Cell = { r: number; c: number; v: CellValue; origin: Area };

/** 規則換成判斷一格的函式（成立時回傳樣式）；認不得的規則是 null。 */
function matcher(rule: CondRule, cells: Cell[], numbers: number[], value: (r: number, c: number) => CellValue): ((cell: Cell) => CondStyle | null) | null {
  const format = rule.format ?? {};
  const when = (ok: (cell: Cell) => boolean) => (cell: Cell) => (ok(cell) ? format : null);
  const lower = (s: string) => s.toLowerCase();
  const text = lower(rule.text ?? "");
  switch (rule.type) {
    case "cellIs": {
      const op = rule.operator ?? "equal";
      return (cell) => {
        if (cell.v.text === "" && cell.v.number === undefined) return null;
        const [a, b] = rule.formulas.map((f) => operand(f, cell.r, cell.c, cell.origin, value));
        if (!a) return null;
        const x = compare(cell.v, a);
        const ok: Record<string, () => boolean> = {
          equal: () => x === 0,
          notEqual: () => x !== 0,
          greaterThan: () => x > 0,
          lessThan: () => x < 0,
          greaterThanOrEqual: () => x >= 0,
          lessThanOrEqual: () => x <= 0,
          between: () => !!b && x >= 0 && compare(cell.v, b) <= 0,
          notBetween: () => !!b && (x < 0 || compare(cell.v, b) > 0),
        };
        return ok[op]?.() ? format : null;
      };
    }
    case "containsText":
      return when((cell) => lower(cell.v.text).includes(text));
    case "notContainsText":
      return when((cell) => !lower(cell.v.text).includes(text));
    case "beginsWith":
      return when((cell) => lower(cell.v.text).startsWith(text));
    case "endsWith":
      return when((cell) => lower(cell.v.text).endsWith(text));
    case "containsBlanks":
      return when((cell) => !cell.v.text.trim());
    case "notContainsBlanks":
      return when((cell) => !!cell.v.text.trim());
    case "containsErrors":
      return when((cell) => ERRORS.test(cell.v.text));
    case "notContainsErrors":
      return when((cell) => !ERRORS.test(cell.v.text));
    case "duplicateValues":
    case "uniqueValues": {
      const counts = new Map<string, number>();
      for (const cell of cells) if (cell.v.text) counts.set(lower(cell.v.text), (counts.get(lower(cell.v.text)) ?? 0) + 1);
      const dup = rule.type === "duplicateValues";
      return when((cell) => !!cell.v.text && (counts.get(lower(cell.v.text))! > 1) === dup);
    }
    case "top10": {
      if (!numbers.length) return null;
      const rank = Math.max(1, rule.rank ?? 10);
      const n = Math.min(numbers.length, rule.percent ? Math.max(1, Math.floor((numbers.length * rank) / 100)) : rank);
      const limit = rule.bottom ? numbers[n - 1] : numbers[numbers.length - n];
      return when((cell) => cell.v.number !== undefined && (rule.bottom ? cell.v.number <= limit : cell.v.number >= limit));
    }
    case "aboveAverage": {
      if (!numbers.length) return null;
      const avg = numbers.reduce((a, b) => a + b, 0) / numbers.length;
      const sd = Math.sqrt(numbers.reduce((a, b) => a + (b - avg) ** 2, 0) / numbers.length);
      const above = rule.aboveAverage !== false;
      const line = avg + (above ? 1 : -1) * (rule.stdDev ?? 0) * sd;
      return when((cell) => {
        const v = cell.v.number;
        if (v === undefined) return false;
        if (rule.equalAverage && v === line) return true;
        return above ? v > line : v < line;
      });
    }
    case "colorScale": {
      const scale = rule.scale;
      if (!scale || !numbers.length || scale.colors.length < 2 || scale.points.length !== scale.colors.length) return null;
      const stops = scale.points.map((p) => pointValue(p, numbers));
      return (cell) => (cell.v.number === undefined ? null : { fill: scaleColor(cell.v.number, stops, scale.colors) });
    }
    case "dataBar": {
      const bar = rule.bar;
      if (!bar || !numbers.length) return null;
      const lo = pointValue(bar.points[0] ?? { type: "min" }, numbers);
      const hi = pointValue(bar.points[1] ?? { type: "max" }, numbers);
      return (cell) => {
        const v = cell.v.number;
        if (v === undefined) return null;
        const ratio = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 1;
        // 和 Excel 預設的一樣：最短 10%、最長 90%。
        return { bar: { width: Math.round(10 + ratio * 80), color: bar.color } };
      };
    }
    default:
      return null;
  }
}

/** 資料驗證的清單：哪些範圍、可以選的值、輸入清單以外的值時要不要擋下來。 */
export interface ListRule {
  areas: Area[];
  values: string[];
  strict: boolean;
}

/** 這一格的下拉清單（沒有時是 undefined）。 */
export function listAt(lists: readonly ListRule[] | undefined, row: number, col: number): ListRule | undefined {
  return lists?.find((l) => l.areas.some((a) => row >= a.top && row <= a.bottom && col >= a.left && col <= a.right));
}
