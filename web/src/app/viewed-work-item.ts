/**
 * 主要區域正在看的工作項目（讀到的內容）：建立工作項目時，專案、反覆項目、區域照它填（見 new-work-item.ts）。
 */
import type { AdoWorkItemDetail } from "../desktop.ts";
import { app } from "./context.ts";

/** 讀過內容的工作項目（只留最近的幾個）。 */
const details = new Map<number, AdoWorkItemDetail>();
const KEEP = 30;

/** 讀到工作項目的內容時記下來。 */
export function noteWorkItemDetail(d: AdoWorkItemDetail): void {
  details.delete(d.id);
  details.set(d.id, d);
  if (details.size > KEEP) details.delete(details.keys().next().value!);
}

/** 主要區域正在看的工作項目；看的是文件、Wiki，或還沒讀到內容時是 null。 */
export function viewedWorkItem(): AdoWorkItemDetail | null {
  const m = /^ado:(\d+)$/.exec(app.issueKey ?? "");
  return m ? (details.get(Number(m[1])) ?? null) : null;
}
