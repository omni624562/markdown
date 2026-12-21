/**
 * 刪除工作項目：從工作項目分頁的右鍵選單（最後一項，紅字）、指令面板「工作項目：刪除目前的工作項目…」，
 * 或上層的「相關工作項目」裡子項目那一列的垃圾桶。
 * 先確認（寫出類型、編號、標題；有子項目時提醒子項目不會一起刪除），焦點預設在「取消」。
 * 伺服器上只移到回收筒；刪除後顯示它的分頁回到上一頁（例如從 Sprint 進度點進來的，回到 Sprint 進度），
 * 沒有上一頁的分頁關掉；拿掉左側圖示列的捷徑、重新讀取清單與 Sprint 進度，
 * 顯示中的工作項目（例如它的上層）也重新讀取，「子項目」不再列出它。
 * 提示裡的「復原」在 oMarker 裡從回收筒還原，回到刪除前的樣子（不用打開網頁版的回收筒）。
 * 「相關工作項目」裡子項目那一列的垃圾桶也用這裡（同一個確認對話框），刪除後只拿掉那一列，不重新讀取整頁；
 * 「移除關聯」只拿掉關聯，不會刪除。
 */
import { type AdoWorkItem, type AdoWorkItemDetail, desktop } from "../desktop.ts";
import { currentLang, t } from "../i18n.ts";
import { choose } from "../ui/choice.ts";
import { announce, toast } from "../ui/toast.ts";
import { isWorkItemShortcut, type Shortcut } from "../wiki-shortcuts.ts";
import { dropItem } from "./item-tabs.ts";
import { forgetListCopies } from "./offline-copies.ts";
import { openWorkItemById } from "./quick-open.ts";
import { sprintItemsChanged } from "./sprint-review.ts";
import { issueView } from "./wiki-edit.ts";
import { barShortcuts, setBarShortcuts, workItemsPanel } from "./work-items-panel.ts";

/**
 * `detail` 是已經讀到的內容（算子項目用）；沒有時另外讀一次，讀不到就不寫子項目。
 * `refreshShown` 為 false 時不重新讀取顯示中的工作項目（從上層的子項目列刪除時，由那一列自己拿掉，不重刷頁面）。
 * 真的刪除了回傳 true（取消或失敗是 false）。
 */
export async function deleteWorkItem(
  item: AdoWorkItem,
  detail: AdoWorkItemDetail | null,
  { refreshShown = true }: { refreshShown?: boolean } = {},
): Promise<boolean> {
  const info = detail ?? (await desktop!.adoWorkItem(item.id).catch(() => null));
  const children = info?.relations.filter((r) => r.link === "child") ?? [];
  const name = t("{kind} {id}「{title}」", { kind: item.kind, id: item.id, title: item.title });
  const parts = [
    children.length === 1
      ? t("底下有 1 個子項目（{child}），不會一起刪除，刪除後它會變成沒有上層。", { child: `${children[0].kind} ${children[0].id}` })
      : children.length > 1
        ? t("底下有 {n} 個子項目，不會一起刪除，刪除後它們會變成沒有上層。", { n: children.length })
        : "",
    t("刪除後會移到 Azure DevOps 的回收筒，可以按「復原」還原。"),
  ].filter(Boolean);
  const choice = await choose(t("刪除 {name}？", { name }), parts.join(currentLang() === "en" ? " " : ""), [
    { id: "delete", label: t("刪除"), danger: true },
    { id: "cancel", label: t("取消") },
  ]);
  if (choice !== "delete") return false;
  try {
    await desktop!.adoWorkItemDelete(item.id);
  } catch (e) {
    toast(String(e), { tone: "error" });
    return false;
  }
  // 它的分頁回到上一頁（例如從 Sprint 進度點進來的，回到 Sprint 進度），沒有上一頁的分頁關掉；
  // 圖示列上的捷徑一併拿掉；清單、顯示中的上層、Sprint 進度重新讀取。
  const undo = dropItem(`ado:${item.id}`);
  const before = barShortcuts;
  const left = before.filter((s) => !isWorkItemShortcut(s) || s.workItem !== item.id);
  const removed = before.filter((s) => !left.includes(s));
  if (removed.length) setBarShortcuts(left);
  const reload = () => {
    forgetListCopies("wi-");
    void workItemsPanel?.refresh(true);
    sprintItemsChanged();
  };
  reload();
  if (refreshShown && issueView.shownKey?.startsWith("ado:")) void issueView.refresh(true);
  toast(t("已刪除 {name}", { name }), {
    tone: "success",
    duration: 15000,
    action: {
      label: t("復原"),
      run: () => void restore(item, { undo, shortcuts: removed.length ? { before, left, removed } : null, reload, refreshShown }),
    },
  });
  return true;
}

/** 「復原」：從回收筒還原，回到刪除前的樣子（分頁換回它、圖示列的捷徑放回去），清單重新讀取。 */
async function restore(
  item: AdoWorkItem,
  how: {
    undo: () => boolean;
    /** 刪除時從圖示列拿掉的捷徑：圖示列之後沒動過就整個換回原本的（位置不變），動過就加在最後。 */
    shortcuts: { before: Shortcut[]; left: Shortcut[]; removed: Shortcut[] } | null;
    reload: () => void;
    refreshShown: boolean;
  },
): Promise<void> {
  const name = t("{kind} {id}「{title}」", { kind: item.kind, id: item.id, title: item.title });
  try {
    await desktop!.adoWorkItemRestore(item.project, item.id);
  } catch (e) {
    toast(t("沒有復原 {name}：{reason}", { name, reason: e instanceof Error ? e.message : String(e) }), { tone: "error" });
    return;
  }
  const sc = how.shortcuts;
  if (sc && !barShortcuts.some((s) => isWorkItemShortcut(s) && s.workItem === item.id))
    setBarShortcuts(barShortcuts === sc.left ? sc.before : [...barShortcuts, ...sc.removed]);
  how.reload();
  // 從工作項目自己的分頁刪除的：換回它；從上層的子項目列刪除的：上層重新讀取，那一列回來。
  if (!how.refreshShown) void issueView.refresh(true);
  else if (!how.undo()) await openWorkItemById(item.id);
  announce(t("已復原 {name}", { name }));
}
