/**
 * 設定的「恢復預設值…」：按下去先問，並列出使用者自己加的、會跟著清掉的東西
 *（以前按一下就全部清掉，自訂範本和快速鍵也沒了，不會問、也拿不回來）。
 */
import { DEFAULTS, type Settings } from "../settings.ts";
import { t } from "../i18n.ts";
import { choose } from "./choice.ts";

/** 使用者自己加的、恢復預設值時會清掉的東西（只列實際有的）。 */
export function resetLosses(s: Settings): string[] {
  const out: string[] = [];
  if (s.templates.length) out.push(t("自訂範本 {n} 個", { n: s.templates.length }));
  const keys = Object.keys(s.keybindings).length;
  if (keys) out.push(t("自訂快速鍵 {n} 個", { n: keys }));
  if (s.assistantActions.length) out.push(t("自訂的助理動作 {n} 個", { n: s.assistantActions.length }));
  if (s.spellIgnore.length) out.push(t("個人字典裡的字 {n} 個", { n: s.spellIgnore.length }));
  if (s.termIgnore.length) out.push(t("不再提示的詞 {n} 個", { n: s.termIgnore.length }));
  if (s.adoDefaultProject !== DEFAULTS.adoDefaultProject || s.adoDefaultTeam !== DEFAULTS.adoDefaultTeam) out.push(t("Azure DevOps 的預設專案與團隊"));
  if (s.localModelUrl !== DEFAULTS.localModelUrl || s.localModelName !== DEFAULTS.localModelName) out.push(t("地端模型的位址與名稱"));
  return out;
}

/** 問要不要恢復預設值；回傳使用者是不是按了「恢復預設值」。 */
export async function confirmReset(s: Settings): Promise<boolean> {
  const losses = resetLosses(s);
  const keep = t("明暗、配色與版面配置不受影響。");
  const message = losses.length
    ? t("所有選項都會回到預設值，你自己加的這些也會清掉：{list}。", { list: losses.join(t("、")) }) + keep
    : t("所有選項都會回到預設值。") + keep;
  const pick = await choose(t("要把所有設定恢復成預設值嗎？"), message, [
    { id: "reset", label: t("恢復預設值"), danger: true },
    { id: "cancel", label: t("取消"), primary: true },
  ]);
  return pick === "reset";
}
