/**
 * Sprint 進度（連上 Azure DevOps 時）：Sprint 結束前，一個分頁看完 Task 完成了沒。資料的規則在 sprint-review.ts。
 *
 * - 上方：Sprint 的日期、還剩幾個工作天；三張卡片：完成幾件（算件數、不看工時）、各狀態、要注意的（點一下只看那些）。
 * - 依 Story（預設）：每個上層項目一張卡，進度條與「完成 3／5」，底下列出各項；都完成的預設收起來，
 *   每張卡片都可以收合（sprint-fold.ts）。底下都完成、自己還沒關的上層有「關閉」按鈕。依人：每個人還沒完成的，沒有指派的放最後（可以全部指派給我）。
 * - 每一列就是工作項目：狀態、指派點一下就改，標題點一下在 oMarker 裡打開。
 * - 要注意的清單可以勾選好幾件一起改（沿用工作項目面板的「一起改」），或移到下一個 Sprint（先列出來確認）。
 * - 團隊與 Sprint：設定的預設專案與團隊（和工作項目面板的 Sprint 篩選一樣，見 sprintTeam），預設是目前的 Sprint。
 * - 入口：左側圖示列（sprint-tab.ts，按鈕只留這一個）、起始頁、「今天」總覽的卡片、指令面板「Azure DevOps：Sprint 進度」（可以釘到標題列）、
 *   Sprint 結束前 2 個工作天鈴鐺提醒一次（`checkSprintReminder`）。
 */
import { type AdoTeamIteration, type AdoWorkItem, type AdoWorkItemChange, desktop } from "../desktop.ts";
import { errorMessage } from "../error-log.ts";
import { timeAgo } from "../history-label.ts";
import { currentLang, t } from "../i18n.ts";
import {
  REMIND_WORKDAYS,
  STALE_DAYS,
  type SprintData,
  type SprintGroup,
  type SprintPerson,
  type SprintSummary,
  type Warning,
  byPerson,
  currentSprint,
  inAreas,
  isDone,
  moveTo,
  nextSprint,
  notStarted,
  previewRanks,
  sprintDay,
  staleDays,
  summarize,
  sprintMarkdown,
  workdaysLeft,
} from "../sprint-review.ts";
import * as storage from "../storage.ts";
import { fillAvatar } from "../ui/avatars.ts";
import { icon } from "../ui/icons.ts";
import type { IssueSource } from "../ui/issue-view.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { MultiSelect } from "../ui/multi-select.ts";
import { progressBar } from "../ui/progress-bar.ts";
import { announce, toast } from "../ui/toast.ts";
import { shortcutHue, shortcutInitial } from "../wiki-shortcuts.ts";
import { sprintTeam } from "../work-item-filter.ts";
import { progressOf } from "../work-item-progress.ts";
import { stateTone } from "../work-item-state.ts";
import { commands } from "./commands.ts";
import { app } from "./context.ts";
import { openItem } from "./item-tabs.ts";
import { renderOutline } from "./outline-list.ts";
import { openWorkItemById } from "./quick-open.ts";
import { afterDrag, dragHandle } from "./sprint-drag.ts";
import { type Foldable, foldAll, foldArrow, isFolded } from "./sprint-fold.ts";
import { issueView } from "./wiki-edit.ts";
import { bulkEditWorkItems } from "./work-item-bulk.ts";
import { editWhenOpened } from "./work-item-edit.ts";
import { workItemsPanel } from "./work-items-panel.ts";

export const available = (): boolean => !!desktop && !!app.ado?.account;

const GROUP_KEY = "sprint-review-group";
type GroupMode = "story" | "person";

/** 這次執行期間的選擇（切到別的分頁再回來還在）。 */
const view = {
  /** 選了別的 Sprint（路徑）；null 是目前的。 */
  sprint: null as string | null,
  who: "all" as "all" | "me",
  filter: null as Warning | null,
  selected: new Set<number>(),
};

interface Loaded {
  project: string;
  team: string;
  /** 專案的區域（讀不到時是空的，不顯示區域的選單）。 */
  areas: string[];
  sprints: AdoTeamIteration[];
  sprint: AdoTeamIteration;
  data: SprintData;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(className: string, text: string, run: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}

const groupMode = (): GroupMode => (storage.load(GROUP_KEY) === "person" ? "person" : "story");

type Scope = Omit<Loaded, "data" | "sprint"> & { sprint: AdoTeamIteration | null };

/** 預設專案（沒設定時用第一個專案）、團隊與團隊的 Sprint、專案的區域（團隊與區域一起問）。 */
async function loadScope(): Promise<Scope> {
  const d = desktop!;
  const settings = app.settings.value;
  const project = settings.adoDefaultProject || (await d.adoWorkItemFilters()).projects[0];
  if (!project) throw new Error(t("找不到專案：請先在「設定 → Azure DevOps」選預設專案"));
  const [teams, scope] = await Promise.all([d.adoTeams(project), d.adoWorkItemScope(project).catch(() => ({ areas: [] as string[] }))]);
  const team = sprintTeam(teams, project, settings);
  if (!team) throw new Error(t("「{project}」沒有團隊，看不到 Sprint", { project }));
  const sprints = await d.adoTeamIterations(project, team.id);
  const chosen = view.sprint ? sprints.find((s) => s.path === view.sprint) : undefined;
  return { project, team: team.name, areas: scope.areas, sprints, sprint: chosen ?? currentSprint(sprints, new Date()) };
}

// ---- 暫存：上次讀到的 Sprint 進度。打開時先顯示，背景再向伺服器更新 ----

const CACHE_KEY = "sprint-review-cache";

interface Cached {
  /** 帳號、預設專案與團隊（換了就不用這份暫存）。 */
  sig: string;
  /** 讀的時候選的區域。 */
  areas: string[];
  savedAt: number;
  loaded: Loaded;
}

/** 記住最近看過的幾個（不同的 Sprint、不同的區域各算一個）：換回去時不用等伺服器。 */
const CACHE_KEEP = 6;

/** 這次執行用的暫存，新的在前（第一次從 storage 讀；關掉程式再打開也能先顯示）。 */
let memo: Cached[] | undefined;

const cacheSig = () => {
  const s = app.settings.value;
  return JSON.stringify([app.ado?.account?.url ?? "", s.adoDefaultProject, s.adoDefaultTeam]);
};

function cachedAll(): Cached[] {
  if (memo === undefined) {
    try {
      // 以前只記一個（存的是物件）。
      const saved = JSON.parse(storage.load(CACHE_KEY) ?? "null") as Cached | Cached[] | null;
      memo = (Array.isArray(saved) ? saved : saved ? [saved] : []).filter((c) => !!c?.loaded?.data && Array.isArray(c.areas));
    } catch {
      memo = [];
    }
  }
  return memo;
}

const sameAreas = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** 可以先顯示的暫存：同一個帳號、專案與團隊，同一個 Sprint（沒選時要還是目前的 Sprint）、同樣的區域。 */
function cachedLoaded(now = new Date()): Cached | null {
  const sig = cacheSig();
  return (
    cachedAll().find((c) => {
      if (c.sig !== sig) return false;
      const l = c.loaded;
      const sprint = view.sprint ?? currentSprint(l.sprints, now)?.path;
      return l.sprint.path === sprint && sameAreas(chosenAreas(l.project, l.areas), c.areas);
    }) ?? null
  );
}

function rememberLoaded(loaded: Loaded, areas: string[]): void {
  const sig = cacheSig();
  const rest = cachedAll().filter((c) => !(c.sig === sig && c.loaded.sprint.path === loaded.sprint.path && sameAreas(c.areas, areas)));
  memo = [{ sig, areas, savedAt: Date.now(), loaded }, ...rest].slice(0, CACHE_KEEP);
  // 太大存不下時少存幾個舊的（storage.save 會回傳 false）；這次執行還是都記得。
  for (let keep = memo.length; keep > 0 && !storage.save(CACHE_KEY, JSON.stringify(memo.slice(0, keep))); keep--);
}

/** 標題下面的「更新中…」「更新於 10:30」「更新失敗」（重畫時保留；只改這一小段，不重畫整頁）。 */
let syncNote: { text: string; error: boolean } | null = null;

function setSync(page: HTMLElement, note: { text: string; error: boolean } | null): void {
  syncNote = note;
  const span = page.querySelector<HTMLElement>(".sr-sync");
  if (span) paintSync(span);
}

function paintSync(span: HTMLElement): void {
  span.textContent = syncNote?.text ?? "";
  span.hidden = !syncNote;
  span.classList.toggle("error", !!syncNote?.error);
}

const timeText = (at: number) => new Date(at).toLocaleTimeString(currentLang(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// ---- 區域：記住每個專案上次選的（含子區域）；鈴鐺提醒也只算選的區域 ----

const areasKey = (project: string) => `sprint-review-areas:${project}`;

/** 這個專案選的區域（已經不存在的拿掉）；沒選是所有區域。 */
function chosenAreas(project: string, all: readonly string[]): string[] {
  try {
    const saved: unknown = JSON.parse(storage.load(areasKey(project)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((a): a is string => typeof a === "string" && (!all.length || all.includes(a))) : [];
  } catch {
    return [];
  }
}

/** 區域的選單：整個程式共用一個（換 Sprint、重畫時把同一個按鈕放回標題列）。 */
let areaPick: MultiSelect | null = null;
let areaProject = "";
let areaChanged: (() => void) | null = null;
/** 畫著的 Sprint 進度重新讀取工作項目（捲動位置不變）；沒有畫著時是 null。 */
let refetch: (() => void) | null = null;

/** 工作項目在別的地方改了（例如刪除、復原）：畫著的 Sprint 進度重新讀取，捲動位置不變。 */
export function sprintItemsChanged(): void {
  refetch?.();
}

function areaButton(project: string, areas: readonly string[]): HTMLElement {
  areaPick ??= new MultiSelect({
    label: t("區域"),
    all: t("所有區域"),
    onChange: (v) => {
      storage.save(areasKey(areaProject), JSON.stringify(v));
      view.filter = null;
      view.selected.clear();
      areaChanged?.();
    },
  });
  areaProject = project;
  // 區域路徑的第一層是專案本身：省略（專案的根就寫專案名稱）。
  areaPick.setOptions(areas.map((a): [string, string] => [a, a === project ? project : a.slice(project.length + 1)]));
  areaPick.value = chosenAreas(project, areas);
  areaPick.el.classList.add("sr-area");
  return areaPick.el;
}

/** 各類型可以設定的狀態（每個類型讀一次）。 */
const statesCache = new Map<string, Promise<string[]>>();
function statesOf(project: string, kind: string): Promise<string[]> {
  const key = `${project}|${kind}`;
  let p = statesCache.get(key);
  if (!p) {
    p = desktop!.adoWorkItemStates(project, kind);
    statesCache.set(key, p);
    p.catch(() => statesCache.delete(key));
  }
  return p;
}

const dayText = (iso: string | null) => {
  const day = sprintDay(iso);
  return day ? new Date(`${day}T12:00:00`).toLocaleDateString(currentLang(), { month: "numeric", day: "numeric", weekday: "short" }) : "";
};

function avatar(name: string | null, size = ""): HTMLElement {
  const a = el("span", `ado-avatar sr-avatar ${size}`.trim());
  if (!name) {
    a.classList.add("none");
    a.textContent = "?";
    a.title = t("沒有指派");
    return a;
  }
  a.textContent = shortcutInitial(name);
  a.style.setProperty("--hue", String(shortcutHue(name)));
  a.title = name;
  fillAvatar(a, name);
  return a;
}

/** 一個工作項目的一列：編號、標題（點了打開）、要注意的標記、狀態與指派（點了改）、更新時間。 */
/** 每個工作項目的上層（這個 Sprint 裡看得到的）：平鋪的清單、依人分組、移動的清單用來分辨同名的「開發」「測試」。 */
const parentMaps = new WeakMap<SprintSummary, Map<number, AdoWorkItem>>();
function parentOf(ctx: Ctx, w: AdoWorkItem): AdoWorkItem | null {
  let map = parentMaps.get(ctx.summary);
  if (!map) {
    map = new Map();
    for (const g of ctx.summary.groups) if (g.parent && !g.solo) for (const it of g.items) map.set(it.id, g.parent);
    parentMaps.set(ctx.summary, map);
  }
  return map.get(w.id) ?? null;
}

/** 標題後面灰色的「屬於 ○○」。 */
function parentNote(ctx: Ctx, w: AdoWorkItem): HTMLElement[] {
  const p = parentOf(ctx, w);
  return p ? [el("span", "sr-of", t("屬於 {parent}", { parent: p.title }))] : [];
}

function itemRow(w: AdoWorkItem, ctx: Ctx, opts: { check?: boolean; parent?: boolean; grip?: (row: HTMLElement) => HTMLElement } = {}): HTMLElement {
  const row = el("div", "sr-row");
  row.dataset.id = String(w.id);
  row.classList.toggle("done", isDone(w));
  if (opts.grip) row.append(opts.grip(row));
  if (opts.check) {
    const box = el("input", "sr-check");
    box.type = "checkbox";
    box.checked = view.selected.has(w.id);
    box.setAttribute("aria-label", t("選取 {id}", { id: w.id }));
    box.dataset.keep = `check:${w.id}`;
    box.addEventListener("change", () => {
      if (box.checked) view.selected.add(w.id);
      else view.selected.delete(w.id);
      ctx.rerender();
    });
    row.append(box);
  }
  const open = button("sr-open", "", () => void openWorkItemById(w.id));
  open.append(el("span", "sr-id", `#${w.id}`), el("span", "sr-title", w.title), ...(opts.parent ? parentNote(ctx, w) : []));
  row.append(open, ...itemSlots(w, ctx), ...itemTail(w, ctx));
  return row;
}

/** 一個工作項目要注意的標記，各有固定的欄位（沒有就留空）：每一列的「沒有指派」「幾天沒更新」「沒有說明」和狀態都對齊。 */
function itemSlots(w: AdoWorkItem, ctx: Ctx): HTMLElement[] {
  const out: HTMLElement[] = [];
  const slot = (kind: string, note?: HTMLElement) => {
    const box = el("span", `sr-slot ${kind}`);
    if (note) box.append(note);
    out.push(box);
  };
  // 只留這一頁用得到的欄位（例如都有指派時不留「沒有指派」的空位）。
  const used = ctx.summary.warnings;
  const days = isDone(w) ? null : staleDays(w, ctx.now);
  if (used.unassigned.length) slot("unassigned", !isDone(w) && !w.assignedTo ? el("span", "sr-note hot", t("沒有指派")) : undefined);
  if (used.stale.length) slot("stale", days !== null && days >= STALE_DAYS ? el("span", "sr-note", t("{n} 天沒更新", { n: days })) : undefined);
  if (used.nodesc.length) slot("desc", ctx.summary.emptyDescription?.has(w.id) ? noDescription() : undefined);
  return out;
}

/** 一個工作項目的狀態、指派（點了改）與更新時間。 */
function itemTail(w: AdoWorkItem, ctx: Ctx): HTMLElement[] {
  // 狀態：點一下選新的狀態。
  const state = el("button", "sr-state");
  state.type = "button";
  state.append(el("span", `ado-state-dot ${stateTone(w.state)}`), w.state);
  state.title = t("改狀態");
  state.dataset.keep = `state:${w.id}`;
  const states: string[] = [];
  void statesOf(w.project, w.kind)
    .then((list) => states.push(...list))
    .catch(() => {});
  setupMenu(state, null, (): MenuEntry[] =>
    states.length
      ? states.map((s) => ({ label: s, checked: () => s === w.state, run: () => void ctx.update([w], { state: s }) }))
      : [{ heading: t("讀取中…") }],
  );
  // 指派：指派給我或取消指派。
  const who = el("button", "sr-who");
  who.type = "button";
  who.append(avatar(w.assignedTo));
  who.dataset.keep = `who:${w.id}`;
  who.title = w.assignedTo ? t("指派給 {name}", { name: w.assignedTo }) : t("沒有指派");
  setupMenu(who, null, (): MenuEntry[] => [
    { heading: w.assignedTo ? t("指派給 {name}", { name: w.assignedTo }) : t("沒有指派") },
    { label: t("改成指派給我"), icon: "user-check", when: () => w.assignedTo !== ctx.me, run: () => void ctx.update([w], { assignToMe: true }) },
    { label: t("取消指派"), icon: "user-x", when: () => !!w.assignedTo, run: () => void ctx.update([w], { assignedTo: "" }) },
  ]);
  const when = el("span", "sr-when", w.changed ? timeAgo(Date.parse(w.changed)) : "");
  return [state, who, when];
}

/** 「✎ 沒有說明」的標記（工作項目的列、上層與 Feature 那一行）。 */
function noDescription(): HTMLElement {
  const note = el("span", "sr-note desc");
  note.append(icon("pencil"), t("沒有說明"));
  return note;
}

/** 打開工作項目，直接開始寫說明（Bug 寫重現步驟：Bug 的表單沒有說明欄位）。 */
function writeDescription(w: AdoWorkItem): void {
  editWhenOpened(w.id, w.kind.trim().toLowerCase() === "bug" ? "reproSteps" : "description");
  void openWorkItemById(w.id);
}

interface Ctx {
  now: Date;
  me: string;
  loaded: Loaded;
  summary: SprintSummary;
  next: AdoTeamIteration | null;
  rerender(): void;
  update(items: AdoWorkItem[], change: AdoWorkItemChange, step?: (i: number) => void): Promise<void>;
  reload(): void;
  /** 調整順序：`order` 是移動之後同一層的先後。看不到全部的項目（只看我、只讀了前 600 個）或不知道順序時是 null。 */
  reorder: ((order: number[], moved: number) => void) | null;
}

/** 把上層項目關閉：用這個類型「完成」那一類的第一個狀態。 */
async function closeParent(w: AdoWorkItem, ctx: Ctx): Promise<void> {
  const states = await statesOf(w.project, w.kind);
  const closed = states.find((s) => stateTone(s) === "closed");
  if (!closed) {
    toast(t("找不到「{kind}」完成的狀態", { kind: w.kind }), { tone: "error" });
    return;
  }
  await ctx.update([w], { state: closed });
}

function progress(items: AdoWorkItem[], done: number): HTMLElement {
  const box = el("span", "sr-progress");
  box.append(progressBar(progressOf(items), false), el("span", "sr-progress-text", t("完成 {done}／{total}", { done, total: items.length })));
  return box;
}

/**
 * 上層、Feature 那一行的「沒有說明」：和下面各列放在同一欄（右邊留出和各列狀態、指派、時間一樣寬的 `.sr-tail`），
 * 整張卡片的「沒有說明」上下對齊。這一頁都有說明時不留這一欄。
 */
function descColumn(w: AdoWorkItem | null, ctx: Ctx): HTMLElement[] {
  if (!ctx.summary.emptyDescription || !ctx.summary.warnings.nodesc.length) return [];
  const box = el("span", "sr-slot desc");
  if (w && ctx.summary.emptyDescription.has(w.id)) box.append(noDescription());
  return [box];
}

/** 上層的卡片：都完成的（不用再關閉上層）預設收起來。 */
const groupFold = (g: SprintGroup, ctx: Ctx): Foldable => ({
  key: `story:${g.parent?.id ?? 0}`,
  shut: g.done === g.items.length && !ctx.summary.closable.some((w) => w.id === g.parent?.id),
});
const personFold = (p: SprintPerson): Foldable => ({ key: `person:${p.name ?? ""}`, shut: false });

/** 現在畫著的、可以收合的卡片（「全部收合」用）。只看要注意的那些時沒有。 */
function foldables(ctx: Ctx): Foldable[] {
  if (view.filter) return [];
  if (groupMode() === "story") return ctx.summary.groups.filter((g) => !g.solo).map((g) => groupFold(g, ctx));
  return byPerson(ctx.summary.counted)
    .filter((p) => p.done < p.items.length)
    .map(personFold);
}

/**
 * 上層（或人）那一行右邊的標記欄：和下面各列同樣的幾欄、同樣的位置，每張卡片上下對齊。
 * 展開時只有上層自己的「沒有說明」；收起來時每一欄寫有幾件（「沒有說明」連上層自己也算，同一欄只有一個標記），不會漏看。
 */
function headSlots(ctx: Ctx, group: { folded: boolean; items: readonly AdoWorkItem[]; own: AdoWorkItem | null; person?: boolean }): HTMLElement[] {
  if (!group.folded) return group.person ? [] : descColumn(group.own, ctx);
  const used = ctx.summary.warnings;
  const empty = ctx.summary.emptyDescription;
  const inside = (list: readonly AdoWorkItem[]) => list.filter((w) => group.items.includes(w)).length;
  const out: HTMLElement[] = [];
  const slot = (kind: string, note: HTMLElement | null) => {
    const box = el("span", `sr-slot ${kind}`);
    if (note) box.append(note);
    out.push(box);
  };
  // 和各列一樣，只留這一頁用得到的欄位（沒有的那一欄留空，位置不變）。依人分組時不用再寫「沒有指派」。
  if (used.unassigned.length) {
    const n = group.person ? 0 : inside(used.unassigned);
    slot("unassigned", n ? el("span", "sr-note hot", t("沒有指派 {n}", { n })) : null);
  }
  if (used.stale.length) {
    const n = inside(used.stale);
    slot("stale", n ? el("span", "sr-note", t("沒更新 {n}", { n })) : null);
  }
  if (empty && used.nodesc.length) {
    const below = group.items.filter((w) => empty.has(w.id)).length;
    const own = group.own && empty.has(group.own.id) ? group.own : null;
    const n = below + (own ? 1 : 0);
    let note: HTMLElement | null = null;
    if (n) {
      note = el("span", "sr-note desc");
      note.append(icon("pencil"), t("沒有說明 {n}", { n }));
      // 滑過去說明算了哪些：上層自己、底下的，或兩個都有。
      if (own && below) note.title = t("{kind} 本身和底下 {n} 件沒有說明", { kind: own.kind, n: below });
      else if (own) note.title = t("{kind} 本身沒有說明", { kind: own.kind });
      else note.title = t("底下 {n} 件沒有說明", { n: below });
    }
    slot("desc", note);
  }
  return out;
}

/**
 * 欄位的寬度照這一頁最寬的那一個：兩位數的件數、不同語言的文字都不會把某一張卡片的欄位擠歪。
 * 進度旁邊的「完成 7／11」也一樣，進度條才會一樣長。
 */
function alignSlots(page: HTMLElement): void {
  const widest = (selector: string) => {
    let width = 0;
    for (const node of page.querySelectorAll<HTMLElement>(selector)) width = Math.max(width, node.getBoundingClientRect().width);
    return Math.ceil(width);
  };
  const set = (name: string, width: number) => {
    if (width) page.style.setProperty(name, `${width}px`);
  };
  // 先拿掉上次量的，才量得到文字本身的寬度。
  page.style.removeProperty("--sr-progress-text");
  set("--sr-progress-text", widest(".sr-tail .sr-progress-text"));
  for (const kind of ["unassigned", "stale", "desc"]) {
    page.style.removeProperty(`--sr-slot-${kind}`);
    set(`--sr-slot-${kind}`, widest(`.sr-slot.${kind} > *`));
  }
}

/** 依 Story：每個上層一張卡，照 Backlog 的順序；都完成的留在原位、預設收起來（不知道順序時排在最後）。 */
function storyList(ctx: Ctx): HTMLElement[] {
  const cards: HTMLElement[] = [];
  const closable = new Set(ctx.summary.closable.map((w) => w.id));
  const reorder = ctx.reorder;
  // 可以排先後的上層（沒有上層的那一組固定在最後）：卡片與它的位置看哪個項目，先後一樣。
  const placed: HTMLElement[] = [];
  const anchors = ctx.summary.groups.map((g) => g.anchor).filter((a): a is number => a !== null);
  const groups = ctx.summary.groups;
  for (const [index, g] of groups.entries()) {
    // Feature 是卡片外面的小標題（Feature → 上層的卡片 → 各列，三層分開）：連續幾張卡片同一個 Feature 只寫一次；
    // 順序照原本的，不重排。前面有 Feature、這一張沒有時寫「沒有 Feature」，才看得出不屬於上面那一個。
    const before = groups[index - 1]?.grand?.id;
    if (g.grand && g.grand.id !== before) {
      const f = g.grand;
      let end = index;
      while (groups[end + 1]?.grand?.id === f.id) end++;
      const under = groups.slice(index, end + 1).flatMap((x) => (x.parent ? [x.parent.kind] : []));
      const line = el("div", "sr-grand");
      line.dataset.id = String(f.id);
      const open = button("sr-open", "", () => void openWorkItemById(f.id));
      open.append(el("span", "sr-kind", f.kind), el("span", "sr-id", `#${f.id}`), el("span", "sr-title", f.title));
      const count = el("span", "sr-grand-count", new Set(under).size === 1 ? t("{n} 個 {kind}", { n: under.length, kind: under[0] }) : t("{n} 個", { n: under.length }));
      line.append(open, count, el("span", "sr-grand-rule"), ...descColumn(f, ctx), el("span", "sr-tail"));
      cards.push(line);
    } else if (!g.grand && before !== undefined) {
      const line = el("div", "sr-grand none");
      line.append(el("span", "", t("沒有 Feature")), el("span", "sr-grand-rule"));
      cards.push(line);
    }
    const card = el("section", reorder ? "sr-card sr-tree ordered" : "sr-card sr-tree");
    const head = el("div", "sr-card-head");
    const fold = groupFold(g, ctx);
    const folded = !g.solo && isFolded(fold);
    // 自己一張卡片的 Story 沒有東西可以展開：留著箭頭的位置，標題和其他卡片對齊。
    const arrow = g.solo ? el("span", "sr-fold-space") : foldArrow(fold, g.parent ? `#${g.parent.id} ${g.parent.title}` : t("沒有上層的項目"), ctx.rerender);
    if (reorder && g.anchor !== null) {
      const anchor = g.anchor;
      placed.push(card);
      // 上層是 Feature 時位置跟著底下的 Story，不能整組拖（拖底下的 Story）。
      if (anchor === g.parent?.id && anchors.length > 1)
        head.append(dragHandle({ id: anchor, el: card, siblings: () => placed, move: (from, to) => reorder(moveTo(anchors, from, to), anchor) }));
      else head.append(el("span", "sr-grip-space"));
      head.append(arrow, el("span", "sr-order", String(placed.length)));
    } else if (reorder) head.append(el("span", "sr-grip-space"), arrow, el("span", "sr-order-space"));
    else head.append(arrow);
    card.dataset.outline = g.parent ? g.parent.title : t("沒有上層的項目");
    if (g.parent) {
      const p = g.parent;
      card.dataset.id = String(p.id);
      const open = button("sr-open sr-parent", "", () => void openWorkItemById(p.id));
      open.append(el("span", "sr-kind", p.kind), el("span", "sr-id", `#${p.id}`), el("span", "sr-title", p.title));
      const tail = el("span", "sr-tail");
      if (g.solo) {
        // 沒有子項目在這個 Sprint 的 Story：只有這一行。右邊不是進度，是它自己的標記、狀態、指派與更新時間，和各列同樣的欄位。
        card.classList.add("sr-solo");
        card.classList.toggle("done", isDone(p));
        const none = el("span", "sr-note quiet", t("這個 Sprint 沒有子項目"));
        none.title = t("這個 Sprint 裡沒有它的子項目，照 {kind} 自己的狀態算一件", { kind: p.kind });
        tail.append(...itemTail(p, ctx));
        // 標記照各列的欄位排；前面空著的欄位不留（靠右的欄位位置不變），說明的標籤才不會離狀態很遠、把標題擠短。
        const slots = itemSlots(p, ctx);
        const first = slots.findIndex((s) => s.childElementCount > 0);
        const main = el("span", "sr-solo-main");
        main.append(open, none);
        head.append(main, ...(first < 0 ? [] : slots.slice(first)), tail);
      } else {
        head.append(open);
        if (closable.has(p.id)) {
          head.append(el("span", "sr-note ok", t("底下都完成了")));
          const close = button("btn btn-primary sr-close", t("關閉 {kind}", { kind: p.kind }), () => void closeParent(p, ctx).catch(() => {}));
          head.append(close);
        }
        tail.append(progress(g.items, g.done), avatar(p.assignedTo));
        head.append(...headSlots(ctx, { folded, items: g.items, own: p }), tail);
      }
    } else {
      const tail = el("span", "sr-tail");
      // 沒有負責人：留著頭像的位置，進度條才會和其他卡片一樣長。
      tail.append(progress(g.items, g.done), el("span", "sr-avatar-space"));
      head.append(el("span", "sr-loose", t("沒有上層的項目")), ...headSlots(ctx, { folded, items: g.items, own: null }), tail);
    }
    card.append(head);
    cards.push(card);
    if (folded || g.solo) continue;
    const rows = el("div", "sr-rows");
    const list: HTMLElement[] = [];
    const ids = g.items.map((w) => w.id);
    const grip = (w: AdoWorkItem) => (row: HTMLElement) =>
      ids.length > 1 ? dragHandle({ id: w.id, el: row, siblings: () => list, move: (from, to) => reorder!(moveTo(ids, from, to), w.id) }) : el("span", "sr-grip-space");
    list.push(...g.items.map((w) => itemRow(w, ctx, reorder ? { grip: grip(w) } : {})));
    rows.append(...list);
    card.append(rows);
  }
  return cards;
}

/** 依人：每個人還沒完成的；全部完成的人只留一行。沒有指派的放最後。 */
function personList(ctx: Ctx): HTMLElement[] {
  return byPerson(ctx.summary.counted).map((p) => {
    const card = el("section", "sr-card sr-tree");
    card.dataset.outline = p.name ?? t("沒有指派");
    const head = el("div", "sr-card-head");
    const open = p.items.filter((w) => !isDone(w));
    const fold = personFold(p);
    const folded = isFolded(fold);
    // 都完成的人本來就只有一行：留著箭頭的位置，名字才會對齊。
    head.append(open.length ? foldArrow(fold, p.name ?? t("沒有指派"), ctx.rerender) : el("span", "sr-fold-space"));
    head.append(avatar(p.name), el("span", "sr-person", p.name ?? t("沒有指派")));
    if (!p.name && open.length) {
      // 一次改好幾件：改完可以復原（改回沒有指派）。
      const take = button("btn sr-take", t("全部指派給我"), () => {
        void ctx.update(open, { assignToMe: true }).then(() =>
          toast(t("已把 {n} 件指派給我", { n: open.length }), {
            duration: 10000,
            action: { label: t("復原"), run: () => void ctx.update(open, { assignedTo: "" }) },
          }),
        );
      });
      take.dataset.keep = "take";
      head.append(take);
    }
    // 右邊和各列的狀態、指派、時間一樣寬，收起來時的件數才會和各列的標記對齊。
    const tail = el("span", "sr-tail");
    tail.append(progress(p.items, p.done));
    head.append(el("span", "sr-grow"), ...headSlots(ctx, { folded: folded && !!open.length, items: open, own: null, person: true }), tail);
    card.append(head);
    if (open.length && folded) return card;
    if (open.length) {
      const rows = el("div", "sr-rows");
      rows.append(...open.map((w) => itemRow(w, ctx, { parent: true })));
      card.append(rows);
    } else card.classList.add("all-done");
    return card;
  });
}

const WARNINGS: [Warning, () => string, boolean][] = [
  ["open", () => t("還沒完成"), false],
  ["unassigned", () => t("沒有指派"), true],
  ["nodesc", () => t("沒有說明"), false],
  ["closable", () => t("可以關閉的上層"), false],
  ["stale", () => t("{n} 天以上沒更新", { n: STALE_DAYS }), true],
];

/** 要注意的清單：平鋪成一張，可以勾選好幾件一起改或移到下一個 Sprint。 */
function warningList(ctx: Ctx, filter: Warning): HTMLElement[] {
  if (filter === "nodesc") return noDescriptionList(ctx);
  const list = ctx.summary.warnings[filter];
  for (const id of [...view.selected]) if (!list.some((w) => w.id === id)) view.selected.delete(id);
  const picked = list.filter((w) => view.selected.has(w.id));
  const bar = el("div", "sr-bulk");
  const all = el("input", "sr-check");
  all.type = "checkbox";
  all.checked = !!list.length && picked.length === list.length;
  all.indeterminate = !!picked.length && picked.length < list.length;
  all.setAttribute("aria-label", t("全選"));
  all.dataset.keep = "check-all";
  all.addEventListener("change", () => {
    view.selected.clear();
    if (all.checked) for (const w of list) view.selected.add(w.id);
    ctx.rerender();
  });
  bar.append(all, el("span", "sr-bulk-count", picked.length ? t("已選 {n} 件", { n: picked.length }) : t("勾選要一起改的項目")));
  const edit = button("btn", t("一起改…"), () =>
    bulkEditWorkItems(picked, () => {
      view.selected.clear();
      ctx.reload();
    }),
  );
  edit.disabled = !picked.length;
  const move = moveButton(ctx, () => picked);
  move.disabled ||= !picked.length;
  bar.append(edit, move);
  const card = el("section", "sr-card");
  const rows = el("div", "sr-rows");
  rows.append(...list.map((w) => itemRow(w, ctx, { check: filter !== "closable", parent: true })));
  card.append(rows);
  if (filter === "closable") {
    // 可以關閉的上層：每一列旁邊直接有「關閉」。
    for (const w of list) {
      const row = rows.querySelector<HTMLElement>(`[data-id="${w.id}"]`);
      row?.querySelector(".sr-state")?.before(button("btn btn-primary sr-close", t("關閉 {kind}", { kind: w.kind }), () => void closeParent(w, ctx).catch(() => {})));
    }
    return [card];
  }
  return [bar, card];
}

/** 沒有說明的：依類型分（Feature、Story 這些上層在前），每一列有「寫說明」。 */
function noDescriptionList(ctx: Ctx): HTMLElement[] {
  const kinds = new Map<string, AdoWorkItem[]>();
  for (const w of ctx.summary.warnings.nodesc) {
    const list = kinds.get(w.kind);
    if (list) list.push(w);
    else kinds.set(w.kind, [w]);
  }
  const card = el("section", "sr-card sr-nodesc");
  for (const [kind, list] of kinds) {
    card.append(el("div", "sr-kind-head", t("{kind} {n}", { kind, n: list.length })));
    const rows = el("div", "sr-rows");
    for (const w of list) {
      const row = itemRow(w, ctx);
      row.querySelector(".sr-open")?.prepend(el("span", "sr-kind", w.kind));
      const write = button("btn btn-small sr-write", "", () => writeDescription(w));
      write.append(icon("pencil"), w.kind.trim().toLowerCase() === "bug" ? t("寫重現步驟") : t("寫說明"));
      write.title = t("在 oMarker 裡打開 #{id}，直接開始寫", { id: w.id });
      // 「沒有說明」的欄位換成「寫說明」的按鈕（同一欄，各列對齊）。
      row.querySelector(".sr-slot.desc")?.replaceChildren(write);
      rows.append(row);
    }
    card.append(rows);
  }
  return [card];
}

/** 「移到下一個 Sprint…」：沒有下一個 Sprint 時變灰並說明。 */
/**
 * 移到下一個 Sprint 的按鈕。`top`：標題區那一個（移所有沒完成的）：名稱寫清楚「把沒完成的移到…」，
 * 平常是一般的按鈕，最後幾個工作天或已經結束才變成綠色的主要按鈕（還早的時候不要看起來像該按的）。
 */
function moveButton(ctx: Ctx, items: () => AdoWorkItem[], top = false): HTMLButtonElement {
  /** 標題區那一個也列出上層（另外一組）；勾選來的只移勾選的。 */
  const parents = (moving: AdoWorkItem[]) => (top ? parentsToMove(ctx, moving) : []);
  const next = ctx.next;
  const left = workdaysLeft(ctx.loaded.sprint.finish, ctx.now);
  const urgent = !top || (left !== null && left <= REMIND_WORKDAYS);
  const label = top
    ? next
      ? t("把沒完成的移到 {sprint}…", { sprint: next.name })
      : t("把沒完成的移到下一個 Sprint…")
    : next
      ? t("移到 {sprint}…", { sprint: next.name })
      : t("移到下一個 Sprint…");
  const b = button(urgent ? "btn btn-primary sr-move" : "btn sr-move", label, () => {
    if (!next) return;
    const moving = items();
    moveDialog(ctx, next, moving, parents(moving));
  });
  if (!next) {
    b.disabled = true;
    b.title = t("團隊還沒有下一個 Sprint：先在 Azure DevOps 建立");
  }
  return b;
}

/**
 * 要移的項目的上層裡，可以跟著移到下一個 Sprint 的：在這個 Sprint、自己還沒完成、底下真的有要移的項目。
 * 底下都做完、只差關閉的不算（那是該關閉，不是該移走）；自己一張卡片的 Story 已經在要移的項目裡。
 */
function parentsToMove(ctx: Ctx, moving: AdoWorkItem[]): AdoWorkItem[] {
  const ids = new Set(moving.map((w) => w.id));
  const inSprint = new Set(ctx.loaded.data.items.map((w) => w.id));
  return ctx.summary.groups
    .filter((g) => !g.solo && g.parent && !isDone(g.parent) && inSprint.has(g.parent.id) && !ids.has(g.parent.id) && g.items.some((w) => ids.has(w.id)))
    .map((g) => g.parent!);
}

/**
 * 移到下一個 Sprint：先列出會移哪些（可以取消勾選），按了才一個一個改。每一列寫出類型和負責人。
 * `parents` 是它們的上層，另外列一組；「只看我」時別人負責的上層先不勾（那是別人的，要不要移由他決定）。
 */
function moveDialog(ctx: Ctx, next: AdoTeamIteration, items: AdoWorkItem[], parents: AdoWorkItem[] = []): void {
  const dialog = el("dialog", "choice sr-move-dialog");
  const form = el("form", "");
  form.method = "dialog";
  const h = el("h2", "", t("移到 {sprint}", { sprint: next.name }));
  const intro = el("p", "", t("勾選的工作項目會改成 {sprint}（{start} 起）。", { sprint: next.name, start: dayText(next.start) || t("沒有日期") }));
  const list = el("div", "sr-move-list");
  const row = (w: AdoWorkItem, checked: boolean) => {
    const label = el("label", "sr-move-item");
    const box = el("input", "");
    box.type = "checkbox";
    box.checked = checked;
    const title = el("span", "sr-title", w.title);
    title.title = w.title;
    label.append(box, el("span", "sr-kind", w.kind), el("span", "sr-id", `#${w.id}`), title, ...parentNote(ctx, w), el("span", "sr-move-who", w.assignedTo ?? t("沒有指派")), el("span", "sr-move-state", w.state));
    list.append(label);
    return { w, box };
  };
  const mine = (w: AdoWorkItem) => view.who !== "me" || w.assignedTo === ctx.me;
  if (parents.length) list.append(el("div", "sr-move-head", t("還沒完成的 {n} 件", { n: items.length })));
  const boxes = items.map((w) => row(w, true));
  if (parents.length) {
    const others = parents.some((w) => !mine(w));
    list.append(el("div", "sr-move-head", t("它們的上層 {n} 件：自己也還沒完成", { n: parents.length }) + (others ? t("（別人負責的先不勾）") : "")));
    boxes.push(...parents.map((w) => row(w, mine(w))));
  }
  const actions = el("div", "choice-actions");
  const cancel = button("btn", t("取消"), () => dialog.close());
  const ok = el("button", "btn btn-primary", "");
  ok.type = "submit";
  const count = () => boxes.filter((b) => b.box.checked).length;
  const label = () => {
    ok.textContent = t("移過去（{n} 件）", { n: count() });
    ok.disabled = !count();
  };
  list.addEventListener("change", label);
  label();
  actions.append(cancel, ok);
  form.append(h, intro, list, actions);
  dialog.append(form);
  let running = false;
  dialog.addEventListener("cancel", (e) => {
    if (running) e.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (running) return;
    running = true;
    ok.disabled = cancel.disabled = true;
    const picked = boxes.filter((b) => b.box.checked).map((b) => b.w);
    void ctx
      .update(picked, { iteration: next.path }, (i) => {
        ok.textContent = t("移動中… {done}／{total}", { done: i, total: picked.length });
      })
      .finally(() => {
        running = false;
        view.selected.clear();
        dialog.close();
      });
  });
  document.body.append(dialog);
  dialog.showModal();
  ok.focus();
}

/** 上方：標題、日期、剩幾個工作天；右邊選 Sprint、依 Story／依人、所有人／只看我。 */
/** 依上層／依人。 */
function groupSeg(ctx: Ctx | null): HTMLElement {
  const seg = el("div", "sr-seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", t("分組"));
  for (const [mode, label] of [
    ["story", t("依上層")],
    ["person", t("依人")],
  ] as const) {
    const b = button("", label, () => {
      storage.save(GROUP_KEY, mode);
      view.filter = null;
      ctx?.rerender();
    });
    b.setAttribute("role", "radio");
    // 篩選「要注意的」時清單是平鋪的，兩個都不亮（按任一個回到分組）。
    b.setAttribute("aria-checked", String(!view.filter && groupMode() === mode));
    b.dataset.keep = `seg:${mode}`;
    seg.append(b);
  }
  return seg;
}

/** 所有人／只看我。 */
function whoPick(ctx: Ctx | null): HTMLElement {
  const who = el("select", "sr-who-pick");
  who.setAttribute("aria-label", t("看誰的"));
  who.dataset.keep = "who-pick";
  who.append(new Option(t("所有人"), "all", false, view.who === "all"), new Option(t("只看我"), "me", false, view.who === "me"));
  who.addEventListener("change", () => {
    view.who = who.value === "me" ? "me" : "all";
    ctx?.rerender();
  });
  return who;
}

/** 這個 Sprint 的時間過了多少（0～100，照工作天算）；不知道日期時是 null。 */
function timePassed(sprint: AdoTeamIteration, now: Date): number | null {
  if (!sprint.start || !sprint.finish) return null;
  const total = workdaysLeft(sprint.finish, new Date(`${sprintDay(sprint.start)}T12:00:00`));
  const left = workdaysLeft(sprint.finish, now);
  if (!total || left === null) return null;
  return Math.round((Math.min(total, Math.max(0, total - left)) / total) * 100);
}

/** 「還剩 N 個工作天」「已經結束」；還沒開始的 Sprint 寫「還沒開始」和總共幾個工作天（不是從今天算起）。 */
function leftPill(sprint: AdoTeamIteration, now: Date): HTMLElement | null {
  if (notStarted(sprint, now)) {
    const total = workdaysLeft(sprint.finish, new Date(`${sprintDay(sprint.start)}T12:00:00`));
    return el("span", "sr-left", total ? t("還沒開始・共 {n} 個工作天", { n: total }) : t("還沒開始"));
  }
  const left = workdaysLeft(sprint.finish, now);
  if (left === null) return null;
  const pill = el("span", "sr-left", left > 0 ? t("還剩 {n} 個工作天", { n: left }) : t("已經結束"));
  pill.classList.toggle("soon", left > 0 && left <= REMIND_WORKDAYS);
  return pill;
}

/**
 * 時間條：開始日、一條「時間過了多少」的長條（今天的位置畫一條線）、結束日，
 * 旁邊並排時間過了幾 %、完成幾 %：完成比時間落後太多時變成提醒的顏色。
 */
function timeBar(sprint: AdoTeamIteration, ctx: Ctx | null): HTMLElement | null {
  const pct = timePassed(sprint, ctx?.now ?? new Date());
  if (pct === null) return null;
  const box = el("div", "sr-time");
  const bar = el("span", "sr-time-bar");
  bar.style.setProperty("--pct", `${pct}%`);
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", t("時間過了 {pct}%", { pct }));
  bar.append(el("i", ""), el("u", ""));
  box.append(el("span", "sr-time-day", dayText(sprint.start)), bar, el("span", "sr-time-day", dayText(sprint.finish)));
  const future = notStarted(sprint, ctx?.now ?? new Date());
  if (!future) box.append(el("span", "sr-time-pct", t("時間過了 {pct}%", { pct })));
  if (ctx?.summary.counted.length && !future) {
    const done = percent(ctx.summary);
    const doneText = el("span", "sr-time-done", t("完成 {pct}%", { pct: done }));
    // 完成比時間落後超過 15 個百分點：可能趕不上。
    doneText.classList.toggle("behind", done + 15 < pct);
    box.append(doneText);
  }
  return box;
}

/**
 * 上方的標題區：第一列左邊是標題與更新時間，右邊是換 Sprint（‹ 選單 › 接成一個）；
 * 第二列是時間條（日期、時間過了多少、完成多少、還剩幾天）；第三列是一條工具列（區域、分組、看誰的），
 * 右邊是「把沒完成的移到下一個 Sprint…」（快結束時才是綠色）。
 */
function header(ctx: Ctx | null, scope: Scope | Loaded | null, redraw: () => void): HTMLElement {
  const head = el("div", "sr-head");
  const row1 = el("div", "sr-head-row");
  const titles = el("div", "sr-titles");
  const sprint = scope?.sprint;
  // 大標題捲出畫面時，上方的標頭在「Azure DevOps」後面帶出這個標題（和工作項目、Wiki 一樣，見 issue-view.ts 的 PAGE_HERO）。
  // 標題旁邊是「更新中…」「更新於 09:30」（灰色小字）。團隊不寫：下面的區域選單已經看得出來（滑鼠移到標題上看得到）。
  const line = el("div", "sr-title-line");
  const h1 = el("h1", "page-hero", sprint ? t("{sprint} 進度", { sprint: sprint.name }) : t("Sprint 進度"));
  if (scope?.team) h1.title = scope.team;
  const sync = el("span", "sr-sync");
  sync.setAttribute("aria-live", "polite");
  paintSync(sync);
  line.append(h1, sync);
  titles.append(line);
  const sub = el("div", "sr-sub");
  // 有時間條時日期與「還剩幾天」接在時間條那一行，這裡不重複。
  const time = sprint ? timeBar(sprint, ctx) : null;
  const dates = sprint && !time ? [dayText(sprint.start), dayText(sprint.finish)].filter(Boolean).join(" – ") : "";
  if (!scope) sub.append(el("span", "", t("讀取中…")));
  else if (dates) sub.append(el("span", "", dates));
  row1.append(titles);
  const go = (path: string) => {
    view.sprint = path;
    view.filter = null;
    view.selected.clear();
    redraw();
  };
  const pill = sprint ? leftPill(sprint, ctx?.now ?? new Date()) : null;
  if (pill) (time ?? sub).append(pill);
  // 看的不是目前的 Sprint：狀態旁邊一鍵回到目前的。
  const now = scope?.sprints.find((s) => s.current);
  if (now && sprint && now.path !== sprint.path) {
    const back = el("button", "sr-to-current", t("回到目前（{name}）", { name: now.name }));
    back.type = "button";
    back.id = "sr-to-current";
    back.prepend(icon("arrow-left"));
    back.addEventListener("click", () => go(now.path));
    sub.append(back);
  }
  if (sub.childElementCount) titles.append(sub);
  if (scope?.sprints.length) {
    const pick = el("select", "sr-sprint");
    pick.setAttribute("aria-label", t("Sprint"));
    pick.dataset.keep = "sprint";
    // 沒有進行中的 Sprint：第一項是「選一個 Sprint…」，不然清單停在最舊的那個、選它也沒有反應。
    if (!sprint) pick.append(Object.assign(new Option(t("選一個 Sprint…"), "", true, true), { disabled: true }));
    for (const s of scope.sprints) pick.append(new Option(s.current ? t("{name}（目前）", { name: s.name }) : s.name, s.path, false, s.path === sprint?.path));
    pick.addEventListener("change", () => go(pick.value));
    // 前一個、下一個 Sprint：一個一個往前看，不用在很長的清單裡找。
    const at = scope.sprints.findIndex((s) => s.path === sprint?.path);
    const step = (dir: -1 | 1) => {
      const label = dir < 0 ? t("前一個 Sprint") : t("下一個 Sprint");
      const target = at < 0 ? undefined : scope.sprints[at + dir];
      const b = el("button", "sr-step");
      b.type = "button";
      b.id = dir < 0 ? "sr-prev" : "sr-next";
      b.dataset.keep = b.id;
      b.title = target ? t("{label}：{name}", { label, name: target.name }) : label;
      b.setAttribute("aria-label", b.title);
      b.append(icon(dir < 0 ? "chevron-left" : "chevron-right"));
      b.disabled = !target;
      if (target) b.addEventListener("click", () => go(target.path));
      return b;
    };
    const nav = el("span", "sr-sprint-nav");
    nav.append(step(-1), pick, step(1));
    row1.append(nav);
  }
  head.append(row1);
  if (time) head.append(time);
  // 工具列：區域、分組、看誰的收在同一條。區域的按鈕往下捲、固定表頭出現時移到表頭裡（同一個按鈕）。
  const row2 = el("div", "sr-head-row");
  const tools = el("div", "sr-toolbar");
  const areaSlot = el("span", "sr-area-slot");
  if (scope?.areas.length) areaSlot.append(areaButton(scope.project, scope.areas));
  tools.append(areaSlot, el("span", "sr-sep"), groupSeg(ctx), el("span", "sr-sep"), whoPick(ctx));
  const folds = ctx ? foldables(ctx) : [];
  if (ctx && folds.length > 1) tools.append(el("span", "sr-sep"), foldAll(folds, ctx.rerender));
  row2.append(tools);
  // 篩選「要注意的」時用下面那一列的按鈕（移勾選的），上面不再放一個一樣的。
  // 沒有還沒完成的就不放（沒有東西可以移）。
  if (ctx?.next && !view.filter && ctx.summary.warnings.open.length) row2.append(moveButton(ctx, () => ctx.summary.warnings.open, true));
  head.append(row2);
  return head;
}

const percent = (s: SprintSummary) => (s.counted.length ? Math.round((s.done / s.counted.length) * 100) : 0);

/** 要注意的幾項：點一下只看那些（再點一下取消）。 */
function chipRow(ctx: Ctx): HTMLElement {
  const s = ctx.summary;
  const chips = el("div", "sr-chips");
  for (const [key, label, hot] of WARNINGS) {
    // 讀不到說明（伺服器沒有這個欄位）：不顯示「沒有說明」，免得以為都寫了。
    if (key === "nodesc" && !s.emptyDescription) continue;
    const n = s.warnings[key].length;
    const chip = button("sr-chip", "", () => {
      view.filter = view.filter === key ? null : key;
      view.selected.clear();
      ctx.rerender();
    });
    chip.dataset.warning = key;
    chip.dataset.keep = `chip:${key}`;
    chip.append(el("span", "", label()), el("b", hot && n ? "hot" : "", String(n)));
    chip.classList.toggle("on", view.filter === key);
    chip.setAttribute("aria-pressed", String(view.filter === key));
    chip.disabled = !n && view.filter !== key;
    chips.append(chip);
  }
  // 正在只看其中一種：旁邊有「顯示全部」，不用找回剛才按的那一個。
  if (view.filter) {
    const all = button("sr-chip-clear", t("顯示全部"), () => {
      view.filter = null;
      view.selected.clear();
      ctx.rerender();
    });
    all.prepend(icon("x"));
    all.dataset.keep = "chip-clear";
    chips.append(all);
  }
  return chips;
}

/**
 * 摘要：一張卡片。完成幾件與各狀態是同一件事，合成一條分段的長條（顏色和狀態圓點一樣）；
 * 下半部是要注意的。
 */
function summaryCard(ctx: Ctx): HTMLElement {
  const s = ctx.summary;
  const box = el("section", "sr-summary");
  const top = el("div", "sr-sum-top");
  const big = el("div", "sr-big");
  big.append(el("b", "", String(s.done)), el("span", "", t("／ {n} 件完成（算件數，不看工時）", { n: s.counted.length })), el("em", "", `${percent(s)}%`));
  const legend = el("div", "sr-legend");
  // 順序和下面的長條一樣（完成、待驗證、進行中、還沒開始）。
  const order = ["closed", "resolved", "active", "new", "removed"];
  const tone = (name: string) => order.indexOf(stateTone(name));
  for (const [name, n] of [...s.states].sort((a, b) => tone(a[0]) - tone(b[0]))) {
    const item = el("span", "");
    item.append(el("span", `ado-state-dot ${stateTone(name)}`), `${name} ${n}`);
    legend.append(item);
  }
  top.append(big, legend);
  const warn = el("div", "sr-sum-warn");
  warn.append(el("span", "sr-stat-label", t("要注意")), chipRow(ctx));
  box.append(top, progressBar(progressOf(s.counted), false), warn);
  return box;
}

/**
 * 往下捲、看不到上面的摘要時固定在最上面的表頭：Sprint、還剩幾天、區域、分組、看誰的，
 * 加上一行摘要與要注意的（點了和上面的一樣）。在版面上不佔高度（固定在最上面時才出現）。
 */
function stickyBar(ctx: Ctx): { wrap: HTMLElement; bar: HTMLElement; areaSlot: HTMLElement } {
  const wrap = el("div", "sr-sticky-wrap");
  const bar = el("div", "sr-sticky");
  bar.setAttribute("aria-hidden", "true");
  bar.inert = true;
  const s = ctx.summary;
  // 標題由上方的標頭帶出（「Azure DevOps › Sprint 105 進度」），這裡只放進度、還剩幾天和切換的按鈕。
  const row1 = el("div", "sr-sticky-row");
  const done = el("span", "sr-sticky-done");
  done.append(el("b", "", t("{done}／{total}", { done: s.done, total: s.counted.length })), t("完成・{pct}%", { pct: percent(s) }));
  row1.append(done, progressBar(progressOf(s.counted), false));
  const pill = leftPill(ctx.loaded.sprint, ctx.now);
  if (pill) row1.append(pill);
  const areaSlot = el("span", "sr-area-slot");
  row1.append(el("span", "sr-grow"), areaSlot, groupSeg(ctx), whoPick(ctx));
  const folds = foldables(ctx);
  if (folds.length > 1) row1.append(foldAll(folds, ctx.rerender, true));
  const row2 = el("div", "sr-sticky-row");
  row2.append(chipRow(ctx));
  bar.append(row1, row2);
  wrap.append(bar);
  return { wrap, bar, areaSlot };
}

/** 摘要捲出畫面時顯示固定表頭（區域的按鈕跟著移過去）；捲回來時收起。 */
let stickyWatch: IntersectionObserver | null = null;
function watchSticky(scroller: HTMLElement | null, summary: HTMLElement, sticky: ReturnType<typeof stickyBar>, headSlot: HTMLElement | null): void {
  stickyWatch?.disconnect();
  stickyWatch = null;
  if (!scroller || typeof IntersectionObserver === "undefined") return;
  const show = (on: boolean) => {
    sticky.bar.classList.toggle("on", on);
    sticky.bar.inert = !on;
    sticky.bar.setAttribute("aria-hidden", String(!on));
    const area = areaPick?.el;
    if (area && (on ? sticky.areaSlot : headSlot)) (on ? sticky.areaSlot : headSlot)!.append(area);
    if (on && keepFocus?.sticky && sticky.bar.parentElement?.parentElement) refocus(sticky.bar.parentElement.parentElement);
    else if (!on && keepFocus?.sticky) keepFocus = null;
  };
  stickyWatch = new IntersectionObserver(
    ([e]) => {
      if (!summary.isConnected) return stickyWatch?.disconnect();
      // 摘要整個捲到上面（不是還沒捲到的下面）時才顯示。
      show(!e.isIntersecting && e.boundingClientRect.bottom <= (e.rootBounds?.top ?? 0) + 1);
    },
    { root: scroller, threshold: 0 },
  );
  stickyWatch.observe(summary);
}

/** 畫出 Sprint 進度，開始讀取。 */
/** 重畫之前焦點在哪個按鈕上（`data-keep`），是不是在固定表頭裡。整頁重畫（換 Sprint）要等讀到才放得回去，所以記在外面。 */
let keepFocus: { key: string; sticky: boolean } | null = null;
function rememberFocus(page: Element | null): void {
  const at = document.activeElement as HTMLElement | null;
  if (at?.dataset.keep && page?.contains(at)) keepFocus = { key: at.dataset.keep, sticky: !!at.closest(".sr-sticky") };
}
/** 把焦點放回同一個按鈕：固定表頭裡的要等表頭出現（見 watchSticky）。那個按鈕還沒畫出來（讀取中）就先留著。 */
function refocus(page: HTMLElement): void {
  if (!keepFocus) return;
  const all = [...page.querySelectorAll<HTMLElement>(`[data-keep="${CSS.escape(keepFocus.key)}"]`)];
  const target = all.find((e) => !!e.closest(".sr-sticky") === keepFocus!.sticky) ?? all[0];
  if (!target) return;
  if (target.closest("[inert]")) return;
  keepFocus = null;
  target.focus({ preventScroll: true });
}

/** 右邊的大綱列出每一張卡片（上層或人），點了捲到那一張；篩選「要注意的」時是平鋪的清單，沒有卡片可列。 */
function syncOutline(body: HTMLElement, page: HTMLElement): void {
  if (!app.outlineView) return;
  const headings = [...page.querySelectorAll<HTMLElement>(".sr-card[data-outline]")].map((card, i) => {
    card.id = `sr-card-${i + 1}`;
    return { level: 1, line: 0, id: card.id, text: card.dataset.outline! };
  });
  app.outlineView = { ...app.outlineView, headings, body };
  renderOutline(headings);
}

/** 畫面上現在的內容（助理讀的，見 `sprintPageText`）。 */
let shown: { page: HTMLElement; sprint: AdoTeamIteration; summary: SprintSummary } | null = null;

/** 助理可以讀的 Sprint 進度（地端模型、允許讀 Azure DevOps 時，見 app/assistant.ts）；還沒讀到時是 null。 */
export function sprintPageText(): { name: string; text: string } | null {
  if (!shown?.page.isConnected) return null;
  return { name: t("Sprint 進度") + ".md", text: sprintMarkdown(shown.sprint, shown.summary, new Date()) };
}

function draw(body: HTMLElement): void {
  if (!desktop) return;
  rememberFocus(body.querySelector(".sr-page"));
  const page = el("div", "sr-page");
  page.dataset.pageHero = "";
  body.replaceChildren(page);
  const redraw = () => draw(body);
  // 標題下面已經寫「讀取中…」，這裡不再寫一次。
  page.append(header(null, null, redraw));
  let scope: Scope | null = null;
  let loaded: Loaded | null = null;
  // 換了區域：重新向伺服器查（只查選的區域，見 ado_sprint_items）。
  areaChanged = () => void fetchItems();
  // 不看 page.isConnected：回到這一頁時留著的畫面稍後才放回去，讀到時（render）才看。
  const mine = () => void fetchItems();
  refetch = mine;

  const render = () => {
    if (!loaded || afterDrag(render)) return;
    if (!page.isConnected) {
      // 讀到時已經切到別的內容（例如按了「復原」換回工作項目）：留著的畫面是舊的，回來時重畫。
      if (refetch === mine) issueView.forget("sprint-review");
      return;
    }
    const now = new Date();
    const me = app.ado?.account?.name ?? "";
    const areas = chosenAreas(loaded.project, loaded.areas);
    // 只看我、選的區域：上下層照全部的資料判斷（見 summarize）。
    const keep = (w: AdoWorkItem) => (view.who !== "me" || w.assignedTo === me) && inAreas(w.area, areas);
    const ctx: Ctx = {
      now,
      me,
      loaded,
      summary: summarize(loaded.data, now, keep),
      next: nextSprint(loaded.sprints, loaded.sprint),
      rerender: render,
      reload: () => void fetchItems(),
      reorder: loaded.data.ranks?.length && !loaded.data.truncated && view.who === "all" ? (order, moved) => void reorder(order, moved) : null,
      update: async (items, change, step) => {
        // 存的時候整頁先淡掉、不能再點（伺服器慢時連點兩次會送兩次），標題旁寫「儲存中…」。
        if (page.classList.contains("sr-saving")) return;
        page.classList.add("sr-saving");
        page.setAttribute("aria-busy", "true");
        setSync(page, { text: t("儲存中…"), error: false });
        const failed: string[] = [];
        for (const [i, w] of items.entries()) {
          step?.(i + 1);
          try {
            await desktop!.adoWorkItemUpdate(w.id, change);
          } catch (e) {
            failed.push(t("{id}：{reason}", { id: w.id, reason: errorMessage(e) }));
          }
        }
        page.classList.remove("sr-saving");
        page.removeAttribute("aria-busy");
        if (failed.length) toast(t("改好 {ok} 個，{fail} 個沒改成：{details}", { ok: items.length - failed.length, fail: failed.length, details: failed.join(t("；")) }), { tone: "error", duration: 15000 });
        else announce(t("已修改 {n} 個工作項目", { n: items.length }));
        void workItemsPanel?.refresh(true);
        await fetchItems();
      },
    };
    shown = { page, sprint: loaded.sprint, summary: ctx.summary };
    const sticky = stickyBar(ctx);
    const head = header(ctx, loaded, redraw);
    const summary = summaryCard(ctx);
    const out: HTMLElement[] = [sticky.wrap, head, summary];
    if (loaded.data.truncated)
      out.push(el("p", "sr-note-line", areas.length ? t("選的區域在這個 Sprint 超過 600 個工作項目，只算了前 600 個") : t("這個 Sprint 超過 600 個工作項目，只算了前 600 個：選區域可以縮小範圍")));
    if (!ctx.summary.counted.length) out.push(el("p", "sr-note-line", view.who === "me" ? t("這個 Sprint 沒有指派給你的工作項目") : areas.length ? t("選的區域在這個 Sprint 沒有工作項目") : t("這個 Sprint 還沒有工作項目")));
    else if (view.filter) out.push(...warningList(ctx, view.filter));
    else out.push(...(groupMode() === "person" ? personList(ctx) : storyList(ctx)));
    const top = body.closest<HTMLElement>(".issue-scroll")?.scrollTop ?? 0;
    // 用鍵盤操作（移動、收合、勾選、改狀態、切換）時：重畫之後焦點還在同一個按鈕上，可以接著按。
    rememberFocus(page);
    page.replaceChildren(...out);
    alignSlots(page);
    refocus(page);
    syncOutline(body, page);
    const scroller = body.closest<HTMLElement>(".issue-scroll");
    if (scroller) scroller.scrollTop = top;
    watchSticky(scroller, summary, sticky, head.querySelector(".sr-area-slot"));
  };

  const fail = (e: unknown) => {
    if (!page.isConnected) return;
    // 已經顯示著暫存（或上次讀到的）：留著，只在標題下面說更新失敗。
    if (loaded) {
      setSync(page, { text: t("更新失敗，顯示的是 {time} 的資料：{reason}", { time: timeText(savedAt), reason: errorMessage(e) }), error: true });
      return;
    }
    const line = el("p", "sr-note-line sr-error", t("讀不到 Sprint 的資料：{reason}", { reason: errorMessage(e) }));
    line.append(" ", button("btn btn-small load-retry", t("重試"), redraw));
    page.replaceChildren(header(null, scope, redraw), line);
  };

  /** 調整順序：先照新的先後顯示，存好之後可以復原；沒存成就放回原位。一次做一個。 */
  let moving = false;
  const reorder = async (order: number[], moved: number) => {
    const before = loaded;
    if (moving || !before?.data.ranks) return render();
    const show = (ranks: [number, number][]) => {
      // 存檔中換了 Sprint：不要把舊的畫回來。
      if (loaded?.sprint.path === before.sprint.path) loaded = { ...loaded, data: { ...loaded.data, ranks } };
      render();
    };
    moving = true;
    // 正在讀的是移動之前的順序：不要用。
    seq++;
    show(previewRanks(before.data.ranks, order));
    try {
      const changes = await desktop!.adoReorder(order, moved);
      const ranks = new Map(before.data.ranks);
      for (const c of changes) ranks.set(c.id, c.after);
      show([...ranks]);
      toast(t("已把 {id} 移到第 {n} 個，團隊在 Azure DevOps 也會看到", { id: `#${moved}`, n: order.indexOf(moved) + 1 }), {
        tone: "success",
        duration: 10000,
        action: {
          label: t("復原"),
          run: () =>
            void desktop!
              .adoReorderUndo(changes)
              .then(() => announce(t("已復原順序")))
              .catch((e) => toast(errorMessage(e), { tone: "error" }))
              .finally(sprintItemsChanged),
        },
      });
    } catch (e) {
      show(before.data.ranks);
      toast(errorMessage(e), { tone: "error" });
    } finally {
      moving = false;
    }
    await fetchItems();
  };

  let seq = 0;
  let savedAt = Date.now();
  const fetchItems = async () => {
    // 正在存順序：存完會再讀一次。
    if (!scope?.sprint || moving) return;
    const sprint = scope.sprint;
    const my = ++seq;
    const areas = chosenAreas(scope.project, scope.areas);
    if (loaded) setSync(page, { text: t("更新中…"), error: false });
    try {
      const data = await desktop!.adoSprintItems(scope.project, sprint.path, areas);
      if (my !== seq) return;
      loaded = { project: scope.project, team: scope.team, areas: scope.areas, sprints: scope.sprints, sprint, data };
      savedAt = Date.now();
      rememberLoaded(loaded, areas);
      syncNote = { text: t("更新於 {time}", { time: timeText(savedAt) }), error: false };
      render();
    } catch (e) {
      if (my === seq) fail(e);
    }
  };

  // 有暫存：先顯示（不用等伺服器），下面照常讀，讀到再換上（捲動位置不變）。
  syncNote = null;
  const cache = (() => {
    try {
      const c = cachedLoaded();
      if (!c) return null;
      loaded = c.loaded;
      savedAt = c.savedAt;
      scope = { project: loaded.project, team: loaded.team, areas: loaded.areas, sprints: loaded.sprints, sprint: loaded.sprint };
      syncNote = { text: t("更新中…"), error: false };
      render();
      return c;
    } catch {
      // 暫存的內容不能用（存壞了、或別的版本存的格式不一樣）：丟掉，當成沒有暫存，照常向伺服器讀。
      memo = [];
      storage.remove(CACHE_KEY);
      loaded = null;
      scope = null;
      savedAt = Date.now();
      syncNote = null;
      page.replaceChildren(el("p", "sr-note-line", t("讀取中…")));
      return null;
    }
  })();
  // 有暫存時工作項目馬上開始讀（照暫存的 Sprint、區域），不用等團隊和 Sprint 清單先回來。
  const early = cache ? fetchItems() : null;

  void loadScope()
    .then((s) => {
      const c = cache?.loaded;
      // 團隊、Sprint、區域都和暫存的一樣：剛才那次讀取就是要的。
      const same = !!c && !!early && s.project === c.project && s.sprint?.path === c.sprint.path && JSON.stringify(s.sprints) === JSON.stringify(c.sprints) && sameAreas(chosenAreas(s.project, s.areas), cache.areas);
      scope = s;
      if (same) return early;
      if (!page.isConnected) return;
      if (!s.sprint) {
        loaded = null;
        const none = s.sprints.length
          ? t("「{team}」現在沒有進行中的 Sprint：在上面選一個", { team: s.team })
          : t("「{team}」還沒有 Sprint：先在 Azure DevOps 幫這個團隊設定 Sprint", { team: s.team });
        page.replaceChildren(header(null, s, redraw), el("p", "sr-note-line", none));
        refocus(page);
        return;
      }
      // 沒有暫存：先顯示知道的（團隊、Sprint、日期），工作項目讀到再補上。
      if (!loaded) page.replaceChildren(header(null, s, redraw), el("p", "sr-note-line", t("讀取中…")));
      return fetchItems();
    })
    .catch(fail);
}

/**
 * Sprint 進度的來源：每次打開都用同一個（換了語言才重做），檢視才認得是看過的同一項，
 * 回來時用留著的畫面、問 `unchanged`（在這裡背景重新讀取），不會只顯示留著的舊畫面。
 */
let sprintSrc: { lang: string; source: IssueSource } | null = null;

function sprintSource(): IssueSource {
  if (sprintSrc?.lang === currentLang()) return sprintSrc.source;
  const made: IssueSource = {
    key: "sprint-review",
    origin: { kind: "sprint", icon: "gauge", text: t("Sprint 進度") },
    label: "Azure DevOps",
    title: t("Sprint 進度"),
    webUrl: "",
    fileName: t("Sprint 進度") + ".md",
    load: () => Promise.resolve(""),
    decorate: (body) => draw(body),
    // 從工作項目回來、切換分頁回來、關掉再打開：留著的畫面先顯示，背景重新讀取工作項目（狀態、指派可能改了），讀到再換上。
    unchanged: () => {
      refetch?.();
      return Promise.resolve(true);
    },
  };
  sprintSrc = { lang: currentLang(), source: made };
  return made;
}

/** 打開 Sprint 進度（已經開著就切過去並重新讀取）。 */
export function openSprintReview(): Promise<void> {
  return openItem(sprintSource());
}

// ---- 鈴鐺提醒：Sprint 結束前 2 個工作天，提醒一次 -----------------------------------

export interface SprintReminder {
  /** 已讀的鍵（同一個 Sprint 只提醒一次）。 */
  key: string;
  sprint: string;
  left: number;
  mine: number;
  team: number;
}

let reminder: SprintReminder | null = null;
let checkedAt = 0;

/** 鈴鐺要列的 Sprint 提醒（沒有就是 null）。 */
export const sprintReminder = (): SprintReminder | null => reminder;

/** 目前 Sprint 的進度（「今天」總覽的卡片、鈴鐺提醒用）：只算選的區域。 */
export interface SprintSnapshot {
  sprint: AdoTeamIteration;
  /** 還剩幾個工作天（含今天；沒有結束日期時是 null）。 */
  left: number | null;
  done: number;
  total: number;
  /** 我還沒完成的、團隊還沒完成的。 */
  mine: number;
  open: number;
}

/** 讀目前的 Sprint（設定的預設專案與團隊）；沒有進行中的 Sprint 時是 null，讀不到時丟出錯誤。 */
export async function sprintSnapshot(now = new Date()): Promise<SprintSnapshot | null> {
  const scope = await loadScope();
  const sprint = view.sprint ? currentSprint(scope.sprints, now) : scope.sprint;
  if (!sprint) return null;
  const areas = chosenAreas(scope.project, scope.areas);
  const data = await desktop!.adoSprintItems(scope.project, sprint.path, areas);
  const s = summarize(data, now, (w) => inAreas(w.area, areas));
  const me = app.ado?.account?.name ?? "";
  return { sprint, left: workdaysLeft(sprint.finish, now), done: s.done, total: s.counted.length, mine: s.warnings.open.filter((w) => w.assignedTo === me).length, open: s.warnings.open.length };
}

/** 背景檢查時看一次（半小時內看過就不再問伺服器）：目前的 Sprint 快結束了，算出我的、團隊還沒完成的件數。 */
export async function checkSprintReminder(): Promise<boolean> {
  if (!available() || Date.now() - checkedAt < 30 * 60_000) return false;
  checkedAt = Date.now();
  const before = JSON.stringify(reminder);
  try {
    const snap = await sprintSnapshot();
    const left = snap?.left ?? null;
    reminder = snap && left !== null && left >= 1 && left <= REMIND_WORKDAYS ? { key: `sprint:${snap.sprint.path}`, sprint: snap.sprint.name, left, mine: snap.mine, team: snap.open } : null;
  } catch {
    // 讀不到（權限、沒有團隊）：不提醒，下次再看。
  }
  return JSON.stringify(reminder) !== before;
}

export function initSprintReview(): void {
  commands.register({
    id: "ado-sprint-review",
    title: t("Azure DevOps：Sprint 進度"),
    // 改名前叫「收尾檢查」：打舊名稱也找得到（中英文都可以，不翻譯）。i18n-ignore
    keywords: "收尾檢查 Sprint review",
    group: "Azure DevOps",
    icon: "gauge",
    when: available,
    run: () => void openSprintReview(),
  });
}
