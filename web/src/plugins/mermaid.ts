import type { PreviewPlugin } from "../preview.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { blockRemoteInMermaid, blockRemoteInSvg } from "../remote-images.ts";
import { isDark } from "../palette.ts";
import { pageScale, topDown } from "../mermaid-blocks.ts";
import { viewBoxSize } from "../svg-image.ts";

type Mermaid = typeof import("mermaid").default;

let mermaidPromise: Promise<Mermaid> | null = null;
/** 目前 Mermaid 照哪一組設定初始化的（主題、封鎖遠端圖片、連線與心智圖的預設）；也是快取的索引。 */
let initialized = "";

/**
 * 設定裡會原封不動放進 CSS 的項目：可以寫 `url(…)` 去下載遠端圖片。封鎖遠端圖片時不讓圖裡的設定改。
 * （主題變數不用鎖：Mermaid 只收不含 `:`、`/` 的值，寫不出網址。）
 */
const CSS_CONFIG_KEYS = ["themeCSS", "fontFamily", "altFontFamily"];

/** 深色主題的圓餅圖：每一塊的顏色（中等亮度，白字看得清楚）、白色的字、和背景分得開的框線。 */
const DARK_PIE: Record<string, string> = {
  ...Object.fromEntries(
    ["#4f7fd1", "#2f9e8f", "#c98a2b", "#b5598c", "#7b68c8", "#5a9e4b", "#c75f4e", "#3f93b5", "#a08a2e", "#8f6fb0", "#4a9a78", "#b07050"].map((c, i) => [`pie${i + 1}`, c]),
  ),
  pieSectionTextColor: "#ffffff",
  pieStrokeColor: "#1c2420",
  pieOuterStrokeColor: "#8a9590",
};

/**
 * 深色主題的心智圖：內建的分支顏色接近黑色、深紫，在深色背景上幾乎看不到。換成和圓餅圖同一組顏色
 *（中等亮度，上面的白字看得清楚）。時間軸等用同一組色階（cScale）的圖也一起改。
 */
const DARK_SCALE: Record<string, string> = Object.fromEntries(
  ["#4f7fd1", "#2f9e8f", "#c98a2b", "#b5598c", "#7b68c8", "#5a9e4b", "#c75f4e", "#3f93b5", "#a08a2e", "#8f6fb0", "#4a9a78", "#b07050"].flatMap((c, i) => [
    [`cScale${i}`, c],
    [`cScaleLabel${i}`, "#ffffff"],
    [`cScaleInv${i}`, "#e6ebe8"],
  ]),
);

/** 圓餅圖第二塊以後的顏色（第一塊用強調色）。淺色、深色各一組。 */
const PIE_LIGHT = ["#d9902f", "#4f86d6", "#b65f9a", "#7a6fd0", "#3fa3a0", "#c75f4e", "#8a9a3c", "#8f6fb0", "#4a9a78", "#b07050", "#5d7fa8"];
const PIE_DARK = ["#c98a2b", "#4f7fd1", "#b5598c", "#7b68c8", "#2f9e8f", "#c75f4e", "#a08a2e", "#8f6fb0", "#4a9a78", "#b07050", "#3f93b5"];

type Rgb = [number, number, number];
/** 把 CSS 的顏色（變數、`light-dark()`、`color-mix()` 都可以）換成 RGB：請瀏覽器算出實際的顏色再讀回來。 */
function cssColor(value: string, fallback: Rgb, light = false): Rgb {
  const probe = document.createElement("span");
  probe.style.color = value;
  if (light) {
    probe.style.colorScheme = "light";
    // 打包後 `light-dark()` 換成這兩個開關變數（lightningcss）：一樣切到淺色。
    probe.style.setProperty("--lightningcss-light", "initial");
    probe.style.setProperty("--lightningcss-dark", " ");
  }
  probe.style.display = "none";
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return fallback;
  ctx.fillStyle = "#010203";
  ctx.fillStyle = computed;
  const hex = /^#([0-9a-f]{6})$/i.exec(String(ctx.fillStyle))?.[1];
  if (!hex || hex === "010203") return fallback;
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}
/**
 * 配色變數在樣式表裡原本的寫法（`light-dark(淺色, 深色)`）。介面是深色、但要淺色的顏色時（印在白紙上的圖）用：
 * 根元素上的變數已經算成深色的那一個，要回樣式表找原本的寫法，再指定淺色算一次。
 */
function declared(name: string): string {
  const root = document.documentElement;
  let found = "";
  const scan = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        const value = rule.style.getPropertyValue(name);
        if (value && root.matches(rule.selectorText)) found = value;
      }
      if ("cssRules" in rule) scan((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      scan(sheet.cssRules);
    } catch {
      // 讀不到的樣式表（別的來源）：跳過。
    }
  }
  return root.style.getPropertyValue(name) || found || `var(${name})`;
}
const hex = (c: Rgb) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
/** `a` 佔 `ratio`，其餘是 `b`。 */
const mix = (a: Rgb, b: Rgb, ratio: number) => hex(a.map((n, i) => n * ratio + b[i] * (1 - ratio)) as Rgb);

/**
 * 跟著 oMarker 配色的圖表顏色：方塊用淡淡的強調色、框線用強調色，文字、連線、背景用介面的顏色。
 * 換配色、強調色、明暗時 `paletteKey` 會變，圖就重畫。算成固定的色碼交給 Mermaid（不是用 CSS 變數）：
 * 複製成圖片、放大、匯出的 HTML 離開了頁面，顏色也要一樣。
 */
function paletteVariables(dark: boolean, paper = false): Record<string, string> {
  const light = (c: Rgb) => c[0] + c[1] + c[2] > 384;
  // 印在白紙上（`paper`）：背景是白的，其他用配色的淺色版；配色只有深色的（文字是淺的）就用預設的深色字。
  const pick = (name: string, fallback: Rgb, wantLight: boolean) => {
    const color = cssColor(paper ? declared(name) : `var(${name})`, fallback, paper);
    return paper && light(color) !== wantLight ? fallback : color;
  };
  const bg: Rgb = paper ? [255, 255, 255] : cssColor("var(--bg)", dark ? [28, 36, 32] : [255, 255, 255]);
  const fg = pick("--fg", dark ? [230, 235, 232] : [30, 32, 36], dark);
  const accent = cssColor(paper ? declared("--accent") : "var(--accent)", dark ? [92, 192, 138] : [46, 125, 79], paper);
  const border = pick("--border", dark ? [70, 80, 75] : [215, 220, 217], !dark);
  const text = hex(fg);
  const note = dark ? "#4d4521" : "#fff3b0";
  // 圓餅圖的字是白的：強調色太亮（深色主題的強調色通常很亮）就壓暗一點。
  const pie1 = dark ? mix(accent, bg, 0.72) : hex(accent);
  return {
    background: hex(bg),
    mainBkg: mix(accent, bg, dark ? 0.2 : 0.13),
    nodeBorder: mix(accent, bg, 0.65),
    primaryBorderColor: mix(accent, bg, 0.45),
    lineColor: mix(fg, bg, 0.65),
    textColor: text,
    titleColor: text,
    primaryTextColor: text,
    actorTextColor: text,
    clusterBkg: mix(fg, bg, 0.05),
    clusterBorder: hex(border),
    noteBkgColor: note,
    noteBorderColor: dark ? "#7d7235" : "#d9c45a",
    noteTextColor: text,
    sectionBkgColor: mix(accent, bg, 0.08),
    altSectionBkgColor: hex(bg),
    gridColor: hex(border),
    erMarkerFill: hex(bg),
    ...Object.fromEntries([pie1, ...(dark ? PIE_DARK : PIE_LIGHT)].map((c, i) => [`pie${i + 1}`, c])),
    // 心智圖的中心（也是 Git 圖的主線）用強調色。
    git0: pie1,
    // 心智圖、時間軸的分支用同一組顏色（上面是白字）。
    ...Object.fromEntries(
      [pie1, ...(dark ? PIE_DARK : PIE_LIGHT)].flatMap((c, i) => [
        [`cScale${i}`, c],
        [`cScaleLabel${i}`, "#ffffff"],
        [`cScaleInv${i}`, text],
      ]),
    ),
    pieStrokeColor: hex(bg),
    pieOuterStrokeColor: hex(border),
    pieTitleTextColor: text,
    pieLegendTextColor: text,
    pieSectionTextColor: "#ffffff",
  };
}

/** 第一次遇到流程圖時才下載 Mermaid（檔案很大）。 */
async function loadMermaid(block: boolean, paper = false): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then((m) => m.default);
  const mermaid = await mermaidPromise;
  const { diagramCurve, mindmapLayout, diagramColors } = look();
  // 印在白紙上的圖（匯出 Word）：介面是深色時也畫成淺色的，背景是白的。
  const want = `${mermaidTheme()}|${block ? 1 : 0}${paper ? "|paper" : ""}`;
  if (initialized !== want) {
    // 封鎖遠端圖片時，圖裡的 `%%{init}%%` 與開頭的 `config:` 不能改 `themeCSS`、`fontFamily`
    // （Mermaid 的 secure 清單：解析完設定才拿掉，跳脫字元等寫法也擋得住），標籤裡的 `<img>` 也不畫。
    const remote = block ? { secure: CSS_CONFIG_KEYS } : { imageLabels: true };
    // 預設的樣子不用給：沒指定時每一種圖用自己的預設（狀態圖的連線就和流程圖不同）。
    const curve = diagramCurve === "basis" ? { curve: diagramCurve } : {};
    const mindmap = mindmapLayout === "layered" ? { mindmap: { layout: mindmapLayout } } : {};
    const dark = !paper && darkNow();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "classic-dark" : "classic",
      // 深色主題內建的圓餅圖顏色幾乎是黑的，分不出哪一塊是哪一塊：換成在深色背景上分得清楚的顏色。
      ...(diagramColors === "palette" ? { themeVariables: paletteVariables(dark, paper) } : dark ? { themeVariables: { ...DARK_PIE, ...DARK_SCALE } } : {}),
      // 甘特圖內建的字只有 11px，比文件的內文小很多：放大，長條跟著加高。
      gantt: { fontSize: 14, sectionFontSize: 14, barHeight: 26, barGap: 6 },
      ...curve,
      ...mindmap,
      ...remote,
    });
    initialized = want;
  }
  return mermaid;
}

let seq = 0;
const cache = new Map<string, string>();

/**
 * 目前是不是深色：記下來，明暗、配色或系統設定改了才重新判斷。每張流程圖都問一次的話，
 * 每次都要重算整頁的樣式（流程圖多的文件每次重畫多花好幾十毫秒）。
 */
let dark: boolean | null = null;
let colors: string | null = null;
let watcher: MutationObserver | null = null;
function watchTheme(): void {
  // 剛改了明暗或配色、馬上重畫時，觀察者的通知還沒送到：先看有沒有還沒處理的改動。
  if (watcher?.takeRecords().length) dark = colors = null;
  if (!watcher && typeof document !== "undefined") {
    watcher = new MutationObserver(() => (dark = colors = null));
    watcher.observe(document.documentElement, { attributes: true });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => (dark = colors = null));
  }
}
function darkNow(): boolean {
  watchTheme();
  dark ??= isDark();
  return dark;
}
/** 目前配色的顏色（強調色、背景、文字、框線）：變了，跟著配色的圖要重畫。 */
function paletteKey(): string {
  watchTheme();
  if (colors === null) {
    const style = getComputedStyle(document.documentElement);
    colors = ["--accent", "--bg", "--fg", "--border", "color-scheme"].map((name) => style.getPropertyValue(name).trim()).join(",");
  }
  return colors;
}

/** 目前流程圖的樣子（深淺色主題，加上設定裡連線與心智圖的預設）；改變時要重畫。 */
export function mermaidTheme(): string {
  const { diagramCurve, mindmapLayout, diagramColors } = look();
  return `${darkNow() ? "dark" : "light"}|${diagramCurve}|${mindmapLayout}|${diagramColors === "palette" ? paletteKey() : "classic"}`;
}

/** 設定裡的預設樣子：連線（直角或曲線）、心智圖往哪裡長。圖裡自己寫的設定優先。 */
export interface DiagramLook {
  diagramCurve: "rounded" | "basis";
  mindmapLayout: "tree" | "layered";
  /** 顏色跟著 oMarker 的配色，或用 Mermaid 原本的顏色。 */
  diagramColors: "palette" | "classic";
}
let look: () => DiagramLook = () => ({ diagramCurve: "rounded", mindmapLayout: "tree", diagramColors: "palette" });

/** 目前是否封鎖遠端圖片（設定「封鎖遠端圖片」，由主程式提供）。 */
let blockRemote: () => boolean = () => false;

/**
 * 封鎖遠端圖片時，流程圖裡的遠端圖片與 CSS 網址也要拿掉：繪圖前改掉原始碼、鎖住 `themeCSS` 等設定，
 * 畫好的 SVG 放進畫面前再過濾一次（見 remote-images.ts）。
 */
/** 甘特圖：匯出（還沒放進畫面）時的寬度、最窄畫多寬、多寬才放得下完整的日期。 */
const GANTT_EXPORT_WIDTH = 900;
const GANTT_MIN_WIDTH = 400;
const GANTT_FULL_DATE_WIDTH = 880;
const GANTT = /^\s*(---[\s\S]*?---\s*)?(%%.*\n\s*)*gantt\b/;
const GANTT_TICK = /(<g class="tick"[^>]*>(?:(?!<\/g>)[\s\S])*?<text [^>]*?font-size=")10(")/g;
/** 預覽的寬度變了多少（px）才重畫甘特圖。 */
const GANTT_REDRAW = 40;

export function setMermaidBlockRemote(fn: () => boolean, options?: () => DiagramLook): void {
  blockRemote = fn;
  if (options) look = options;
}

/**
 * 把 Mermaid 原始碼畫成 SVG（同樣的原始碼、主題與字型只畫一次）。語法錯誤時丟出例外。
 * `host` 是圖要放的地方：照它的字型量文字，方塊才會和顯示時一樣寬（預覽換了文件字型，例如等寬、楷體時，
 * 照介面的字型量的話長的標籤會超出方塊）。
 * `paper`：圖要放在白紙上（匯出 Word），介面是深色時也畫成淺色的。
 */
export async function renderMermaid(code: string, host?: Element, block = blockRemote(), hostWidth?: number, paper = false): Promise<string> {
  const mermaid = await loadMermaid(block, paper);
  // Mermaid 13 不把圖放進頁面量字，改用畫布量：要給實際的字型名稱（"inherit" 量不出來，方塊會太窄）。
  const target = host?.isConnected ? host : document.body;
  const fontFamily = getComputedStyle(target).fontFamily;
  const isGantt = GANTT.test(code);
  // 甘特圖照版面的寬度畫：寬度不同就是不同的圖。
  const width = isGantt ? Math.round(hostWidth ?? target.getBoundingClientRect().width) || GANTT_EXPORT_WIDTH : 0;
  const key = `${initialized}\u0000${fontFamily}\u0000${width}\u0000${code}`;
  let svg = cache.get(key);
  if (svg === undefined) {
    // 甘特圖照版面實際的寬度畫（照固定的寬度畫再縮放，字會被縮小）。日期軸大約有十格：寬度不夠放完整的日期時
    // 只寫月和日，不然會疊在一起（圖裡自己寫了 axisFormat 的照圖裡的）。
    const gantt = isGantt
      ? { gantt: { useWidth: Math.max(Math.min(width, 1600), GANTT_MIN_WIDTH), ...(width < GANTT_FULL_DATE_WIDTH ? { axisFormat: "%m-%d" } : {}) } }
      : {};
    ({ svg } = await mermaid.render(`mermaid-${++seq}`, block ? blockRemoteInMermaid(code) : code, { config: { fontFamily, ...gantt } }));
    // 日期軸的字固定是 10px，和 14px 的工作名稱差太多：放大到 12px。
    if (isGantt) svg = svg.replace(GANTT_TICK, "$112$2");
    if (block) svg = blockRemoteInSvg(svg);
    if (cache.size >= 100) cache.clear();
    cache.set(key, svg);
  }
  return svg;
}

/** 一頁放得下多大的圖（px）。 */
export interface PageSize {
  width: number;
  height: number;
}
/** 縮到比這個倍數還小，圖裡的字（原本 12 點）就小於 8 點：橫向的流程圖改成由上往下試試。 */
const READABLE_SCALE = 0.65;

/**
 * 畫成放在紙上（Word、PDF）的樣子：白紙的顏色；很寬的橫向流程圖縮到頁面寬度後字太小時，改成由上往下畫，
 * 字比較大才換（預覽照原本的方向）。回傳圖、原本的大小、放進頁面要縮到多少倍。
 */
export async function renderMermaidForPage(code: string, page: PageSize, host?: Element, block = blockRemote()): Promise<{ svg: string; width: number; height: number; scale: number }> {
  const draw = async (source: string) => {
    const svg = await renderMermaid(source, host, block, page.width, true);
    const size = viewBoxSize(/viewBox="([^"]*)"/.exec(svg)?.[1] ?? null) ?? { width: 800, height: 600 };
    const [width, height] = [Math.ceil(size.width), Math.ceil(size.height)];
    return { svg, width, height, scale: pageScale(width, height, page.width, page.height) };
  };
  const drawn = await draw(code);
  const upright = drawn.scale < READABLE_SCALE ? topDown(code) : null;
  const other = upright ? await draw(upright).catch(() => null) : null;
  return other && other.scale > drawn.scale ? other : drawn;
}

/** 預覽中的流程圖：點一下或按「放大」放大檢視，「複製成圖片」可以貼到其他軟體。 */
export interface DiagramActions {
  open(svg: string): void;
  /** `source`：圖的原始碼，複製時重畫成白底的（貼到文件、簡報裡不會是一塊深色）。 */
  copy(svg: string, source?: string): void;
}

function diagramTools(svg: string, source: string, actions: DiagramActions): HTMLElement {
  const tools = document.createElement("div");
  tools.className = "diagram-tools";
  const button = (name: string, label: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(name));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      run();
    });
    return b;
  };
  tools.append(
    button("maximize-2", t("放大"), () => actions.open(svg)),
    button("copy", t("複製成圖片"), () => actions.copy(svg, source)),
  );
  return tools;
}

/**
 * 把 ```mermaid 程式碼區塊換成圖。保留 data-sourcepos，捲動同步才不會失準。
 * 預覽中的圖加上工具列（匯出的 HTML、PDF 不加）。
 * `block`：這裡的圖要不要封鎖遠端圖片；沒給時和目前的文件一樣（按過「載入遠端圖片」的文件不封鎖）。
 */
export function mermaidPlugin(enabled: () => boolean, actions?: DiagramActions, block?: () => boolean): PreviewPlugin {
  /** 畫好（或畫失敗）之後填進圖框。 */
  const fill = async (figure: HTMLElement, source: string, withTools: boolean, page?: PageSize) => {
    let current = "";
    const draw = async () => {
      // 預覽裡的圖框在畫面上：在圖框裡量字（和預覽同一個字型）；匯出時還沒放進畫面，照預覽的字型量。
      // 匯出的 HTML、PDF（沒有工具列的）畫成白紙上的樣子：PDF 的紙是白的，HTML 不知道讀的人用深色還是淺色。
      const host = figure.isConnected ? figure : (document.getElementById("preview") ?? undefined);
      // 要印在紙上（PDF）：很寬的橫向流程圖改成由上往下，字才不會縮得太小。
      const svg = page ? (await renderMermaidForPage(source, page, host, block?.())).svg : await renderMermaid(source, host, block?.(), undefined, !withTools);
      current = svg;
      figure.innerHTML = svg;
      if (withTools && actions) figure.append(diagramTools(svg, source, actions));
    };
    try {
      await draw();
      if (withTools && actions) {
        figure.classList.add("has-tools");
        figure.title = t("按一下放大");
        figure.addEventListener("click", () => actions.open(current));
      }
      // 甘特圖是照預覽的寬度畫的：預覽變寬、變窄（拖分隔線、換檢視、調整視窗）之後重畫。
      if (withTools && GANTT.test(source) && typeof ResizeObserver !== "undefined") {
        let drawn = figure.getBoundingClientRect().width;
        let timer = 0;
        const observer = new ResizeObserver(() => {
          if (!figure.isConnected) return;
          const width = figure.getBoundingClientRect().width;
          if (!width || Math.abs(width - drawn) < GANTT_REDRAW) return;
          clearTimeout(timer);
          timer = window.setTimeout(() => {
            drawn = figure.getBoundingClientRect().width;
            void draw().catch(() => undefined);
          }, 150);
        });
        observer.observe(figure);
      }
    } catch (e) {
      figure.classList.add("mermaid-error");
      figure.textContent = t("流程圖語法錯誤：{message}", { message: e instanceof Error ? e.message : String(e) });
    }
  };
  const frameOf = (pre: HTMLElement, keepAttrs: boolean) => {
    const figure = document.createElement("figure");
    figure.className = "mermaid-diagram";
    if (keepAttrs && pre.dataset.sourcepos) figure.dataset.sourcepos = pre.dataset.sourcepos;
    return figure;
  };

  return {
    name: "mermaid",
    apply(_root, scope) {
      if (!enabled() || !scope.querySelector("code.language-mermaid")) return;
      // 預覽：先「同步」把程式碼區塊換成圖框（程式碼先留在框裡），畫好再填進去。
      // 預覽記得畫面上有哪些節點，下次打字只換改到的段落；之後才換掉節點的話，下次會以為畫面被動過而整個重建
      // （文件裡有流程圖時每打一個字就整頁重畫）。
      const jobs: Promise<void>[] = [];
      for (const code of scope.querySelectorAll<HTMLElement>("pre > code.language-mermaid")) {
        const pre = code.parentElement!;
        const figure = frameOf(pre, true);
        figure.classList.add("mermaid-pending");
        pre.replaceWith(figure);
        figure.append(pre);
        jobs.push(fill(figure, code.textContent ?? "", true).then(() => figure.classList.remove("mermaid-pending")));
      }
      return Promise.all(jobs).then(() => undefined);
    },
    async exportTransform(root, options) {
      if (!enabled() || !root.querySelector("code.language-mermaid")) return;
      for (const code of [...root.querySelectorAll<HTMLElement>("pre > code.language-mermaid")]) {
        const pre = code.parentElement!;
        const figure = frameOf(pre, false);
        // 圖是照白底畫的：讀的人用深色主題時，圖自己墊一塊白底，深色的字才看得到。
        figure.style.background = "#ffffff";
        figure.style.borderRadius = "8px";
        figure.style.padding = "8px";
        await fill(figure, code.textContent ?? "", false, options?.page);
        pre.replaceWith(figure);
      }
    },
  };
}
