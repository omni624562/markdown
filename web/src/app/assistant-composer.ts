/**
 * 助理輸入框的「＋」與輸入框上方的動作列。
 *
 * 輸入框只留打開的選項（輸入框上方的標籤）、輸入的地方、「＋」與送出：
 * - 動作列（`.assistant-row`）：一直在輸入框上方（對話中也在），一行排釘選的動作，最後是「更多…」。
 *   預設釘摘要、改寫、翻譯、審稿；選單裡每個動作右邊的 📌 決定要不要排在這一列（設定的 `assistantPinned`）。
 * - 「＋」選單分兩區：「附加」（圖片或 PDF、比較兩份文件）與「這一題要送」（目前的文件／整個專案／上網查／深入思考的切換鈕），
 *   下面是全部的寫作動作與估算費用。
 * - 寫作動作的選單分成改文字、整理、產出三區（每項有圖示），自訂動作另成一區。
 * - 同一個功能只放一個地方：比較兩份文件（app/assistant-compare.ts）只在「＋」選單（和指令面板、分頁的選單）。
 */
import type { ActionSection, AssistantAction } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, type MenuItemAction, setupMenu } from "../ui/menu.ts";
import { translateLangEntries, translateSubmenu } from "./assistant-translate.ts";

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
  /** 「附加」的項目名稱（地端模型只能附圖片；不能附時是 null，不列出）。 */
  attachLabel(): string | null;
  /** 釘在動作列的動作（`pinKey`）。 */
  pinned(): string[];
  setPinned(keys: string[]): void;
}

/** 釘選用的代號：自訂動作用名稱（順序會變），內建動作用代號。 */
export const pinKey = (a: AssistantAction): string => (a.group === "custom" ? `custom:${a.label()}` : a.id);

export const actionLabel = (a: AssistantAction): string => a.label();

const SECTIONS: { id: ActionSection; label: () => string }[] = [
  { id: "edit", label: () => t("改文字") },
  { id: "organize", label: () => t("整理") },
  { id: "produce", label: () => t("產出") },
];

/** 寫作動作的選單項目（「＋」的寫作動作與「更多…」一樣）：分區加小標題，最後是自訂動作與管理自訂動作。 */
function writeEntries(p: ComposerParts): MenuEntry[] {
  const { main, more } = p.actions();
  // 要先選取文字的動作：名稱不加說明，還沒選取時字變淡（滑鼠移上去說明），選了就正常顯示。
  const item = (a: AssistantAction): MenuEntry => {
    const muted = () => a.needsSelection && !p.hasSelection();
    const hint = a.needsSelection ? t("先選取要「{name}」的文字", { name: a.label() }) : undefined;
    // 翻譯：子選單選語言（選了就記住並翻，app/assistant-translate.ts）。
    if (a.id === "translate") return translateSubmenu(() => p.run(a), { icon: a.icon, actions: [pinAction(p, a)], muted, hint });
    return {
      label: actionLabel(a),
      icon: a.icon ?? "wand-sparkles",
      when: () => p.available?.(a) ?? true,
      muted,
      hint,
      run: () => p.run(a),
      actions: [pinAction(p, a)],
    };
  };
  const builtIn = [...main, ...more].filter((a) => a.group !== "custom");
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

/** 選單項目右邊的 📌：釘了就排在輸入框上方的動作列（沒釘的滑鼠移上去才出現）。 */
function pinAction(p: ComposerParts, a: AssistantAction): MenuItemAction {
  const key = pinKey(a);
  return {
    icon: "pin",
    label: t("釘在輸入框上方"),
    on: p.pinned().includes(key),
    hoverOnly: true,
    toggle: true,
    run: () => {
      const now = p.pinned();
      p.setPinned(now.includes(key) ? now.filter((k) => k !== key) : [...now, key]);
    },
  };
}

/** 釘選的動作（照釘的順序；設定裡有、但已經刪掉的自訂動作略過）。 */
export function pinnedActions(p: ComposerParts): AssistantAction[] {
  const { main, more } = p.actions();
  const all = [...main, ...more];
  return p.pinned().flatMap((k) => all.filter((a) => pinKey(a) === k).slice(0, 1));
}

export function initComposer(p: ComposerParts): { plus: HTMLButtonElement; more: HTMLButtonElement; renderRow: () => void } {
  const plus = document.createElement("button");
  plus.type = "button";
  plus.id = "assistant-plus";
  plus.className = "assistant-plus";
  plus.title = t("附加檔案、上網查、深入思考、寫作動作…");
  plus.setAttribute("aria-label", plus.title);
  plus.append(icon("plus"));
  setupMenu(plus, null, () => [
    { heading: t("附加") },
    { label: p.attachLabel() ?? "", icon: "paperclip", run: p.attach, when: () => p.attachLabel() !== null },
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
    { label: t("寫作動作"), icon: "pen-line", items: writeEntries(p) },
    { label: t("估算這一題的費用"), icon: "calculator", run: p.count, when: p.canCount },
  ]);
  p.bar.prepend(plus);

  // 對話區還是空的時候的提示（見 styles.css）。
  const hint = Object.assign(document.createElement("p"), { className: "assistant-suggest", textContent: t("問這份文件，或選一個：") });

  // 動作列：釘選的動作一行排開（太多時左右捲動），「更多…」固定在右邊。
  const row = document.createElement("div");
  row.className = "assistant-row";
  const list = document.createElement("div");
  list.className = "assistant-row-list";
  const more = document.createElement("button");
  more.type = "button";
  more.id = "assistant-write";
  more.className = "assistant-row-more";
  more.title = t("全部的寫作動作（按 📌 排到這一列）");
  more.textContent = t("更多…");
  setupMenu(more, null, () => writeEntries(p));
  // 內容沒變不重畫（切換分頁時常常呼叫；重畫會讓剛好按下去的按鈕失效）。
  let shown: string | null = null;
  const renderRow = () => {
    const actions = pinnedActions(p).filter((a) => p.available?.(a) ?? true);
    const key = actions.map((a) => `${pinKey(a)}\n${actionLabel(a)}`).join("\n");
    if (key === shown) return;
    shown = key;
    list.replaceChildren(
      ...actions.map((a) => {
        const b = document.createElement("button");
        b.type = "button";
        b.append(icon(a.icon ?? "wand-sparkles"), Object.assign(document.createElement("span"), { textContent: actionLabel(a) }));
        b.title = a.needsSelection ? t("先選取要「{name}」的文字", { name: a.label() }) : a.prompt();
        b.addEventListener("click", () => p.run(a));
        if (a.id !== "translate") return b;
        // 翻譯：按名稱直接翻成上次選的語言，右邊的「▾」換語言。
        const lang = document.createElement("button");
        lang.type = "button";
        lang.id = "assistant-translate-lang";
        lang.className = "assistant-row-caret";
        lang.title = t("換翻譯的語言");
        lang.setAttribute("aria-label", lang.title);
        lang.append(icon("chevron-down"));
        setupMenu(lang, null, () => translateLangEntries(() => p.run(a)));
        const pair = document.createElement("span");
        pair.className = "assistant-row-split";
        pair.append(b, lang);
        return pair;
      }),
    );
    fade();
  };
  // 放不下時右邊漸漸淡掉，看得出還能往右捲。
  const fade = () => list.classList.toggle("more-right", list.scrollLeft + list.clientWidth < list.scrollWidth - 1);
  list.addEventListener("scroll", fade, { passive: true });
  // 滑鼠滾輪（只有上下）也能左右捲。
  list.addEventListener("wheel", (e) => {
    if (list.scrollWidth <= list.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    list.scrollLeft += e.deltaY;
  });
  new ResizeObserver(fade).observe(list);
  renderRow();
  row.append(list, more);
  p.log.after(hint, row);
  return { plus, more, renderRow };
}
