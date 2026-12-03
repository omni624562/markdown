/**
 * 工作項目分頁上方的「規劃」一區（Azure DevOps 網頁右側 Planning／Effort／Implementation 的資訊）：
 * 活動、原始估計、已完成工時、剩餘工時、整合的組建。放在狀態那一排小標籤的下面，另起一排，不把上面那一排塞爆。
 * 有值的才顯示；都沒有值（這個類型沒有這些欄位、伺服器沒回傳、沒填）整區不出現。
 * 工時最多兩位小數（1.560278 → 1.56 小時），滑鼠提示是完整的數字。目前只顯示，不能在這裡改。
 */
import { t } from "../i18n.ts";
import { PLAN_LABELS } from "../issue-doc.ts";
import { type PlanKey, type PlanSource, estimateUsed, hoursFull, hoursShort, planEntries } from "../work-item-plan.ts";

const planLabels = (): Record<PlanKey, string> => ({
  activity: PLAN_LABELS.activity(),
  originalEstimate: PLAN_LABELS.originalEstimate(),
  completed: PLAN_LABELS.completed(),
  remaining: PLAN_LABELS.remaining(),
  integrationBuild: PLAN_LABELS.integrationBuild(),
});

/**
 * 從內容最上面的欄位表（issue-doc.ts 產生的 Markdown）讀出規劃的欄位；要在欄位表被整理成標題區塊
 * （ui/work-item-look.ts 會把表格拿掉）之前呼叫。離線副本存的也是同一份 Markdown，所以離線時一樣看得到。
 * 沒有欄位表（標題區塊已經整理好、沿用舊的）時回傳 null。
 */
export function readPlan(body: HTMLElement): PlanSource | null {
  const table = body.querySelector<HTMLTableElement>(":scope > h1 + table");
  if (!table) return null;
  const cells = new Map<string, string>();
  for (const row of table.tBodies[0]?.rows ?? []) {
    const [label, value] = row.cells;
    if (label && value) cells.set(label.textContent?.trim() ?? "", value.textContent?.trim() ?? "");
  }
  const labels = planLabels();
  const text = (key: PlanKey) => cells.get(labels[key]) ?? null;
  const hours = (key: PlanKey) => {
    const n = Number.parseFloat(text(key) ?? "");
    return Number.isFinite(n) ? n : null;
  };
  return {
    activity: text("activity"),
    originalEstimate: hours("originalEstimate"),
    completed: hours("completed"),
    remaining: hours("remaining"),
    integrationBuild: text("integrationBuild"),
  };
}

/** 畫上（或重畫）規劃一區；`d` 是 `readPlan` 讀到的欄位。 */
export function renderPlan(body: HTMLElement, d: PlanSource): void {
  const hero = body.querySelector<HTMLElement>(":scope > .ado-hero");
  if (!hero) return;
  hero.querySelector(":scope > .ado-plan")?.remove();
  const entries = planEntries(d);
  if (!entries.length) return;
  const labels = planLabels();
  const plan = document.createElement("div");
  plan.className = "ado-plan";
  plan.setAttribute("role", "group");
  plan.setAttribute("aria-label", t("規劃"));
  const title = document.createElement("span");
  title.className = "ado-plan-title";
  title.textContent = t("規劃");
  plan.append(title);
  const used = estimateUsed(d);
  for (const e of entries) {
    const chip = document.createElement("span");
    chip.className = "ado-fact ado-plan-item";
    chip.dataset.plan = e.key;
    const label = document.createElement("span");
    label.className = "ado-plan-label";
    label.textContent = labels[e.key];
    const value = document.createElement("b");
    value.className = "ado-plan-value";
    chip.append(label, value);
    if (e.hours === undefined) {
      value.textContent = e.text;
      chip.title = labels[e.key] + "\n" + e.text;
    } else {
      value.textContent = t("{n} 小時", { n: hoursShort(e.hours) });
      chip.title = labels[e.key] + "\n" + t("{n} 小時", { n: hoursFull(e.hours) });
      if (e.key === "completed" && used !== null) {
        const ratio = document.createElement("span");
        ratio.className = "ado-fact-muted ado-plan-ratio";
        ratio.textContent = `${used}%`;
        chip.append(ratio);
        chip.title += "\n" + t("原始估計的 {n}%", { n: used });
      }
    }
    plan.append(chip);
  }
  // 小標籤那一排的下面、專案與標籤那一行的上面。
  const facts = hero.querySelector(":scope > .ado-facts");
  if (facts) facts.after(plan);
  else (hero.querySelector(":scope > h1") ?? hero.lastElementChild)?.after(plan);
}
