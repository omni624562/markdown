/**
 * 助理輸入框的「＋」與還沒開始對話時的常用動作。
 *
 * 輸入框只留打開的選項（輸入框上方的標籤）、輸入的地方、「＋」與送出：
 * - 摘要、改寫、翻譯、審稿：對話區還是空的時候，排在輸入框上方（`.assistant-suggest`，見 styles.css），其他的在「更多…」。
 * - 「＋」選單分兩區：「附加」（圖片或 PDF、比較兩份文件）與「這一題要送」（目前的文件／整個專案／上網查／深入思考的切換鈕），
 *   下面是全部的寫作動作與估算費用。
 * - 寫作動作的選單分成改文字、整理、產出三區（每項有圖示），自訂動作另成一區。
 * - 同一個功能只放一個地方：比較兩份文件（app/assistant-compare.ts）只在「＋」選單（和指令面板、分頁的選單）。
 */
import type { ActionSection, AssistantAction } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";

/** 「＋」選單裡的開關（和輸入框上方的標籤是同一組狀態）。 */
export interface ComposerToggle {
  label: string;
  /** 一行說明（手機的「＋」選單顯示在名稱下面）。 */
  hint?: string;
  icon: string;
  on: boolean;
  set(on: boolean): void;
  /** 現在不能打開（例如設定沒開）：按了執行這個（說明要去哪裡開）。 */
  blocked?: () => void;
}

export interface ComposerParts {
  log: HTMLElement;
  bar: HTMLElement;
  /** 主要動作（摘要、改寫…）與其他動作（寫作、自訂）。 */
  actions(): { main: AssistantAction[]; more: AssistantAction[] };
  run(action: AssistantAction): void;
  /** 這個動作現在能不能用（例如正在看工作項目時，「建議連結和標籤」用不到）；不能用的不列出來。 */
  available?(action: AssistantAction): boolean;
  /** 有沒有選取文字（編輯區，或正在看的工作項目等檢視分頁裡）。 */
  hasSelection(): boolean;
  toggles(): ComposerToggle[];
  attach(): void;
  count(): void;
  /** 估算費用只有 Claude 有（地端模型不計費）。 */
  canCount(): boolean;
  /** 比較兩份文件（開對話框選）；沒有專案資料夾的平台（Android 版）沒有。 */
  compare?(): void;
  manageActions(): void;
}

export const actionLabel = (a: AssistantAction): string => a.label();

const SECTIONS: { id: ActionSection; label: () => string }[] = [
  { id: "edit", label: () => t("改文字") },
  { id: "organize", label: () => t("整理") },
  { id: "produce", label: () => t("產出") },
];

/** 寫作動作的選單項目（`withMain`：連摘要、改寫等主要動作一起列）：分區加小標題，最後是自訂動作與管理自訂動作。 */
function writeEntries(p: ComposerParts, withMain: boolean): MenuEntry[] {
  const { main, more } = p.actions();
  // 要先選取文字的動作：名稱不加說明，還沒選取時字變淡（滑鼠移上去說明），選了就正常顯示。
  const item = (a: AssistantAction): MenuEntry => ({
    label: actionLabel(a),
    icon: a.icon ?? "wand-sparkles",
    when: () => p.available?.(a) ?? true,
    muted: () => a.needsSelection && !p.hasSelection(),
    hint: a.needsSelection ? t("先選取要「{name}」的文字", { name: a.label() }) : undefined,
    run: () => p.run(a),
  });
  const builtIn = [...(withMain ? main : []), ...more].filter((a) => a.group !== "custom");
  const custom = more.filter((a) => a.group === "custom");
  const out: MenuEntry[] = [];
  for (const section of SECTIONS) {
    const list = builtIn.filter((a) => a.section === section.id);
    if (!list.length) continue;
    if (out.length) out.push("-");
    out.push({ heading: section.label() }, ...list.map(item));
  }
  if (custom.length) out.push("-", { heading: t("自訂動作") }, ...custom.map(item));
  out.push("-", { label: custom.length ? t("管理自訂動作…") : t("新增自訂動作…"), icon: "settings", run: p.manageActions });
  return out;
}

export function initComposer(p: ComposerParts): { plus: HTMLButtonElement; more: HTMLButtonElement } {
  const plus = document.createElement("button");
  plus.type = "button";
  plus.id = "assistant-plus";
  plus.className = "assistant-plus";
  plus.title = t("附加檔案、上網查、深入思考、寫作動作…");
  plus.setAttribute("aria-label", plus.title);
  plus.append(icon("plus"));
  setupMenu(plus, null, () => [
    { heading: t("附加") },
    { label: t("圖片或 PDF…"), icon: "paperclip", run: p.attach },
    ...(p.compare ? [{ label: t("比較兩份文件…"), icon: "git-compare", run: p.compare }] : []),
    "-",
    { heading: t("這一題要送") },
    ...p.toggles().map((tg): MenuEntry => {
      if (tg.blocked) return { label: t("{name}（要先在設定開啟）", { name: tg.label }), icon: tg.icon, run: tg.blocked };
      // 切換鈕：按了不關掉選單，可以連續切換好幾個。
      let on = tg.on;
      return { label: tg.label, icon: tg.icon, checked: () => on, switch: true, keepOpen: true, run: () => tg.set((on = !on)) };
    }),
    "-",
    { label: t("寫作動作"), icon: "pen-line", items: writeEntries(p, true) },
    { label: t("估算這一題的費用"), icon: "calculator", run: p.count, when: p.canCount },
  ]);
  p.bar.prepend(plus);

  // 還沒開始對話：常用動作排在輸入框上方（對話區是空的才顯示，見 styles.css）。
  const suggest = document.createElement("div");
  suggest.className = "assistant-suggest";
  const hint = Object.assign(document.createElement("p"), { textContent: t("問這份文件，或選一個：") });
  const list = document.createElement("div");
  for (const a of p.actions().main) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = a.label();
    b.title = a.needsSelection ? t("先選取文字") : a.prompt();
    b.addEventListener("click", () => p.run(a));
    list.append(b);
  }
  const more = document.createElement("button");
  more.type = "button";
  more.id = "assistant-write";
  more.textContent = t("更多…");
  more.title = t("更多寫作動作");
  setupMenu(more, null, () => writeEntries(p, false));
  list.append(more);
  suggest.append(hint, list);
  p.log.after(suggest);
  return { plus, more };
}
