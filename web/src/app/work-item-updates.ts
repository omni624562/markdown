/**
 * 工作項目：標出上次看過之後有更新的，定時在背景檢查（圖示上顯示數量）。
 */
import { holdNotice } from "./focus.ts";
import { startWorkUpdated } from "./start-work.ts";
import { commitDraftTools } from "./assistant-commit.ts";
import { authProblem } from "../auth-errors.ts";
import { setBounded } from "../bounded.ts";
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { GitPanel } from "../git-ui.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";
import { setErrorAction } from "../ui/toast.ts";
import { type SeenMap, trimSeen, remember, markSeen, markOf, markAllSeen } from "../workitem-seen.ts";
import { DEFAULT_WORK_ITEM_FILTER, workItemFilterKey } from "../work-item-filter.ts";
import { openGitHistory, historyView } from "./git-history.ts";
import { openWorkItemDraft } from "./work-item-draft.ts";
import { forgetListCopies, refreshKeptPages, withOfflineCopy } from "./offline-copies.ts";
import { workItemsPanel, wikiPanel, renderUnseenLine } from "./work-items-panel.ts";
import { app } from "./context.ts";
import { openPath, panelAvailable, setWikiRight, showPanel, wikiRightWanted } from "./workspace-ui.ts";
import { showFileMenu } from "./file-menu.ts";
import { showChangesMenu } from "./git-exclude.ts";
import { initOfflineBanner } from "./offline-banner.ts";
import { commands } from "./commands.ts";
import { compareWithHead, createPullRequest, reportError, resolveMergeConflict, switchBranch } from "./git-actions.ts";
import { issueView } from "./wiki-edit.ts";
import { openWorkItemById } from "./quick-open.ts";
import { refreshTitlePins } from "./title-pins.ts";
import { settingsDialog } from "./settings-ui.ts";
import { noticeTitle, recordWorkItemNotices, workItemSettled } from "./notifications.ts";
import { checkPinnedWorkItems, pinnedWorkItemLoaded } from "./pin-cleanup.ts";


export let workItemSeen: SeenMap | null = (() => {
  try {
    const v = JSON.parse(storage.load("workitem-seen") ?? "null") as unknown;
    return v && typeof v === "object" ? (v as SeenMap) : null;
  } catch {
    return null;
  }
})();
/**
 * 「指派給你」的清單記過了沒（`1`／`0`）：還沒記過時，第一次讀到的指派給你的項目都當成看過，不是新指派的
 * （先開了一張工作項目、先看了搜尋結果，`workItemSeen` 就有了，不能拿它當「記過了」）。
 * 舊版沒有這一項：已經有記錄的當成記過了（照舊標示新的）。
 */
let mineBaseline = (() => {
  const v = storage.load("workitem-seen-mine") ?? (workItemSeen ? "1" : "0");
  storage.save("workitem-seen-mine", v);
  return v === "1";
})();
/** 讀過的工作項目（開啟時找得到最後更新時間）。 */
const knownWorkItems = new Map<number, AdoWorkItem>();

/** 讀過的工作項目（清單上或打開過的）；沒讀過是 undefined。 */
export const knownWorkItem = (id: number): AdoWorkItem | undefined => knownWorkItems.get(id);

function saveSeen(next: SeenMap): void {
  // 指派給你的項目一定留著（不然會被搜尋結果擠掉，又變成「新的」）。
  workItemSeen = trimSeen(next, undefined, new Set(app.pollItems.map((w) => w.id)));
  storage.save("workitem-seen", JSON.stringify(workItemSeen));
}

/** 記下讀到的工作項目；`mine` 是指派給你、還沒結束的清單。 */
export function noteWorkItems(items: AdoWorkItem[], mine: boolean): void {
  for (const w of items) setBounded(knownWorkItems, w.id, w, app.CACHE_MAX);
  // 先換成新的清單：存檔時要留住指派給你的項目。
  if (mine) app.pollItems = items;
  const { seen, changed } = remember(workItemSeen, items, mine, !workItemSeen || (mine && !mineBaseline));
  if (changed) saveSeen(seen);
  if (mine && !mineBaseline) {
    mineBaseline = true;
    storage.save("workitem-seen-mine", "1");
  }
  renderWorkItemMarks();
}

/** 開啟工作項目時記下「看過了」，清掉清單上的小圓點。 */
export function workItemOpened(id: number): void {
  const item = knownWorkItems.get(id);
  if (!item) return;
  const { seen, changed } = markSeen(workItemSeen, item);
  if (!changed) return;
  saveSeen(seen);
  workItemsPanel?.refreshMarks();
  renderWorkItemMarks();
}

/**
 * 開著的工作項目讀到內容（開啟、重新整理、自己改過之後）：用伺服器上最新的更新時間記成看過，
 * 自己在 oMarker 裡改狀態、留言，不會又被標成「有更新」。
 */
export function workItemLoaded(item: AdoWorkItem): void {
  setBounded(knownWorkItems, item.id, item, app.CACHE_MAX);
  // 鈴鐺：已經不是你的、已經結束的馬上拿掉。
  workItemSettled(item);
  // 釘在圖示列的：結束了就自動拿掉。
  pinnedWorkItemLoaded(item);
  const { seen, changed } = markSeen(workItemSeen, item);
  if (changed) saveSeen(seen);
  // 「有 n 個新的或有更新」用的清單也換成最新的更新時間。
  app.pollItems = app.pollItems.map((w) => (w.id === item.id ? { ...w, changed: item.changed } : w));
  if (!changed) return;
  workItemsPanel?.refreshMarks();
  renderWorkItemMarks();
}

/** 指派給你的工作項目全部標示為看過（清單上的小圓點清掉）。 */
export function markAllWorkItemsSeen(): void {
  saveSeen(markAllSeen(workItemSeen, app.pollItems));
  workItemsPanel?.refreshMarks();
  renderWorkItemMarks();
}

/**
 * 清單上方「有 n 個新的或有更新」那一行。圖示列「工作項目」上不再放數字（和鈴鐺的數字容易混淆，
 * 有新的或有更新時看鈴鐺；清單裡的小圓點照舊）。
 */
export function renderWorkItemMarks(): void {
  renderUnseenLine();
}

let polling = false;
/** 在背景檢查指派給你的工作項目（視窗沒在看時略過）。 */
export async function pollWorkItems(): Promise<void> {
  // 縮小或在背景時，開了通知才檢查（要跳出通知）。
  if (polling || !desktop || !app.ado?.account || (document.hidden && !app.settings.value.adoNotify)) return;
  polling = true;
  try {
    const signature = () => app.pollItems.map((w) => `${w.id}@${w.changed}`).join();
    const before = signature();
    // 和「指派給你」的清單同一份副本。剛啟動時先用副本（鈴鐺上的數字馬上出來），背景讀完再檢查一次。
    const key = `wi-list::${workItemFilterKey(DEFAULT_WORK_ITEM_FILTER)}`;
    const fetch = () => desktop!.adoWorkItems("", DEFAULT_WORK_ITEM_FILTER);
    const first = !app.pollItems.length;
    noteWorkItems(await withOfflineCopy(key, fetch, first ? () => window.setTimeout(() => void pollWorkItems(), 0) : undefined, true), true);
    notifyNewWorkItems();
    // 釘在圖示列的工作項目：在網頁上結束了的也拿掉。
    void checkPinnedWorkItems();
    startWorkUpdated();
    // 面板上是同一份清單時，有新的或更新的項目就一起更新清單。
    if (before && signature() !== before && app.isDefaultFilter() && workItemsPanel?.showingList) void workItemsPanel.refresh(true);
    else workItemsPanel?.refreshMarks();
  } catch (e) {
    // 網路斷了就等下次再檢查；起始頁上說明讀不到。
    startWorkUpdated(e instanceof Error ? e.message : String(e));
  } finally {
    polling = false;
  }
}
/**
 * 通知過的工作項目：新指派的記編號，有更新的記「編號@更新時間」，同一個項目的同一次更新只通知一次。
 * 舊版只記編號（數字），讀進來當成新指派的紀錄。
 */
const notifiedWorkItems = new Set<string>(
  (() => {
    try {
      const v = JSON.parse(storage.load("wi-notified") ?? "[]") as unknown;
      return Array.isArray(v) ? v.filter((n) => typeof n === "number" || typeof n === "string").map(String) : [];
    } catch {
      return [];
    }
  })(),
);

/** 這個工作項目這一次要不要通知：新指派的看編號，有更新的看編號加更新時間。 */
export function noticeKey(w: { id: number; changed: string | null }, mark: "new" | "updated"): string {
  return mark === "new" ? String(w.id) : `${w.id}@${w.changed ?? ""}`;
}

/** 新指派給你、或你的工作項目有更新（還沒看過也還沒通知過）：oMarker 在背景時跳出系統通知。 */
function notifyNewWorkItems(): void {
  if (!desktop || !app.settings.value.adoNotify) return;
  const fresh = app.pollItems.flatMap((w) => {
    const mark = markOf(workItemSeen, w);
    if (!mark) return [];
    const key = noticeKey(w, mark);
    return notifiedWorkItems.has(key) ? [] : [{ w, mark, key }];
  });
  if (!fresh.length) return;
  for (const f of fresh) notifiedWorkItems.add(f.key);
  storage.save("wi-notified", JSON.stringify([...notifiedWorkItems].slice(-300)));
  // 標題列的鈴鐺裡也列出來（正在用 oMarker 時不跳 Windows 通知，那裡看得到）。
  recordWorkItemNotices(fresh);
  // 正在用 oMarker 時，鈴鐺上的數字就夠了。
  if (!document.hidden && document.hasFocus()) return;
  // 專注的時候先收起來（鈴鐺照樣列出），結束專注時告訴你有幾則。
  if (holdNotice(fresh.length)) return;
  const items = fresh.map(({ w, mark }) => ({ id: w.id, title: noticeTitle(w.title), kind: w.kind, updated: mark === "updated" }));
  void desktop.notifyWorkItems(items).catch(() => {});
}

/** 打開「工作項目」或「Wiki」面板。 */
export function showAdo(panel: "workitems" | "wiki"): void {
  showPanel(panel);
}
// 工作項目清單上方的「建立工作項目」。
const adoNew = document.createElement("button");

/**
 * 網路恢復或切回視窗時，重新讀取上次失敗的工作項目、Wiki 與開著的內容
 * （面板沒開著的，下次打開時本來就會重讀）。
 */
let lastAutoRetry = 0;
function retryRemoteLoads(force = false): void {
  const now = Date.now();
  if (!force && now - lastAutoRetry < 10_000) return;
  lastAutoRetry = now;
  if (app.sidePanel === "workitems") workItemsPanel?.retryFailed();
  if (app.sidePanel === "wiki") wikiPanel?.retryFailed();
  issueView.retryFailed();
}

export // 在 init 時建立。
let gitPanel: GitPanel | null;

/** 把目前開啟的本機資料夾上傳到 Azure DevOps，成功後更新原始碼控制面板。 */
export async function publishToAdo(): Promise<void> {
  const root = app.workspaceRoot;
  if (!app.ado || !root) return;
  if (await app.ado.publish(root.name)) await gitPanel?.refresh();
}

export function initWorkItemUpdates(): void {
  initOfflineBanner();
  commands.register({
    id: "workitems-mark-all-seen",
    title: t("工作項目：全部標示為已讀"),
    group: "Azure DevOps",
    icon: "check",
    when: () => app.pollItems.some((w) => markOf(workItemSeen, w)),
    run: () => markAllWorkItemsSeen(),
  });
  if (desktop) {
    void desktop.onNotificationOpen((id) => {
      if (id) void openWorkItemById(id);
      else showAdo("workitems");
    });
  }
  // 定時檢查交給 app/background-checks.ts（照設定的間隔，視窗藏到系統匣也繼續）。
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void pollWorkItems();
  });
  // 按「重新整理」一定向伺服器讀（不用剛讀到的結果）。
  app.$("#workitems-refresh").addEventListener("click", () => {
    forgetListCopies("wi-");
    void workItemsPanel?.refresh();
  });
  app.$("#wiki-refresh").addEventListener("click", () => {
    forgetListCopies("wiki");
    void wikiPanel?.refresh();
  });
  app.$("#wiki-dock").addEventListener("click", () => setWikiRight(!wikiRightWanted));
  adoNew.type = "button";
  adoNew.className = "btn icon-only";
  adoNew.id = "ado-new";
  adoNew.title = t("建立工作項目");
  adoNew.setAttribute("aria-label", t("建立工作項目"));
  adoNew.append(icon("plus"));
  adoNew.addEventListener("click", () => openWorkItemDraft());
  app.$("#workitems-refresh").before(adoNew);
  window.addEventListener("online", () => {
    retryRemoteLoads(true);
    void refreshKeptPages();
  });
  window.setTimeout(() => void refreshKeptPages(), 60_000);
  window.addEventListener("focus", () => retryRemoteLoads());
  // 登入過期、權杖失效的錯誤通知：直接附上重新登入的按鈕。
  setErrorAction((message) => {
    const problem = authProblem(message);
    const github = app.github;
    if (problem === "github" && github) return { label: t("重新登入 GitHub"), primary: true, run: () => void github.login() };
    if (problem === "ado" && app.ado) return { label: t("開啟連線設定"), primary: true, run: () => settingsDialog.open("Azure DevOps") };
    return undefined;
  });
  gitPanel = desktop && app.fileTree
      ? new GitPanel(app.$("#git-host"), app.$("#git-head"), desktop, app.settings, app.fileTree, app.github, {
          root: () => app.workspaceRoot?.path ?? null,
          open: (path) => void openPath(path).catch(reportError),
          resolve: (path, theirs) => void resolveMergeConflict(path, theirs).catch(reportError),
          compare: (path) => void compareWithHead(path).catch(reportError),
          compareRemote: (path, upstream) => void compareWithHead(path, upstream).catch(reportError),
          fileMenu: (path, x, y) => showFileMenu(path, "scm", x, y),
          changesMenu: (unchecked, x, y) => showChangesMenu(unchecked, x, y),
          switchBranch: () => void switchBranch().catch(reportError),
          createPr: () => void createPullRequest().catch(reportError),
          history: () => void openGitHistory().catch(reportError),
          openAdo: app.ado ? () => void app.ado!.openRepo() : null,
          publishAdo: app.ado ? () => void publishToAdo() : null,
          messageTools: commitDraftTools,
          changed: (status) => {
            // 提交、切換分支、拉取之後，開著的 Git 歷史跟著更新。
            const b = status?.branch;
            const key = status?.repo ? `${b?.name}|${b?.ahead}|${b?.behind}|${status.changes.length}|${status.merging}` : "";
            if (key !== app.gitHistoryKey) {
              app.gitHistoryKey = key;
              // 關掉資料夾、換到不是 Git 儲存庫的資料夾：Git 歷史一起收起來（不留一塊「還沒有開啟資料夾」）。
              if (!status?.repo) historyView?.close();
              else historyView?.refresh();
            }
            refreshTitlePins();
            app.renderFolderBranch(status);
            // Git 內建在程式裡：圖示一直顯示，還沒同步的資料夾點進去會引導上傳到 GitHub。
            const tab = app.$("#side-tab-git");
            tab.hidden = false;
            panelAvailable("git");
            const count = status?.repo ? status.changes.length : 0;
            const badge = app.$("#git-badge");
            badge.hidden = !count;
            badge.textContent = count > 99 ? "99+" : String(count);
            tab.setAttribute("aria-label", count ? t("原始碼控制（Git），{n} 個變更", { n: count }) : t("原始碼控制（Git）"));
            const label = tab.getAttribute("aria-label")!;
            tab.title = tab.dataset.keys ? t("{label}（{keys}）", { label, keys: tab.dataset.keys }) : label;
          },
        })
      : null;
}
