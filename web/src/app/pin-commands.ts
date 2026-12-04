/**
 * 把常用的指令釘到標題列（「☰」的右邊，見 app/title-pins.ts）。
 * - 「☰」等選單裡的指令：滑鼠移上去時右邊出現圖釘，按一下（或按 →）就釘到標題列，再按一下取消；
 *   已經釘了的圖釘一直顯示。按右鍵也可以。
 * - 「☰」→「釘選常用指令…」：所有能釘的指令列成一張表，直接勾選（見 app/pin-manager.ts）。
 *
 * 舊版還可以釘到「檔案」面板上方：和標題列幾乎在同一塊，拿掉了；原本釘在那裡的指令讀設定時搬到標題列（settings.ts）。
 */
import { t } from "../i18n.ts";
import { ACTIVITY_LIMIT } from "../settings.ts";
import { checkAiApps } from "./ai-app-presence.ts";
import { onCommandPins, type MenuEntry } from "../ui/menu.ts";
import { toast, announce } from "../ui/toast.ts";
import { floatingMenu } from "./activity-bar.ts";
import { refreshTitlePins } from "./title-pins.ts";
import { openPinManager } from "./pin-manager.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";

/** 已經釘在標題列。 */
function isPinned(id: string): boolean {
  return app.settings.value.activityCommands.includes(id);
}

/** 釘到標題列，或從那裡移除。選單的圖釘、右鍵選單都走這裡，結果一樣。 */
function togglePin(id: string): void {
  const list = app.settings.value.activityCommands;
  const name = commands.get(id)?.title ?? id;
  if (list.includes(id)) {
    app.settings.update({ activityCommands: list.filter((x) => x !== id) });
    announce(t("已把「{name}」從標題列移除。", { name }));
    return;
  }
  if (list.length >= ACTIVITY_LIMIT) {
    toast(t("標題列最多釘 {n} 個按鈕。", { n: ACTIVITY_LIMIT }), { tone: "error" });
    return;
  }
  app.settings.update({ activityCommands: [...list, id] });
  announce(t("已把「{name}」釘到標題列，拖曳可以調整位置。", { name }));
}

/** 釘選的選項：釘到標題列（已經釘了的換成移除）。 */
export function pinEntry(id: string): MenuEntry {
  const pinned = isPinned(id);
  return { label: pinned ? t("從標題列移除") : t("釘到標題列"), icon: pinned ? "pin-off" : "pin", run: () => togglePin(id) };
}

/** 指令的右鍵選單：釘到標題列（已經釘了的換成移除），下面是「釘選常用指令…」。 */
function openPinMenu(id: string, at: DOMRect): void {
  for (const el of ["pin-menu-anchor", "pin-menu-anchor-popover"]) document.getElementById(el)?.remove();
  floatingMenu("pin-menu-anchor", [pinEntry(id), "-", "pin-manage"]).open(at);
}

export function initPinCommands(): void {
  onCommandPins({ toggle: togglePin, pinned: isPinned, context: openPinMenu });
  commands.register({
    id: "pin-manage",
    title: t("釘選常用指令…"),
    group: t("檢視"),
    icon: "pin",
    run: () => openPinManager(),
  });
  // 有沒有裝 Codex、Claude 是啟動後才查到的，視窗切回來時也會再查一次：釘上去的按鈕跟著更新。
  void checkAiApps().then(refreshTitlePins);
  window.addEventListener("focus", () => void checkAiApps().then(refreshTitlePins));
}
