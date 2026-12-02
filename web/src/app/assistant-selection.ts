/**
 * 選取文字的助理快速動作：在編輯區選了一段文字後，不必切到助理面板找按鈕，直接從浮動格式列的「助理」按鈕
 * 或右鍵選單的「助理」執行改寫、翻譯、精簡、改成條列…（所有會取代選取文字的動作，含設定裡自訂的）。
 *
 * 兩個入口用同一份項目、都走 `runAssistantAction`：右側欄切到助理，回答變成建議卡片，按「套用」才取代選取的文字。
 * 能不能送出照樣由助理自己判斷（設定的總開關、專案有沒有允許、Wiki／工作項目的內容不送）：
 * 助理沒開時兩個入口都不出現；開著但目前不能送時，助理面板會打開並說明原因，不會送出。
 */
import { ASSISTANT_ACTIONS, selectionActions } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { floatingMenu } from "./activity-bar.ts";
import { assistantEnabled, runAssistantAction } from "./assistant.ts";
import { app } from "./context.ts";

const ICON = "wand-sparkles";

/** 編輯區現在有選取文字（預覽沒有編輯區的選取範圍）。 */
function hasSelection(): boolean {
  return app.view !== "preview" && !app.editor.view.state.selection.main.empty;
}

/** 可以對選取的文字用助理：助理開著、目前是 Markdown 文件。 */
export function assistantSelectionAvailable(): boolean {
  return assistantEnabled() && app.cur.kind === "markdown";
}

/** 兩個入口共用的項目：內建的在前，自訂的（有的話）在分隔線後面。每次打開選單時才產生（自訂動作可能改過）。 */
function entries(): MenuEntry[] {
  const when = () => assistantSelectionAvailable() && hasSelection();
  const { builtin, custom } = selectionActions(app.settings.value.assistantActions);
  const item = (a: { id: string; label: () => string }): MenuEntry => ({ label: a.label(), when, run: () => runAssistantAction(a.id) });
  // 「轉成工作項目草稿」不取代選取的文字（回答是草稿），但一樣是對選取的文字做的事：放在同一個選單，不另外佔一項。
  const draft = ASSISTANT_ACTIONS.filter((x) => x.workItem).map(item);
  return [
    ...builtin.map(item),
    ...(draft.length ? (["-", ...draft] satisfies MenuEntry[]) : []),
    ...(custom.length ? (["-", { heading: t("自訂動作") }, ...custom.map(item)] satisfies MenuEntry[]) : []),
  ];
}

/** 右鍵選單的「助理」子選單（沒有選取文字、助理沒開時整個不出現）。 */
export function assistantSelectionSubmenu(): MenuEntry {
  return { label: t("助理"), icon: ICON, items: entries() };
}

let menu: ReturnType<typeof floatingMenu> | null = null;

/** 浮動格式列的「助理」按鈕：點了在按鈕旁邊列出可用的動作。助理沒開時是 null（不放按鈕）。 */
export function assistantSelectionButton(): HTMLElement | null {
  if (!assistantSelectionAvailable()) return null;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn icon-only assistant-selection";
  const label = t("助理：處理選取的文字");
  b.title = t("{label}（改寫、翻譯、精簡、改成條列…）", { label });
  b.setAttribute("aria-label", label);
  b.setAttribute("aria-haspopup", "menu");
  b.append(icon(ICON));
  // 用 mousedown 阻止預設行為，按下按鈕時編輯器才不會失去選取範圍。
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    menu ??= floatingMenu("assistant-selection-anchor", entries);
    menu.open(b.getBoundingClientRect());
  });
  return b;
}
