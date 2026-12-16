/**
 * 標題列右上角、側邊欄開關（◧ ◨）左邊的「助理」按鈕：開了 Claude API 助理或地端模型才出現；圖示是現在用的模型，點一下打開或收起助理。
 * 平板只用觸控時不必先開右側欄再切分頁；桌面版也不必記 Ctrl+Shift+L。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { assistantEnabled, assistantOpen, toggleAssistant } from "./assistant.ts";
import { currentProvider, localModelLabel, providerChanged, providerIcon, providerIconChanged } from "./assistant-provider.ts";
import { app } from "./context.ts";

export function initAssistantButton(): void {
  const actions = document.querySelector<HTMLElement>(".top-actions");
  const right = document.querySelector<HTMLElement>("[data-command='toggle-outline-right']");
  if (!actions || !right) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn icon-only top-assistant";
  button.id = "top-assistant";
  // 圖示與說明跟著現在用的模型：Claude 的標誌，或地端模型的圖示（見 assistant-provider.ts）。
  const look = () => {
    const provider = currentProvider();
    button.replaceChildren(provider ? providerIcon(provider) : icon("sparkles"));
    const label = t("助理（{name}）", { name: provider === "local" ? localModelLabel() : "Claude" });
    button.title = t("{label}（{keys}）", { label, keys: "Ctrl+Shift+L" });
    button.setAttribute("aria-label", label);
  };
  button.addEventListener("click", () => {
    toggleAssistant();
    sync();
  });
  // 排在最前面：右邊兩個是左、右側欄的開關（◧ ◨）。
  actions.prepend(button);
  const sync = () => {
    button.hidden = !assistantEnabled();
    button.setAttribute("aria-pressed", String(assistantOpen()));
  };
  // 右側欄開關、切換分頁（從指令面板、快捷鍵、右側欄的分頁）時跟著更新按下的樣子。
  const watch = new MutationObserver(sync);
  watch.observe(app.$("aside#outline-right"), { attributes: true, attributeFilter: ["hidden", "class"], subtree: true });
  app.settings.subscribe((_s, changed) => {
    if (providerIconChanged(changed)) look();
    if (providerChanged(changed)) sync();
  });
  look();
  sync();
}
