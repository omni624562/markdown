/**
 * 捷徑：常看的 Wiki 頁面、工作項目（例如 User Story、Feature）、本機的文字檔放到左側圖示列，
 * 工作項目面板的一組篩選（專案、Sprint、人、區域、類型、狀態、排列方式）放到標題列，點一下開啟。
 * 兩種存在同一份清單裡（順序各排各的），上限各算各的。
 * 這裡只有資料的處理（讀寫、去重、顯示的字與顏色），畫面在 app/work-items-panel.ts、app/file-shortcuts.ts、
 * app/work-item-views.ts 與 app/title-pins.ts。
 */
import type { AdoWorkItemFilter } from "./desktop.ts";
import { basename, isAbsolutePath } from "./paths.ts";
import { parseWorkItemFilter } from "./work-item-filter.ts";

/** 自己取的名稱（左側圖示列的捷徑：檔案、Wiki 頁面、工作項目）；沒取的照舊用檔名、頁面名稱、標題。 */
export interface ShortcutLabel {
  /** 名稱：滑鼠提示的第一行、選單與通知裡的名稱。 */
  label?: string;
  /** 圖示上的字（最多 2 個字）；沒有時取名稱的第一個字。 */
  mark?: string;
}

export interface WikiShortcut extends ShortcutLabel {
  /** Wiki 的 id。 */
  wiki: string;
  /** Wiki 的名稱（滑鼠提示用；舊的釘選搬過來時不知道，開啟後補上）。 */
  wikiName: string;
  /** 頁面路徑，例如 `/產品/安裝`。 */
  path: string;
}

export interface WorkItemShortcut extends ShortcutLabel {
  /** 工作項目編號。 */
  workItem: number;
  /** 類型，例如 `User Story`（決定圖示的顏色）。 */
  kind: string;
  /** 標題（滑鼠提示、圖示上的字；開啟後更新）。 */
  title: string;
}

export interface FileShortcut extends ShortcutLabel {
  /** 本機檔案的完整路徑，例如 `D:\筆記\MENO.txt`（SSH、WebDAV 等遠端資料夾的檔案不行）。 */
  file: string;
}

/** 工作項目面板的一組篩選（不含 Sprint：另外記在 `sprint`）。 */
export type ViewFilter = Omit<AdoWorkItemFilter, "iterations">;

/** 一組篩選的內容（不含識別與名稱）：比較兩個捷徑是不是同一組設定時用。 */
export interface ViewSettings {
  filter: ViewFilter;
  /** `current`：跟著本週的 Sprint（下週打開就是新的）；陣列：指定的 Sprint 路徑，空的是所有 Sprint。 */
  sprint: "current" | string[];
  /** 排列方式的 id（例如 `area-parent`）；沒記的時候不動。 */
  arrange?: string;
  /** 編號由大到小。 */
  desc?: boolean;
}

export interface ViewShortcut extends ViewSettings {
  /** 識別（建立時產生）。 */
  view: string;
  /** 名稱：滑鼠提示、圖示上的字（可以改）。 */
  name: string;
}

/** 在項目分頁開啟的捷徑（Wiki 頁面、工作項目）。 */
export type ItemShortcut = WikiShortcut | WorkItemShortcut;
export type Shortcut = ItemShortcut | FileShortcut | ViewShortcut;

/** 左側圖示列最多放幾個捷徑（Wiki 頁面、工作項目、檔案；篩選捷徑另外算）。 */
export const SHORTCUT_LIMIT = 12;
/**
 * 標題列最多放幾組篩選捷徑（不佔左側圖示列的名額）。
 * 和舊版全部捷徑共用的上限一樣多：舊版存的篩選捷徑搬到標題列時一個都不會少。
 */
export const VIEW_SHORTCUT_LIMIT = 12;

/** 拖曳 Wiki 頁面、工作項目、檔案時帶的資料型別（放到圖示列上變成捷徑）。 */
export const SHORTCUT_DRAG_TYPE = "application/x-omarker-shortcut";

export function isWorkItemShortcut(s: Shortcut): s is WorkItemShortcut {
  return "workItem" in s;
}

export function isWikiShortcut(s: Shortcut): s is WikiShortcut {
  return "wiki" in s;
}

export function isFileShortcut(s: Shortcut): s is FileShortcut {
  return "file" in s;
}

export function isViewShortcut(s: Shortcut): s is ViewShortcut {
  return "view" in s;
}

/** 在項目分頁開啟的捷徑（不是檔案、也不是一組篩選）。 */
export function isItemShortcut(s: Shortcut): s is ItemShortcut {
  return !isFileShortcut(s) && !isViewShortcut(s);
}

/** 這一類捷徑的上限：篩選捷徑（標題列）和其他捷徑（左側圖示列）各算各的。 */
export function shortcutLimit(item: Shortcut): number {
  return isViewShortcut(item) ? VIEW_SHORTCUT_LIMIT : SHORTCUT_LIMIT;
}

/** 篩選捷徑名稱最長幾個字。 */
export const VIEW_NAME_LIMIT = 60;
/** 自己取的名稱最長幾個字（和篩選捷徑一樣）。 */
export const LABEL_LIMIT = VIEW_NAME_LIMIT;
/** 圖示上最多幾個字。 */
export const MARK_LIMIT = 2;

/** 圖示上的字：去掉空白，最多 2 個字。 */
export function cleanMark(text: string): string {
  return [...text.replace(/\s+/g, "")].slice(0, MARK_LIMIT).join("");
}

/** 圖示上顯示的字：自己改過的，否則自己取的名稱的第一個字，都沒有時是 `auto`（檔名、頁面名稱、標題的第一個字）。 */
export function badgeText(item: ShortcutLabel, auto: string): string {
  return item.mark || (item.label ? labelMark(item.label) : auto);
}

/**
 * 改名：名稱清空等於恢復成原本的名稱（圖示上的字也一起恢復）。
 * 圖示上的字和名稱自動帶出來的一樣（或清空）時不存：之後再改名稱，圖示跟著名稱。
 */
export function relabel<T extends ShortcutLabel>(item: T, label: string, mark = ""): T {
  const { label: _label, mark: _mark, ...rest } = item;
  const name = [...label.trim()].slice(0, LABEL_LIMIT).join("");
  if (!name) return rest as T;
  const m = cleanMark(mark);
  return { ...rest, label: name, ...(m && m !== labelMark(name) ? { mark: m } : {}) } as T;
}

/** 讀取存下的名稱與圖示上的字（格式不對的略過）。 */
function labelOf(o: Record<string, unknown>): ShortcutLabel {
  const label = typeof o.label === "string" ? [...o.label.trim()].slice(0, LABEL_LIMIT).join("") : "";
  const mark = label && typeof o.mark === "string" ? cleanMark(o.mark) : "";
  return { ...(label ? { label } : {}), ...(mark ? { mark } : {}) };
}

/** 兩組篩選的設定一樣（名稱不算）。 */
export function sameViewSettings(a: ViewSettings, b: ViewSettings): boolean {
  const key = (v: ViewSettings) => JSON.stringify([v.filter.role, v.filter.person, v.filter.people, v.filter.state, v.filter.states, v.filter.kinds, v.filter.projects, v.filter.areas, v.sprint, v.arrange ?? null, !!v.desc]);
  return key(a) === key(b);
}

/** 檢查一組篩選的格式（條件用 parseWorkItemFilter 整理過，壞掉的欄位回到預設）；格式不對回傳 null。 */
function toViewShortcut(o: Record<string, unknown>): ViewShortcut | null {
  if (typeof o.view !== "string" || !o.view || o.view.length > 40 || typeof o.name !== "string") return null;
  const name = o.name.trim().slice(0, VIEW_NAME_LIMIT);
  if (!name || !o.filter || typeof o.filter !== "object") return null;
  const { iterations: _, ...filter } = parseWorkItemFilter(JSON.stringify(o.filter));
  let sprint: ViewShortcut["sprint"];
  if (o.sprint === "current") sprint = "current";
  else if (Array.isArray(o.sprint) && o.sprint.length <= 50 && o.sprint.every((x) => typeof x === "string" && x.length <= 400)) sprint = o.sprint as string[];
  else return null;
  // Sprint 是專案自己的：只選一個專案時才有。
  if (filter.projects.length !== 1) sprint = [];
  return {
    view: o.view,
    name,
    filter,
    sprint,
    ...(typeof o.arrange === "string" && o.arrange.length <= 40 ? { arrange: o.arrange } : {}),
    ...(o.desc === true ? { desc: true } : {}),
  };
}

/** 路徑最長幾個字（Windows 的長路徑上限）。 */
const MAX_PATH = 32767;

/**
 * 可以放到圖示列的檔案路徑：本機的絕對路徑（`C:\…`、`\\nas\…`、`/home/…`），有檔名、沒有 `..`、沒有控制字元。
 * SSH、WebDAV 的遠端路徑（`ssh://…`、`webdav://…`）、相對路徑都不行。
 */
export function isShortcutFile(path: string): boolean {
  if (!path || path.length > MAX_PATH || !isAbsolutePath(path) || /[\u0000-\u001f]/.test(path)) return false;
  const parts = path.split(/[\\/]/);
  return !parts.includes("..") && !!basename(path);
}

/** 檢查格式並只留需要的欄位；格式不對回傳 null。 */
export function toShortcut(v: unknown): Shortcut | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if ("view" in o) return toViewShortcut(o);
  if (typeof o.workItem === "number") {
    if (!Number.isInteger(o.workItem) || o.workItem <= 0 || typeof o.kind !== "string" || typeof o.title !== "string") return null;
    return { workItem: o.workItem, kind: o.kind, title: o.title, ...labelOf(o) };
  }
  // 本機檔案：有 `file` 就一定要是可以開啟的本機路徑（不會被當成 Wiki 頁面）。
  if ("file" in o) return typeof o.file === "string" && isShortcutFile(o.file) ? { file: o.file, ...labelOf(o) } : null;
  const wikiName = o.wikiName ?? "";
  if (typeof o.wiki !== "string" || typeof o.path !== "string" || !o.path.startsWith("/") || typeof wikiName !== "string") return null;
  return { wiki: o.wiki, wikiName, path: o.path, ...labelOf(o) };
}

/** 讀取存下的捷徑；格式不對的略過。兩類各自只留到上限（順序不變）。 */
export function parseShortcuts(raw: string | null): Shortcut[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    const count = { view: 0, other: 0 };
    return v
      .map(toShortcut)
      .filter((s): s is Shortcut => s !== null)
      .filter((s) => ++count[isViewShortcut(s) ? "view" : "other"] <= shortcutLimit(s));
  } catch {
    return [];
  }
}

/** 讀取拖曳帶過來的 Wiki 頁面、工作項目或檔案；都不是時回傳 null。 */
export function parseDraggedShortcut(raw: string): Shortcut | null {
  try {
    return toShortcut(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function sameShortcut(a: Shortcut, b: Shortcut): boolean {
  if (isViewShortcut(a) || isViewShortcut(b)) return isViewShortcut(a) && isViewShortcut(b) && a.view === b.view;
  if (isWorkItemShortcut(a) || isWorkItemShortcut(b)) return isWorkItemShortcut(a) && isWorkItemShortcut(b) && a.workItem === b.workItem;
  if (isFileShortcut(a) || isFileShortcut(b)) return isFileShortcut(a) && isFileShortcut(b) && a.file === b.file;
  return a.wiki === b.wiki && a.path === b.path;
}

/**
 * 把頁面放到第 `index` 個位置（沒給放最後面）；已經有的移過去。
 * 這一類滿了回傳 null（篩選捷徑和其他捷徑各算各的；已經有的不算新增，不會滿）。
 */
export function placeShortcut(list: Shortcut[], item: Shortcut, index = list.length): Shortcut[] | null {
  const at = list.findIndex((s) => sameShortcut(s, item));
  // 已經有的再放一次（例如從檔案樹再拖過來）：留著自己取的名稱。
  if (at >= 0 && !isViewShortcut(item)) {
    const old = list[at] as ShortcutLabel;
    if (old.label && !(item as ShortcutLabel).label) item = { ...item, label: old.label, ...(old.mark ? { mark: old.mark } : {}) };
  }
  if (at < 0 && list.filter((s) => isViewShortcut(s) === isViewShortcut(item)).length >= shortcutLimit(item)) return null;
  const rest = list.filter((s) => !sameShortcut(s, item));
  // 原本在前面的移走後，後面的位置往前一格。
  const pos = Math.max(0, Math.min(at >= 0 && at < index ? index - 1 : index, rest.length));
  return [...rest.slice(0, pos), item, ...rest.slice(pos)];
}

/**
 * 只調整其中一類的順序：`pick` 選中的那些依 `ordered` 的順序放回它們原本佔的位置，其他的不動。
 * （左側圖示列的捷徑、標題列的篩選捷徑存在同一份清單，拖曳排序時各排各的。）
 * `ordered` 和選中的不是同一批時不動，回傳原本的清單。
 */
export function reorderShortcuts(list: Shortcut[], pick: (s: Shortcut) => boolean, ordered: Shortcut[]): Shortcut[] {
  const picked = list.filter(pick);
  if (ordered.length !== picked.length || !picked.every((s) => ordered.some((o) => sameShortcut(o, s)))) return list;
  let i = 0;
  return list.map((s) => (pick(s) ? ordered[i++] : s));
}

/** 舊版每個 Wiki 各自的「已釘選」搬到圖示列（依序、去重、最多 SHORTCUT_LIMIT 個）。 */
export function migratePinned(lists: { wiki: string; pinned: string[] }[]): WikiShortcut[] {
  const out: WikiShortcut[] = [];
  for (const { wiki, pinned } of lists) {
    for (const path of pinned) {
      if (out.length >= SHORTCUT_LIMIT) return out;
      if (path.startsWith("/") && !out.some((s) => s.wiki === wiki && s.path === path)) out.push({ wiki, wikiName: "", path });
    }
  }
  return out;
}

/** 中文、日文、韓文的字（一個字就認得出來）。 */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** 圖示上的字：跳過開頭的符號與 emoji，中文取一個字，英文、數字取兩個。 */
export function shortcutInitial(name: string): string {
  const chars = [...name].filter((c) => /[\p{L}\p{N}]/u.test(c));
  if (!chars.length) return "?";
  if (CJK.test(chars[0])) return chars[0];
  const two = chars.slice(0, 2);
  if (two.length > 1 && CJK.test(two[1])) two.pop();
  return two[0].toUpperCase() + (two[1] ?? "");
}

/**
 * 自己取的名稱帶出來的圖示上的字：名稱只有 1、2 個字（不算符號）時整個放上去（「常用」就是「常用」），
 * 比較長的取第一個字（和 shortcutInitial 一樣）。
 */
export function labelMark(label: string): string {
  const chars = [...label].filter((c) => /[\p{L}\p{N}]/u.test(c));
  return chars.length > 0 && chars.length <= MARK_LIMIT ? chars.join("") : shortcutInitial(label);
}

/** 圖示上的字有兩個中文字：字要小一點才放得下（樣式表的 `.wiki-badge.mark-wide`）。 */
export function wideMark(text: string): boolean {
  return [...text].length >= 2 && [...text].every((c) => CJK.test(c));
}

/** 檔案捷徑圖示上的字：取檔名（不含副檔名），例如「MENO.txt」是「ME」、「週報.md」是「週」。 */
export function fileInitial(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  return shortcutInitial(dot > 0 ? name.slice(0, dot) : name);
}

/** 檔案捷徑右下角的副檔名（小寫，最多 4 個字；`.markdown`、`.mdown`、`.mkd` 都寫成 `md`）；沒有副檔名時是空字串。 */
export function fileExtension(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  const ext = name.slice(dot + 1).toLowerCase();
  return ["markdown", "mdown", "mkd"].includes(ext) ? "md" : [...ext].slice(0, 4).join("");
}

/** 依頁面決定圖示的色相（0–359），同一頁每次都一樣。 */
export function shortcutHue(key: string): number {
  let h = 0;
  for (const c of key) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return h % 360;
}
