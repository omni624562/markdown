/**
 * 「今天」總覽（連上 Azure DevOps 時）：一個分頁看完今天要注意的事，不用在 TFS 的好幾個頁面之間切換。
 *
 * - 需要注意：已過期、今天到期、接下來 3 個工作天到期的工作項目（指派給我、還沒結束）。
 * - 新指派或有更新：和通知鈴鐺裡同一份（點了一樣算已讀）。
 * - 提到我：最近 30 天在討論裡 @提到我的工作項目（舊版伺服器不支援時寫出來）。
 * - 我進行中的工作：指派給我、還沒結束的（先顯示背景檢查記住的，再換上剛讀到的）。
 * - Wiki 最近的修改：Wiki 面板勾選的 Wiki 最近 7 天的修改。
 *
 * 版面：日期、一排各區的數量（按了捲到那一區），下面一區接一區往下排；沒有內容的區塊縮成一行、排到最後面。
 * 每一區各自讀取（一起送出，不一個等一個）：先顯示上次讀到的（記在本機，標題旁邊寫「更新中…」），讀到再換上；
 * 從來沒讀過的才顯示「讀取中…」，讀不到時寫出原因（上次的內容留著）；
 * 切到別的分頁再回來、按標頭的 ⟳ 都會重新讀一次。入口：起始頁、通知鈴鐺下面、指令面板「Azure DevOps：今天」。
 */
import { type AdoWiki, type AdoWikiChange, type AdoWorkItem, desktop } from "../desktop.ts";
import { classifyDue, dueLabel, queryBefore } from "../due-reminders.ts";
import { errorMessage } from "../error-log.ts";
import { timeAgo } from "../history-label.ts";
import { currentLang, t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { DEFAULT_WORK_ITEM_FILTER } from "../work-item-filter.ts";
import { stateTone } from "../work-item-state.ts";
import { pageName } from "../wiki-text.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";
import { selectedWikis } from "./favorite-lists.ts";
import { openItem } from "./item-tabs.ts";
import { todayNotices } from "./notifications.ts";
import { openWorkItemById } from "./quick-open.ts";
import { showWikiPage } from "./wiki-edit.ts";
import { showPanel } from "./workspace-ui.ts";
import { openSprintReview, sprintSnapshot, type SprintSnapshot } from "./sprint-review.ts";
import * as storage from "../storage.ts";
import { REMIND_WORKDAYS } from "../sprint-review.ts";

/** 每一區最多列幾項（其餘到工作項目面板、Wiki 面板看）。 */
const LIMIT = 10;
/** 到期的提前幾個工作天列出。 */
const DUE_LEAD = 3;
/** Wiki 的修改列最近幾天的。 */
const WIKI_DAYS = 7;
/** 最多看幾個 Wiki（每個都要問一次伺服器）。 */
const WIKI_MAX = 5;

export const available = (): boolean => !!desktop && !!app.ado?.account;

/** 上次讀到的結果（記在本機，換了伺服器不算數）：下次打開先顯示，不用等伺服器。 */
interface Last {
  due?: AdoWorkItem[];
  mentioned?: AdoWorkItem[];
  mine?: AdoWorkItem[];
  wiki?: { w: AdoWiki; c: AdoWikiChange }[];
  sprint?: SprintSnapshot;
}
const LAST_KEY = "today-last";
/** 每一區最多記幾項。 */
const LAST_MAX = 200;
let last: (Last & { server: string }) | null = null;

/**
 * 存的內容只留看起來對的：格式不對的那一區當成沒有（照常等伺服器），
 * 不要因為存壞了、或別的版本存的格式不一樣，讓「今天」打不開。
 */
function usable(saved: Last): Last {
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
  const str = (v: unknown) => typeof v === "string";
  const items = (v: unknown) =>
    Array.isArray(v) && v.every((w) => obj(w) && typeof w.id === "number" && str(w.title) && str(w.kind) && str(w.state) && str(w.webUrl)) ? (v as AdoWorkItem[]) : undefined;
  const wiki = (v: unknown) =>
    Array.isArray(v) && v.every((x) => obj(x) && obj(x.w) && str(x.w.id) && str(x.w.name) && obj(x.c) && str(x.c.path) && str(x.c.date) && str(x.c.change))
      ? (v as Last["wiki"])
      : undefined;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const s = saved.sprint as unknown;
  const sprint =
    obj(s) && obj(s.sprint) && str(s.sprint.name) && (s.left === null || num(s.left)) && num(s.total) && num(s.done) && num(s.mine) && num(s.open)
      ? (s as unknown as SprintSnapshot)
      : undefined;
  return { due: items(saved.due), mentioned: items(saved.mentioned), mine: items(saved.mine), wiki: wiki(saved.wiki), sprint };
}

function lastResults(): Last {
  const server = app.ado?.account?.url ?? "";
  if (last?.server === server) return last;
  last = { server };
  try {
    const saved = JSON.parse(storage.load(LAST_KEY) ?? "null") as (Last & { server?: unknown }) | null;
    if (saved && saved.server === server) last = { ...usable(saved), server };
  } catch {
    // 存的內容壞了：當成沒有。
  }
  return last;
}

function remember<K extends keyof Last>(key: K, value: Last[K]): void {
  const all = lastResults();
  all[key] = (Array.isArray(value) ? value.slice(0, LAST_MAX) : value) as Last[K];
  storage.save(LAST_KEY, JSON.stringify(all));
}

interface Row {
  title: string;
  meta: string;
  unread?: boolean;
  /** 狀態圓點的顏色（`ado-state-dot` 的 tone）。 */
  tone?: string;
  open(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * 一區：標題、數量與內容（讀取中、讀不到、沒有、清單），以及上面摘要列的那一顆（數量，按了捲到這一區）。
 * 沒有內容的區塊縮成一行、排到最後面。`more` 是標題右邊「全部…」的按鈕。
 */
function section(
  id: string,
  title: string,
  iconName: string,
  more?: { label: string; run(): void },
): { box: HTMLElement; chip: HTMLButtonElement; fill(rows: Row[] | null, error?: string, empty?: string, updating?: boolean): void } {
  const box = el("section", "today-section");
  box.dataset.section = id;
  const head = el("h2", "today-head");
  const count = el("span", "today-count");
  const note = el("span", "today-empty-note");
  // 顯示的是上次讀到的、正在問伺服器。
  const updating = el("span", "today-updating", t("更新中…"));
  updating.hidden = true;
  head.append(icon(iconName), el("span", "today-head-title", title), count, note, updating);
  if (more) {
    const b = el("button", "today-more");
    b.type = "button";
    b.append(more.label, icon("arrow-right"));
    b.addEventListener("click", () => more.run());
    head.append(b);
  }
  const list = el("div", "today-list");
  box.append(head, list);

  const chip = el("button", "today-chip");
  chip.type = "button";
  chip.dataset.section = id;
  const chipCount = el("b", "today-chip-count", "…");
  chip.append(icon(iconName), el("span", "", title), chipCount);
  chip.addEventListener("click", () => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  });

  const fill = (rows: Row[] | null, error?: string, empty?: string, stale = false) => {
    const out: HTMLElement[] = [];
    updating.hidden = !stale;
    const n = rows?.length ?? 0;
    count.textContent = n ? String(n) : "";
    chipCount.textContent = rows === null ? "…" : error && !n ? "!" : String(n);
    const unread = rows?.filter((r) => r.unread).length ?? 0;
    chip.classList.toggle("zero", rows !== null && !n && !error);
    chip.classList.toggle("hot", unread > 0);
    chip.title = rows === null ? t("讀取中…") : unread ? t("{n} 項沒看過", { n: unread }) : "";
    // 沒有內容（也沒有錯誤）：縮成一行，說明寫在標題旁邊，排到最後面。
    const isEmpty = rows !== null && !n && !error;
    box.classList.toggle("is-empty", isEmpty);
    note.textContent = isEmpty ? (empty ?? t("目前沒有")) : "";
    if (rows === null) out.push(el("p", "today-note", t("讀取中…")));
    else if (error && !n) out.push(el("p", "today-note today-error", error));
    else if (n) {
      if (error) out.push(el("p", "today-note today-error", error));
      for (const r of rows.slice(0, LIMIT)) {
        const b = el("button", "today-row");
        b.type = "button";
        b.classList.toggle("unread", !!r.unread);
        b.title = r.title;
        const dot = el("span", r.tone ? `today-dot ado-state-dot ${r.tone}` : "today-dot");
        b.append(dot, el("span", "today-title", r.title), el("span", "today-meta", r.meta));
        if (r.unread) b.setAttribute("aria-label", t("{title}（沒看過）", { title: r.title }));
        b.addEventListener("click", () => r.open());
        out.push(b);
      }
      if (n > LIMIT) out.push(el("p", "today-note", t("還有 {n} 項沒有列出", { n: n - LIMIT })));
    }
    list.replaceChildren(...out);
  };
  return { box, chip, fill };
}

const itemMeta = (w: AdoWorkItem, extra: string) => [t("{kind} {id}", { kind: w.kind, id: w.id }), w.state, extra].filter(Boolean).join("・");
const itemRow = (w: AdoWorkItem, extra = ""): Row => ({ title: w.title, meta: itemMeta(w, extra), tone: stateTone(w.state), open: () => void openWorkItemById(w.id) });
const ago = (iso: string | null | undefined) => (iso ? timeAgo(new Date(iso).getTime() || Date.now()) : "");

/** 要看哪幾個 Wiki：Wiki 面板勾選的。 */
function wantedWikis(all: AdoWiki[]): AdoWiki[] {
  const ids = selectedWikis.load();
  return all.filter((w) => ids.includes(w.id)).slice(0, WIKI_MAX);
}

/** 畫出總覽，各區一起開始讀取。 */
function draw(body: HTMLElement): void {
  const d = desktop;
  if (!d) return;
  const page = el("div", "today-page");
  const now = new Date();
  // 日期照介面的語言寫（不跟系統的地區設定，免得中文介面出現英文日期）。
  const date = now.toLocaleDateString(currentLang(), { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  // 重新讀取用標頭上的 ⟳（不另外放一個意思一樣的按鈕）。
  const top = el("p", "today-date", date);

  const due = section("due", t("需要注意"), "calendar-clock");
  const notices = section("notices", t("新指派或有更新"), "bell");
  const mentioned = section("mentioned", t("提到我"), "at-sign");
  const mine = section("mine", t("我進行中的工作"), "square-kanban", { label: t("全部工作項目"), run: () => showPanel("workitems") });
  const wiki = section("wiki", t("Wiki 最近的修改"), "book-open-text", { label: t("打開 Wiki 面板"), run: () => showPanel("wiki") });
  const all = [due, notices, mentioned, mine, wiki];
  // 上面一排：每一區的數量，按了捲到那一區。
  const summary = el("nav", "today-summary");
  summary.setAttribute("aria-label", t("今天總覽"));
  summary.append(...all.map((x) => x.chip));
  // 下面一區接一區往下排（單欄）。
  const column = el("div", "today-column");
  column.append(...all.map((x) => x.box));
  page.append(top, sprintCard(), summary, column);
  body.replaceChildren(page);

  // 新指派或有更新：手上就有（通知鈴鐺的清單）。
  const fillNotices = () => notices.fill(todayNotices(), undefined, t("最近沒有新指派或有更新的工作項目"));
  fillNotices();

  /** 一區工作項目：有上次的就先顯示（標「更新中…」），讀到再換上並記下來；讀不到時上次的留著，寫出原因。 */
  const load = (sec: typeof due, key: "due" | "mentioned" | "mine", fetch: () => Promise<AdoWorkItem[]>, rows: (items: AdoWorkItem[]) => Row[], empty: string, failed: (message: string) => string, first = lastResults()[key]) => {
    if (first) sec.fill(rows(first), undefined, empty, true);
    else sec.fill(null);
    fetch()
      .then((items) => {
        remember(key, items);
        sec.fill(rows(items), undefined, empty);
      })
      .catch((e) => sec.fill(first ? rows(first) : [], failed(errorMessage(e)), empty));
  };

  // 到期：已過期、今天、接下來幾個工作天。
  load(
    due,
    "due",
    () => d.adoWorkItemsDue(queryBefore(now, DUE_LEAD)),
    (items) => classifyDue(items, now, { lead: DUE_LEAD }).map((e) => ({ ...itemRow(e.item, dueLabel(e)), unread: e.when !== "next" })),
    t("最近幾天沒有到期的工作項目"),
    (error) => t("讀不到到期的工作項目：{error}", { error }),
  );

  // 提到我：舊版伺服器不認得 @RecentMentions。
  load(
    mentioned,
    "mentioned",
    () => d.adoWorkItemsMentioned(),
    (items) => items.map((w) => itemRow(w, ago(w.changed))),
    t("最近 30 天沒有人在討論裡提到你"),
    (error) => (/RecentMentions/i.test(error) ? t("這個伺服器版本不支援「提到我」的查詢（Azure DevOps Server 2019 起才有）") : t("讀不到提到你的工作項目：{error}", { error })),
  );

  // 我進行中的工作：背景檢查記住的最新，沒有才用上次打開時讀到的。
  load(
    mine,
    "mine",
    () => d.adoWorkItems("", DEFAULT_WORK_ITEM_FILTER),
    (items) => items.map((w) => itemRow(w, ago(w.changed))),
    t("目前沒有指派給你、還沒結束的工作項目"),
    (error) => t("讀不到指派給你的工作項目：{error}", { error }),
    app.pollItems.length ? app.pollItems : lastResults().mine,
  );

  // Wiki：面板勾選的幾個一起讀，合在一起依時間排。
  const since = now.getTime() - WIKI_DAYS * 86_400_000;
  const wikiEmpty = t("最近 {n} 天沒有修改", { n: WIKI_DAYS });
  /** 幾個 Wiki 的修改合在一起：最近幾天的、新的在前，同一頁改了好幾次只列最新的一次。 */
  const wikiRows = (changes: { w: AdoWiki; c: AdoWikiChange }[]): Row[] => {
    const seen = new Set<string>();
    const many = new Set(changes.map(({ w }) => w.id)).size > 1;
    return changes
      .filter(({ c }) => c.change !== "delete" && Date.parse(c.date) >= since)
      .sort((a, b) => Date.parse(b.c.date) - Date.parse(a.c.date))
      .filter(({ w, c }) => !seen.has(w.id + c.path) && !!seen.add(w.id + c.path))
      .map(({ w, c }) => ({
        title: pageName(c.path),
        meta: [many ? w.name : "", c.author, ago(c.date)].filter(Boolean).join("・"),
        open: () => showWikiPage(w, c.path),
      }));
  };
  const oldWiki = lastResults().wiki;
  if (oldWiki) wiki.fill(wikiRows(oldWiki), undefined, wikiEmpty, true);
  else wiki.fill(null);
  d.adoWikis()
    .then(async (all) => {
      const wikis = wantedWikis(all);
      if (!wikis.length) {
        remember("wiki", undefined);
        wiki.fill([], undefined, t("還沒有勾選 Wiki：在 Wiki 面板上方的選單勾選要看的 Wiki"));
        return;
      }
      const lists = await Promise.allSettled(wikis.map((w) => d.adoWikiRecent(w).then((list) => list.map((c) => ({ w, c })))));
      const failed = lists.find((r): r is PromiseRejectedResult => r.status === "rejected");
      const changes = lists
        .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
        .filter(({ c }) => Date.parse(c.date) >= since)
        .sort((a, b) => Date.parse(b.c.date) - Date.parse(a.c.date));
      // 全部讀到才記下來（少了一個 Wiki 的不完整）。
      if (!failed) remember("wiki", changes);
      wiki.fill(wikiRows(changes), failed ? t("有些 Wiki 讀不到：{error}", { error: errorMessage(failed.reason) }) : undefined, wikiEmpty);
    })
    .catch((e) => wiki.fill(oldWiki ? wikiRows(oldWiki) : [], t("讀不到 Wiki：{error}", { error: errorMessage(e) }), wikiEmpty));
}

/**
 * 目前 Sprint 的進度：Sprint、還剩幾個工作天、完成幾件（和 Sprint 進度一樣只算選的區域），點了打開 Sprint 進度。
 * 沒有進行中的 Sprint（或專案沒有團隊）時不顯示。
 */
function sprintCard(): HTMLElement {
  const card = el("button", "today-sprint");
  card.type = "button";
  card.addEventListener("click", () => void openSprintReview());
  const head = el("span", "today-sprint-head");
  const name = el("b", "today-sprint-name", t("Sprint"));
  const left = el("span", "today-sprint-left");
  const go = el("span", "today-sprint-go");
  go.append(t("看進度"), icon("arrow-right"));
  head.append(icon("gauge"), name, left, go);
  const bar = el("span", "sr-done-bar");
  bar.append(el("i", ""));
  const meta = el("span", "today-sprint-meta", t("讀取中…"));
  card.append(head, bar, meta);
  card.setAttribute("aria-label", t("Sprint 進度"));
  const paint = (s: SprintSnapshot) => {
    name.textContent = s.sprint.name;
    left.textContent = s.left === null ? "" : s.left > 0 ? t("還剩 {n} 個工作天", { n: s.left }) : t("已經結束");
    left.classList.toggle("soon", s.left !== null && s.left > 0 && s.left <= REMIND_WORKDAYS);
    const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
    bar.style.setProperty("--pct", `${pct}%`);
    meta.textContent = [
      t("完成 {done}／{total}（{pct}%）", { done: s.done, total: s.total, pct }),
      s.mine ? t("你還有 {n} 件沒完成", { n: s.mine }) : "",
      s.open ? t("團隊共 {n} 件沒完成", { n: s.open }) : t("都完成了"),
    ]
      .filter(Boolean)
      .join("・");
    card.setAttribute("aria-label", t("{sprint} 進度：{meta}", { sprint: s.sprint.name, meta: meta.textContent }));
  };
  // 上次讀到的先畫出來，讀到再換上。
  const old = lastResults().sprint;
  if (old) paint(old);
  void sprintSnapshot()
    .then((s) => {
      remember("sprint", s ?? undefined);
      if (!s) return card.remove();
      paint(s);
    })
    .catch((e) => {
      meta.textContent = t("讀不到 Sprint：{error}", { error: errorMessage(e) });
      meta.classList.add("today-error");
    });
  return card;
}

/** 打開「今天」總覽（已經開著就切過去並重新讀取）。 */
export function openToday(): Promise<void> {
  return openItem({
    key: "today",
    origin: { kind: "today", icon: "sun", text: t("今天") },
    label: "Azure DevOps",
    title: t("今天"),
    webUrl: "",
    fileName: t("今天") + ".md",
    load: () => Promise.resolve(""),
    decorate: (body) => draw(body),
  });
}

export function initToday(): void {
  commands.register({
    id: "ado-today",
    title: t("Azure DevOps：今天"),
    group: "Azure DevOps",
    icon: "sun",
    when: available,
    run: () => void openToday(),
  });
}
