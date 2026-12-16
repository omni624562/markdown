/**
 * 助理「翻譯」的語言：選一次之後記住（設定的 `assistantTranslateTo`），按鈕直接翻成上次選的語言。
 *
 * - 選單裡的「翻譯」是子選單：英文、繁體中文、日文、韓文、自動，和「其他語言…」（自己輸入語言名稱）。
 *   選了就記住並馬上翻；目前的語言打勾。
 * - 動作列的「翻譯」按鈕寫目前的語言（「翻成英文」），右邊的「▾」換語言。
 * 寫作動作選單（app/assistant-composer.ts）、編輯區與檢視分頁的「助理」選單（app/assistant-selection.ts）都用這裡的子選單。
 */
import { TRANSLATE_LANGS, translateLangLabel, translateTo } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { askText } from "../ui/choice.ts";
import type { MenuEntry, MenuItemAction } from "../ui/menu.ts";
import { app } from "./context.ts";

/** 記住要翻成的語言（馬上生效，不等設定存好）。 */
export function setTranslateTo(lang: string): void {
  translateTo.lang = lang;
  if (app.settings.value.assistantTranslateTo !== lang) app.settings.update({ assistantTranslateTo: lang });
}

/** 語言的選項（選了就記住，再執行 `run`）。 */
export function translateLangEntries(run: () => void): MenuEntry[] {
  const now = translateTo.lang;
  const choose = (lang: string) => () => {
    setTranslateTo(lang);
    run();
  };
  const known = TRANSLATE_LANGS.some((l) => l.id === now);
  return [
    ...TRANSLATE_LANGS.map((l): MenuEntry => ({ label: l.label(), checked: () => translateTo.lang === l.id, run: choose(l.id) })),
    "-",
    // 自己輸入過的語言：列出來（打勾），下次不用再打。
    ...(known ? [] : [{ label: now, checked: () => translateTo.lang === now, run: choose(now) } satisfies MenuEntry]),
    {
      label: t("其他語言…"),
      run: () =>
        void askText(t("翻成其他語言"), t("要翻成哪一種語言？例如：德文、越南文、泰文。"), known ? "" : now, t("翻譯")).then((lang) => {
          const v = lang?.trim().slice(0, 40);
          if (v) choose(v)();
        }),
    },
  ];
}

/** 選單裡的「翻譯」子選單（`extra`：右邊的 📌、還沒選取時變淡）。 */
export function translateSubmenu(
  run: () => void,
  extra: { icon?: string; actions?: MenuItemAction[]; muted?: () => boolean; hint?: string } = {},
): MenuEntry {
  return { label: t("翻譯"), icon: extra.icon ?? "languages", items: translateLangEntries(run), ...extra };
}

/** 目前的語言（說明文字用）。 */
export function translateTarget(): string {
  return translateTo.lang ? translateLangLabel(translateTo.lang) : t("自動（中文翻英文，其他翻中文）");
}
