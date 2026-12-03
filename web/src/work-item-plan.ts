/**
 * 工作項目的規劃資訊（Azure DevOps 網頁右側「Planning」「Effort」「Implementation」那一區）：
 * 活動、原始估計、已完成工時、剩餘工時、整合的組建。這裡只有純函式（數字的寫法、哪些欄位有值），
 * 畫面在 app/work-item-plan.ts。
 */

/** 規劃資訊用到的欄位（`AdoWorkItemDetail` 的一部分）。 */
export interface PlanSource {
  activity?: string | null;
  originalEstimate?: number | null;
  completed?: number | null;
  remaining?: number | null;
  integrationBuild?: string | null;
}

export type PlanKey = "activity" | "originalEstimate" | "completed" | "remaining" | "integrationBuild";

/** 一個有值的欄位：文字（活動、整合的組建）或工時（小時）。 */
export type PlanEntry = { key: PlanKey; text: string; hours?: undefined } | { key: PlanKey; hours: number; text?: undefined };

/** 工時好讀的寫法：最多兩位小數、去掉多餘的 0（`1.560278` → `1.56`、`4` → `4`、`2.50` → `2.5`）。 */
export function hoursShort(h: number): string {
  const s = String(Number(h.toFixed(2)));
  return s === "-0" ? "0" : s;
}

/** 完整的數字（滑鼠提示用）：伺服器給幾位就幾位；極小或極大的數字不用科學記號。 */
export function hoursFull(h: number): string {
  const s = String(h);
  if (!s.includes("e")) return s === "-0" ? "0" : s;
  return Math.abs(h) < 1 ? String(Number(h.toFixed(6))).replace(/^-0$/, "0") : h.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 6 });
}

const hours = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: string | null | undefined): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/**
 * 有值的欄位，依畫面上的順序。沒有填、這個類型沒有這個欄位（伺服器沒回傳）的不列出；
 * 工時是 0 也算有填（例如已關閉的 Task 剩餘 0 小時）。
 */
export function planEntries(d: PlanSource): PlanEntry[] {
  const out: PlanEntry[] = [];
  const activity = text(d.activity);
  if (activity) out.push({ key: "activity", text: activity });
  if (hours(d.originalEstimate)) out.push({ key: "originalEstimate", hours: d.originalEstimate });
  if (hours(d.completed)) out.push({ key: "completed", hours: d.completed });
  if (hours(d.remaining)) out.push({ key: "remaining", hours: d.remaining });
  const build = text(d.integrationBuild);
  if (build) out.push({ key: "integrationBuild", text: build });
  return out;
}

/**
 * 已完成工時佔原始估計的百分比（四捨五入到整數；超過估計時會大於 100）。
 * 沒有原始估計、估計是 0 或沒有已完成工時時是 null。
 */
export function estimateUsed(d: PlanSource): number | null {
  if (!hours(d.originalEstimate) || !hours(d.completed) || d.originalEstimate <= 0 || d.completed < 0) return null;
  return Math.round((d.completed / d.originalEstimate) * 100);
}
