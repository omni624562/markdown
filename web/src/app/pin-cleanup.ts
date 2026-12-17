/**
 * 釘在左側圖示列的工作項目結束了（Closed、Removed 等），自動從圖示列拿掉：圖釘是「暫存」，處理完就不留著。
 *
 * - 什麼時候看：打開、在 oMarker 裡改了之後讀到最新的內容（`pinnedWorkItemLoaded`），以及每次背景檢查
 *   （`checkPinnedWorkItems`，一次查完所有釘著的，不一張一張讀）。在網頁上關掉的等下一次背景檢查。
 * - 只拿掉「釘著的時候還沒結束、後來才結束」的：本來就是結束的工作項目（例如留著當參考）釘上去不會被拿掉。
 *   看過還沒結束的編號記在 `pin-open-seen`（只留還釘著的）。
 * - 查不到（網路斷了、沒有權限、被刪掉）的不動，免得誤拿。
 * - 拿掉時跳一則提示，寫出是哪一張。
 */
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { toast } from "../ui/toast.ts";
import { isWorkItemShortcut, type WorkItemShortcut } from "../wiki-shortcuts.ts";
import { stateTone } from "../work-item-state.ts";
import { app } from "./context.ts";
import { barShortcuts, setBarShortcuts } from "./work-items-panel.ts";

const KEY = "pin-open-seen";

function loadSeen(): Set<number> {
  try {
    const v = JSON.parse(storage.load(KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);
  } catch {
    return new Set();
  }
}

const pinned = (): WorkItemShortcut[] => barShortcuts.filter(isWorkItemShortcut);
const done = (state: string | null | undefined) => ["closed", "removed"].includes(stateTone(state ?? ""));

/** 讀到這幾張的最新狀態：還沒結束的記下來，看過還沒結束、現在結束了的從圖示列拿掉。 */
function settle(items: Pick<AdoWorkItem, "id" | "state">[]): void {
  const on = pinned();
  if (!on.length) return;
  const seen = loadSeen();
  const before = JSON.stringify([...seen]);
  const gone: WorkItemShortcut[] = [];
  for (const w of items) {
    const s = on.find((p) => p.workItem === w.id);
    if (!s) continue;
    if (!done(w.state)) seen.add(w.id);
    else if (seen.has(w.id)) {
      gone.push(s);
      seen.delete(w.id);
    }
  }
  // 只記還釘著的。
  const kept = new Set([...seen].filter((id) => on.some((p) => p.workItem === id && !gone.includes(p))));
  if (JSON.stringify([...kept]) !== before) storage.save(KEY, JSON.stringify([...kept]));
  if (!gone.length) return;
  setBarShortcuts(barShortcuts.filter((s) => !gone.includes(s as WorkItemShortcut)));
  const names = gone.map((s) => t("{kind} {id}", { kind: s.kind, id: s.workItem })).join(t("、"));
  toast(t("{names} 已經結束，已從左側圖示列移除", { names }));
}

/** 剛釘上去、或讀到一張工作項目的最新內容。 */
export function pinnedWorkItemLoaded(item: Pick<AdoWorkItem, "id" | "state">): void {
  settle([item]);
}

/** 背景檢查：一次查完釘著的工作項目的狀態（沒有釘、沒連線就不問伺服器）。 */
export async function checkPinnedWorkItems(): Promise<void> {
  const ids = pinned().map((s) => s.workItem);
  if (!ids.length || !desktop || !app.ado?.account) return;
  try {
    settle(await desktop.adoWorkItemsByIds(ids));
  } catch {
    // 查不到就等下一次，不動圖示列。
  }
}
