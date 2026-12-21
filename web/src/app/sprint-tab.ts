/**
 * 左側圖示列的「Sprint 進度」圖示：放在面板圖示那一組的最後，點了打開 Sprint 進度的分頁（已經開著就切過去）。
 *
 * 和上面的面板圖示不同，它不是打開側邊欄的面板，所以不是 `role=tab`：不參與面板的切換與拖曳排序。
 * 連上 Azure DevOps 才顯示；圖示列的右鍵選單可以把它藏起來（和面板圖示一樣存在 `activityHidden`）。
 * 開著 Sprint 進度時，和下面的捷徑一樣在右下角加一個小圓點（左邊一條＋底色只給側邊欄開著的那個面板）。
 *
 * 不直接 import sprint-review.ts（它 import 工作項目面板，工作項目面板又要通知這裡）：透過指令打開。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { commands } from "./commands.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";

/** `activityHidden` 裡代表這個圖示的值。 */
export const SPRINT_TAB = "sprint-review";
/** Sprint 進度分頁的 key（app/sprint-review.ts 的 openSprintReview）。 */
const PAGE_KEY = "sprint-review";

let button: HTMLButtonElement | null = null;

export const sprintTabLabel = (): string => t("Sprint 進度");

/** 連上 Azure DevOps 了（和 Sprint 進度的指令看的一樣）。 */
export const sprintTabAvailable = (): boolean => !!desktop && !!app.ado?.account;

/** 建立圖示（放在面板圖示的最後）。 */
export function initSprintTab(): void {
  const b = document.createElement("button");
  b.type = "button";
  b.id = "side-page-sprint";
  b.className = "activity-page";
  b.title = t("Sprint 進度：這個 Sprint 完成了多少、還剩哪些");
  b.setAttribute("aria-label", sprintTabLabel());
  b.append(icon("gauge"));
  b.addEventListener("click", () => void commands.run("ado-sprint-review").catch(reportError));
  button = b;
  placeSprintTab();
  renderSprintTab();
}

/** 面板圖示重新排過（設定改了順序）：放回最後面。 */
export function placeSprintTab(): void {
  if (button) app.$(".activity-tabs").append(button);
}

/** 連線狀態、右鍵選單的勾選改變時：決定要不要顯示，並標出是不是開著。 */
export function renderSprintTab(): void {
  if (!button) return;
  button.hidden = !sprintTabAvailable();
  button.classList.toggle("user-hidden", app.settings.value.activityHidden.includes(SPRINT_TAB));
  markSprintTab();
}

/** 中間顯示的是 Sprint 進度時，圖示右下角加小圓點。 */
export function markSprintTab(): void {
  if (!button) return;
  // 和下面的捷徑一樣看 app.issueKey（打開時先設好，才通知這裡）。
  if (app.issueKey === PAGE_KEY) button.setAttribute("aria-current", "page");
  else button.removeAttribute("aria-current");
}
