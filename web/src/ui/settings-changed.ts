/**
 * 設定裡改過的選項：控制項左邊有「恢復預設」，按一下就把這一項恢復成預設值（通知上可以復原）。
 * 幫同事看設定、想知道自己動過什麼時，不用一項一項對；在搜尋打「已修改」會列出所有改過的選項。
 */
import { DEFAULTS, type Settings, type SettingsStore } from "../settings.ts";
import { t } from "../i18n.ts";
import { icon } from "./icons.ts";
import { toast } from "./toast.ts";

/** 不標示的開關：整個功能的開關（切換會重新載入介面，或開啟時要再確認一次），不適合按一下就改回去。 */
const SKIP = new Set<keyof Settings>(["githubEnabled", "adoEnabled", "remoteEnabled", "aiEnabled", "claudeApiEnabled", "localModelEnabled"]);

/** 這一列對應的設定（只有一個控制項、預設值是文字、數字或開關的才算）。 */
function keyOf(row: HTMLElement): keyof Settings | null {
  const controls = row.querySelectorAll<HTMLElement>("[data-key]");
  if (controls.length !== 1) return null;
  const key = controls[0].dataset.key as keyof Settings;
  if (SKIP.has(key) || !(key in DEFAULTS)) return null;
  return ["string", "number", "boolean"].includes(typeof DEFAULTS[key]) ? key : null;
}

/** 依目前的設定值，替改過的列加上（或拿掉）「恢復預設」。 */
export function markChanged(root: HTMLElement, store: SettingsStore): void {
  for (const row of root.querySelectorAll<HTMLElement>(".settings-row")) {
    const key = keyOf(row);
    let mark = row.querySelector<HTMLButtonElement>(":scope > .settings-changed");
    if (!key || store.value[key] === DEFAULTS[key]) {
      mark?.remove();
      continue;
    }
    if (mark) continue;
    const name = row.querySelector("label")?.textContent ?? "";
    mark = document.createElement("button");
    mark.type = "button";
    mark.className = "settings-changed";
    // 按鈕寫它會做什麼（「恢復預設」）：只有改過的選項才有，所以看到它就知道這一項改過。
    // 「已修改」留給搜尋與螢幕閱讀器（看不到）。
    const state = document.createElement("span");
    state.className = "sr-only";
    state.textContent = t("已修改");
    mark.append(icon("rotate-ccw"), t("恢復預設"), state);
    // 名稱不寫進按鈕自己的標籤（不然用名稱找選項會找到兩個）：用「說明」指到這一列的名稱。
    mark.setAttribute("aria-label", t("已修改，恢復成預設值"));
    const label = row.querySelector("label");
    if (label) {
      label.id ||= `${label.htmlFor || "setting"}-label`;
      mark.setAttribute("aria-describedby", label.id);
    }
    mark.addEventListener("click", () => {
      const before = store.value[key];
      // 按鈕接著會被拿掉：焦點先移到這一項的控制項，不要掉到視窗外。
      row.querySelector<HTMLElement>("[data-key]")?.focus();
      store.update({ [key]: DEFAULTS[key] });
      toast(t("「{name}」已恢復成預設值", { name }), { tone: "success", action: { label: t("復原"), run: () => store.update({ [key]: before }) } });
    });
    row.insertBefore(mark, row.lastElementChild);
  }
}
