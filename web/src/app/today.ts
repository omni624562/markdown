/**
 * 「今天」總覽（連上 Azure DevOps 時）：一個分頁看完今天要注意的事，不用在 TFS 的好幾個頁面之間切換。
 *
 * - 需要注意：已過期、今天到期、接下來 3 個工作天到期的工作項目（指派給我、還沒結束）。
 * - 新指派或有更新：和左側「通知」裡同一份（點了一樣算已讀）。
 * - 提到我：最近 30 天在討論裡 @提到我的工作項目（舊版伺服器不支援時寫出來）。
 * - 我進行中的工作：指派給我、還沒結束的（先顯示背景檢查記住的，再換上剛讀到的）。
 * - Wiki 最近的修改：常用的 Wiki（沒設定時是 Wiki 面板正在看的那一個）最近 7 天的修改。
 *
 * 版面：日期、一排各區的數量（按了捲到那一區），下面一區接一區往下排；沒有內容的區塊縮成一行、排到最後面。
 * 每一區各自讀取（一起送出，不一個等一個），讀到之前先顯示「讀取中…」，讀不到時寫出原因；
 * 切到別的分頁再回來、按標頭的 ⟳ 都會重新讀一次。入口：起始頁、「通知」面板下面、指令面板「Azure DevOps：今天」。
 */
import { type AdoWiki, type AdoWikiChange, type AdoWorkItem, desktop } from "../desktop.ts";
import { classifyDue, dueLabel, queryBefore } from "../due-reminders.ts";
import { errorMessage } from "../error-log.ts";
import { timeAgo } from "../history-label.ts";
import { currentLang, t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";
import { DEFAULT_WORK_ITEM_FILTER } from "../work-item-filter.ts";
import { stateTone } from "../work-item-state.ts";
import { pageName } from "../wiki-text.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";
import { favoriteWikis } from "./favorite-lists.ts";
import { openItem } from "./item-tabs.ts";
import { todayNotices } from "./notifications.ts";
import { openWorkItemById } from "./quick-open.ts";
import { showWikiPage } from "./wiki-edit.ts";
import { showPanel } from "./workspace-ui.ts";

/** 每一區最多列幾項（其餘到工作項目面板、Wiki 面板看）。 */
const LIMIT = 10;
/** 到期的提前幾個工作天列出。 */
const DUE_LEAD = 3;
/** Wiki 的修改列最近幾天的。 */
const WIKI_DAYS = 7;
/** 最多看幾個 Wiki（每個都要問一次伺服器）。 */
const WIKI_MAX = 5;

export const available = (): boolean => !!desktop && !!app.ado?.account;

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
): { box: HTMLElement; chip: HTMLButtonElement; fill(rows: Row[] | null, error?: string, empty?: string): void } {
  const box = el("section", "today-section");
  box.dataset.section = id;
  const head = el("h2", "today-head");
  const count = el("span", "today-count");
  const note = el("span", "today-empty-note");
  head.append(icon(iconName), el("span", "today-head-title", title), count, note);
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

  const fill = (rows: Row[] | null, error?: string, empty?: string) => {
    const out: HTMLElement[] = [];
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

/** 要看哪幾個 Wiki：常用的；沒設定時是 Wiki 面板正在看的那一個。 */
function wantedWikis(all: AdoWiki[]): AdoWiki[] {
  const ids = favoriteWikis.load();
  const last = storage.load("ado-wiki");
  const picked = ids.length ? all.filter((w) => ids.includes(w.id)) : all.filter((w) => w.id === last);
  return picked.slice(0, WIKI_MAX);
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
  page.append(top, summary, column);
  body.replaceChildren(page);

  // 新指派或有更新：手上就有（「通知」面板的清單）。
  const fillNotices = () => notices.fill(todayNotices(), undefined, t("最近沒有新指派或有更新的工作項目"));
  fillNotices();

  // 到期：已過期、今天、接下來幾個工作天。
  due.fill(null);
  d.adoWorkItemsDue(queryBefore(now, DUE_LEAD))
    .then((items) => {
      const rows = classifyDue(items, now, { lead: DUE_LEAD }).map((e) => ({ ...itemRow(e.item, dueLabel(e)), unread: e.when !== "next" }));
      due.fill(rows, undefined, t("最近幾天沒有到期的工作項目"));
    })
    .catch((e) => due.fill([], t("讀不到到期的工作項目：{error}", { error: errorMessage(e) })));

  // 提到我：舊版伺服器不認得 @RecentMentions。
  mentioned.fill(null);
  d.adoWorkItemsMentioned()
    .then((items) => mentioned.fill(items.map((w) => itemRow(w, ago(w.changed))), undefined, t("最近 30 天沒有人在討論裡提到你")))
    .catch((e) => {
      const message = errorMessage(e);
      mentioned.fill([], /RecentMentions/i.test(message) ? t("這個伺服器版本不支援「提到我」的查詢（Azure DevOps Server 2019 起才有）") : t("讀不到提到你的工作項目：{error}", { error: message }));
    });

  // 我進行中的工作：先顯示背景檢查記住的，再換上剛讀到的。
  const showMine = (items: AdoWorkItem[], error?: string) => mine.fill(items.map((w) => itemRow(w, ago(w.changed))), error, t("目前沒有指派給你、還沒結束的工作項目"));
  if (app.pollItems.length) showMine(app.pollItems);
  else mine.fill(null);
  d.adoWorkItems("", DEFAULT_WORK_ITEM_FILTER)
    .then((items) => showMine(items))
    .catch((e) => showMine(app.pollItems, t("讀不到指派給你的工作項目：{error}", { error: errorMessage(e) })));

  // Wiki：常用的幾個一起讀，合在一起依時間排。
  wiki.fill(null);
  d.adoWikis()
    .then(async (all) => {
      const wikis = wantedWikis(all);
      if (!wikis.length) {
        wiki.fill([], undefined, t("還沒有選常用的 Wiki：在設定 → Azure DevOps 選，或先在 Wiki 面板打開一個 Wiki"));
        return;
      }
      const since = now.getTime() - WIKI_DAYS * 86_400_000;
      const lists = await Promise.allSettled(wikis.map((w) => d.adoWikiRecent(w).then((list) => list.map((c) => ({ w, c })))));
      const failed = lists.find((r): r is PromiseRejectedResult => r.status === "rejected");
      const changes = lists
        .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
        .filter(({ c }) => c.change !== "delete" && Date.parse(c.date) >= since)
        .sort((a, b) => Date.parse(b.c.date) - Date.parse(a.c.date));
      // 同一頁改了好幾次只列最新的一次。
      const seen = new Set<string>();
      const rows: Row[] = changes
        .filter(({ w, c }) => !seen.has(w.id + c.path) && !!seen.add(w.id + c.path))
        .map(({ w, c }: { w: AdoWiki; c: AdoWikiChange }) => ({
          title: pageName(c.path),
          meta: [wikis.length > 1 ? w.name : "", c.author, ago(c.date)].filter(Boolean).join("・"),
          open: () => showWikiPage(w, c.path),
        }));
      wiki.fill(rows, failed ? t("有些 Wiki 讀不到：{error}", { error: errorMessage(failed.reason) }) : undefined, t("最近 {n} 天沒有修改", { n: WIKI_DAYS }));
    })
    .catch((e) => wiki.fill([], t("讀不到 Wiki：{error}", { error: errorMessage(e) })));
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
