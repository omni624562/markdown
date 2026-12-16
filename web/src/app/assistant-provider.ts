/**
 * 助理用哪一個 AI：Claude API（桌面版與 Android 版）或地端模型（公司內部的模型伺服器，只有桌面版）。
 * 兩個分開設定、分開開關；都開著時照助理的模型選單選的（`assistantProvider`），只開一個時就用那一個。
 */
import { desktop, native } from "../desktop.ts";
import { t } from "../i18n.ts";
import { localIcon, modelIcon } from "../model-icons.ts";
import type { AssistantProvider } from "../settings.ts";
import { app } from "./context.ts";

/** 會改變「助理能不能用、用哪一個」的設定（訂閱設定變動時比對）。 */
export const PROVIDER_SETTINGS = ["claudeApiEnabled", "localModelEnabled", "assistantProvider"] as const;

export const claudeOn = (): boolean => !!native && app.settings.value.claudeApiEnabled;
export const localOn = (): boolean => !!desktop && app.settings.value.localModelEnabled;

/** 現在助理用哪一個；兩個都沒開時是 null。 */
export function currentProvider(): AssistantProvider | null {
  const claude = claudeOn();
  const local = localOn();
  if (claude && local) return app.settings.value.assistantProvider;
  return claude ? "claude" : local ? "local" : null;
}

/** 設定變動裡有沒有會改變助理的項目。 */
export function providerChanged(changed: readonly string[]): boolean {
  return changed.some((k) => (PROVIDER_SETTINGS as readonly string[]).includes(k));
}

/** 地端模型在選單、標題列上的名稱：「地端 gemma」這樣（還沒填名稱時是「地端模型」）。 */
export function localModelLabel(): string {
  const name = app.settings.value.localModelName.trim();
  return name ? t("地端 {name}", { name }) : t("地端模型");
}

/** 會改變助理圖示的設定。 */
const ICON_SETTINGS = ["localModelIcon", "localModelIconImage", "localModelName"];

/** 設定變動裡有沒有會改變助理圖示（或用哪一個）的項目。 */
export function providerIconChanged(changed: readonly string[]): boolean {
  return providerChanged(changed) || changed.some((k) => ICON_SETTINGS.includes(k));
}

/** 地端模型的圖示（設定的「圖示」：自動依模型名稱、某一家的標誌、伺服器或自己選的圖片）。 */
export function localModelIcon(size = 18): Element {
  const s = app.settings.value;
  return modelIcon(localIcon(s.localModelIcon, s.localModelName, s.localModelIconImage), s.localModelIconImage, size);
}

/** 這個提供者的圖示：Claude 用 Claude 的標誌。 */
export function providerIcon(provider: AssistantProvider, size = 18): Element {
  return provider === "local" ? localModelIcon(size) : modelIcon("claude", "", size);
}
