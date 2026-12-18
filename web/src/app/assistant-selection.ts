/**
 * 選取文字的助理快速動作：在編輯區選了一段文字後，不必切到助理面板找按鈕，直接從浮動格式列的「助理」按鈕
 * 或右鍵選單的「助理」執行改寫、翻譯、精簡、改成條列…（所有會取代選取文字的動作，含設定裡自訂的）。
 *
 * 兩個入口用同一份項目、都走 `runAssistantAction`：右側欄切到助理，回答變成建議卡片，按「套用」才取代選取的文字。
 * 「翻譯」是子選單，選語言（記住上次的，app/assistant-translate.ts）。
 * 工作項目、Wiki 頁面、Office 文件等檢視分頁選取文字時，浮出的「助理」按鈕（app/view-selection-bar.ts）也用同一份項目，
 * 只是回答放在助理面板裡（檢視分頁不能改原文）。
 * 能不能送出照樣由助理自己判斷（設定的總開關、專案有沒有允許、Wiki／工作項目的內容不送）：
 * 助理沒開時兩個入口都不出現；開著但目前不能送時，助理面板會打開並說明原因，不會送出。
 */
import { ASSISTANT_ACTIONS, type AssistantAction, selectionActions } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { floatingMenu } from "./activity-bar.ts";
import { assistantEnabled, localFits, runAssistantAction } from "./assistant.ts";
import { translateSubmenu } from "./assistant-translate.ts";
import { app } from "./context.ts";

const ICON = "sparkles";

/** 編輯區現在有選取文字（預覽沒有編輯區的選取範圍）。 */
function hasSelection(): boolean {
  return app.view !== "preview" && !app.editor.view.state.selection.main.empty;
}

/** 可以對選取的文字用助理：助理開著、目前是 Markdown 或純文字（.txt、程式碼）文件（JSON 不算）。 */
export function assistantSelectionAvailable(): boolean {
  return assistantEnabled() && (app.cur.kind === "markdown" || app.cur.kind === "text");
}

/**
 * 入口共用的項目：內建的在前，自訂的（有的話）在分隔線後面。每次打開選單時才產生（自訂動作可能改過）。
 * `when`：編輯區要有選取文字；檢視分頁的按鈕只在有選取時出現，不用再判斷。
 * `prepare`：執行前先做的事（預覽裡選的文字要先對回原文），回傳 false 就不執行。
 */
export function selectionEntries(
  when: () => boolean = () => assistantSelectionAvailable() && hasSelection(),
  prepare: () => boolean = () => true,
): MenuEntry[] {
  const all = selectionActions(app.settings.value.assistantActions);
  // 地端模型不列出不適合的動作（例如改成口語）。
  const builtin = all.builtin.filter(localFits);
  const custom = all.custom;
  const run = (a: AssistantAction) => () => prepare() && runAssistantAction(a.id);
  const item = (a: AssistantAction): MenuEntry =>
    // 翻譯是子選單（子選單沒有 `when`：不能用時換成不列出的一般項目）。
    a.id === "translate" && when()
      ? translateSubmenu(run(a), { icon: a.icon })
      : { label: a.label(), icon: a.icon ?? "wand-sparkles", when, run: run(a) };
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
  return { label: t("助理"), icon: ICON, items: selectionEntries() };
}

let menu: ReturnType<typeof floatingMenu> | null = null;

/** 「✦ 助理」按鈕（有字，一眼看得出是助理）：編輯區的浮動格式列與檢視分頁的浮動按鈕共用。 */
export function assistantButton(): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn assistant-selection";
  b.title = t("助理：改寫、翻譯、精簡、改成條列…");
  b.setAttribute("aria-haspopup", "menu");
  b.append(icon(ICON), Object.assign(document.createElement("span"), { textContent: t("助理") }));
  return b;
}

/** 浮動格式列的「助理」按鈕：點了在按鈕旁邊列出可用的動作。助理沒開時是 null（不放按鈕）。 */
export function assistantSelectionButton(): HTMLElement | null {
  if (!assistantSelectionAvailable()) return null;
  const b = assistantButton();
  // 用 mousedown 阻止預設行為，按下按鈕時編輯器才不會失去選取範圍。
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => {
    menu ??= floatingMenu("assistant-selection-anchor", () => selectionEntries());
    menu.open(b.getBoundingClientRect());
  });
  return b;
}
