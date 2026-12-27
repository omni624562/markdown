import type { PreviewPlugin } from "../preview.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { blockRemoteInMermaid, blockRemoteInSvg } from "../remote-images.ts";
import { isDark } from "../palette.ts";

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

/** 第一次遇到流程圖時才下載 Mermaid（檔案很大）。 */
async function loadMermaid(block: boolean): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then((m) => m.default);
  const mermaid = await mermaidPromise;
  const { diagramCurve, mindmapLayout } = look();
  const want = `${mermaidTheme()}|${block ? 1 : 0}`;
  if (initialized !== want) {
    // 封鎖遠端圖片時，圖裡的 `%%{init}%%` 與開頭的 `config:` 不能改 `themeCSS`、`fontFamily`
    // （Mermaid 的 secure 清單：解析完設定才拿掉，跳脫字元等寫法也擋得住），標籤裡的 `<img>` 也不畫。
    const remote = block ? { secure: CSS_CONFIG_KEYS } : { imageLabels: true };
    // 預設的樣子不用給：沒指定時每一種圖用自己的預設（狀態圖的連線就和流程圖不同）。
    const curve = diagramCurve === "basis" ? { curve: diagramCurve } : {};
    const mindmap = mindmapLayout === "layered" ? { mindmap: { layout: mindmapLayout } } : {};
    const dark = darkNow();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "classic-dark" : "classic",
      // 深色主題內建的圓餅圖顏色幾乎是黑的，分不出哪一塊是哪一塊：換成在深色背景上分得清楚的顏色。
      ...(dark ? { themeVariables: { ...DARK_PIE, ...DARK_SCALE } } : {}),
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
let watcher: MutationObserver | null = null;
function darkNow(): boolean {
  // 剛改了明暗或配色、馬上重畫時，觀察者的通知還沒送到：先看有沒有還沒處理的改動。
  if (watcher?.takeRecords().length) dark = null;
  if (dark === null) {
    dark = isDark();
    if (!watcher && typeof document !== "undefined") {
      watcher = new MutationObserver(() => (dark = null));
      watcher.observe(document.documentElement, { attributes: true });
      matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => (dark = null));
    }
  }
  return dark;
}

/** 目前流程圖的樣子（深淺色主題，加上設定裡連線與心智圖的預設）；改變時要重畫。 */
export function mermaidTheme(): string {
  const { diagramCurve, mindmapLayout } = look();
  return `${darkNow() ? "dark" : "light"}|${diagramCurve}|${mindmapLayout}`;
}

/** 設定裡的預設樣子：連線（直角或曲線）、心智圖往哪裡長。圖裡自己寫的設定優先。 */
export interface DiagramLook {
  diagramCurve: "rounded" | "basis";
  mindmapLayout: "tree" | "layered";
}
let look: () => DiagramLook = () => ({ diagramCurve: "rounded", mindmapLayout: "tree" });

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
 */
export async function renderMermaid(code: string, host?: Element, block = blockRemote(), hostWidth?: number): Promise<string> {
  const mermaid = await loadMermaid(block);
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

/** 預覽中的流程圖：點一下或按「放大」放大檢視，「複製成圖片」可以貼到其他軟體。 */
export interface DiagramActions {
  open(svg: string): void;
  copy(svg: string): void;
}

function diagramTools(svg: string, actions: DiagramActions): HTMLElement {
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
    button("copy", t("複製成圖片"), () => actions.copy(svg)),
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
  const fill = async (figure: HTMLElement, source: string, withTools: boolean) => {
    let current = "";
    const draw = async () => {
      // 預覽裡的圖框在畫面上：在圖框裡量字（和預覽同一個字型）；匯出時還沒放進畫面，照預覽的字型量。
      const svg = await renderMermaid(source, figure.isConnected ? figure : (document.getElementById("preview") ?? undefined), block?.());
      current = svg;
      figure.innerHTML = svg;
      if (withTools && actions) figure.append(diagramTools(svg, actions));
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
    async exportTransform(root) {
      if (!enabled() || !root.querySelector("code.language-mermaid")) return;
      for (const code of [...root.querySelectorAll<HTMLElement>("pre > code.language-mermaid")]) {
        const pre = code.parentElement!;
        const figure = frameOf(pre, false);
        await fill(figure, code.textContent ?? "", false);
        pre.replaceWith(figure);
      }
    },
  };
}
