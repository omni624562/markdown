/**
 * 起始頁的「指派給我的工作項目」（連上 Azure DevOps 時）：列前幾個，點了打開那一張。
 *
 * 不另外向伺服器讀：用背景檢查（work-item-updates.ts 的 pollWorkItems）維護的同一份清單
 * （`app.pollItems`，和工作項目面板「指派給我」同一份離線副本）。還沒讀到時顯示「讀取中…」，
 * 讀到或更新時重畫。
 */
import { desktop } from "../desktop.ts";
import { fillStartWork } from "../ui/start-page.ts";
import { app } from "./context.ts";
import { openWorkItemById } from "./quick-open.ts";
import { showPanel } from "./workspace-ui.ts";
import { openToday } from "./today.ts";
import { openSprintReview } from "./sprint-review.ts";

/** 背景檢查的結果：還沒讀過（null）、讀到了（""）、讀不到的原因。 */
let state: string | null = null;
let shown: HTMLElement | null = null;

function fill(page: HTMLElement): void {
  fillStartWork(page, {
    items: state === null && !app.pollItems.length ? null : app.pollItems,
    error: state && !app.pollItems.length ? state : undefined,
    open: (id) => void openWorkItemById(id),
    all: () => showPanel("workitems"),
    today: () => void openToday(),
    sprint: () => void openSprintReview(),
  });
}

export function renderStartWork(page: HTMLElement): void {
  shown = null;
  if (!desktop || !app.ado?.account) return;
  shown = page;
  fill(page);
}

/** 背景檢查讀完（`error` 是讀不到的原因）：起始頁還開著就重畫這一區。 */
export function startWorkUpdated(error?: string): void {
  state = error ?? "";
  if (shown?.isConnected && app.ado?.account) fill(shown);
}
