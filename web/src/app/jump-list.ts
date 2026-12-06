/**
 * Windows 工作列的跳躍清單（在工作列的 oMarker 圖示上按右鍵）：「工作」分類的動作由原生端
 * （desktop/src/jump_list.rs）建立，點了之後把動作名稱交給這裡，對應到指令執行。
 * oMarker 已經開著時收到 `jump-task` 事件；從清單打開 oMarker 時，啟動完成後問一次 `startup_task`。
 */
import { desktop } from "../desktop.ts";
import { checkNow } from "./background-checks.ts";
import { commands } from "./commands.ts";
import { reportError } from "./git-actions.ts";

/** 動作名稱 → 指令（「立即檢查」不是指令，和系統匣的同一件事）。 */
const TASKS: Record<string, string> = { new: "new", open: "open", "open-folder": "open-folder" };

export function runJumpTask(name: string): void {
  if (name === "check") checkNow();
  else if (TASKS[name]) void commands.run(TASKS[name]).catch(reportError);
}

/** 啟動完成（分頁都讀回來）之後呼叫。 */
export async function initJumpList(): Promise<void> {
  if (!desktop) return;
  await desktop.onJumpTask(runJumpTask);
  const task = await desktop.startupTask().catch(() => null);
  if (task) runJumpTask(task);
}
