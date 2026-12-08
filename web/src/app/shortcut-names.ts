/**
 * 左側圖示列的捷徑（檔案、Wiki 頁面、工作項目）自己取名稱：只改捷徑上顯示的名稱與圖示上的字，檔案、頁面、標題本身不變。
 * - 捷徑的右鍵選單：「改名…」「恢復成檔名」（改過才有）、「管理左側捷徑…」。
 * - 看得到的入口：「☰」→「管理左側捷徑…」，指令面板「捷徑：改名…」（目前開著的那一個）。
 * - 改名的對話框：名稱、圖示上的字（先跟著名稱，自己改了就固定；清空時再跟著名稱）。名稱清空等於恢復。
 * - 管理左側捷徑：每一列直接改名、拖曳（或 Alt+↑↓）排序、移除；名稱留空就用原本的名稱。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { choose } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { announce } from "../ui/toast.ts";
import { type Shortcut, type ViewShortcut, LABEL_LIMIT, MARK_LIMIT, badgeText, cleanMark, labelMark, wideMark, isFileShortcut, isViewShortcut, isWorkItemShortcut, relabel, reorderShortcuts, sameShortcut } from "../wiki-shortcuts.ts";
import { placeBeside } from "../ui/beside.ts";
import { reportError } from "./git-actions.ts";
import { commands } from "./commands.ts";
import { autoMark, barShortcuts, originalName, paintBadge, removeBarShortcut, setBarShortcuts, shortcutName, shortcutShown } from "./work-items-panel.ts";

type BarItem = Exclude<Shortcut, ViewShortcut>;

/** 「恢復成檔名」：檔案是檔名，Wiki 頁面是頁面名稱，工作項目是標題。 */
function restoreLabel(item: BarItem): string {
  return isFileShortcut(item) ? t("恢復成檔名") : isWorkItemShortcut(item) ? t("恢復成標題") : t("恢復成頁面名稱");
}

/** 對話框與管理清單裡，名稱下面那一行：完整路徑、Wiki 與頁面、工作項目。 */
function whereOf(item: BarItem): string {
  if (isFileShortcut(item)) return item.file;
  if (isWorkItemShortcut(item)) return originalName(item);
  return [item.wikiName ? t("Wiki：{name}", { name: item.wikiName }) : t("Wiki"), item.path].join(" ");
}

/** 管理清單右邊的原本名稱（短的）：檔名、「Wiki：產品」、「Bug 7」。 */
function shortOrigin(item: BarItem): string {
  if (isFileShortcut(item)) return originalName(item);
  if (isWorkItemShortcut(item)) return `${item.kind} ${item.workItem}`;
  return item.wikiName ? t("Wiki：{name}", { name: item.wikiName }) : t("Wiki");
}

/** 換掉清單裡的這一個（找不到就不動）。 */
function replace(item: BarItem, next: BarItem): void {
  setBarShortcuts(barShortcuts.map((s) => (sameShortcut(s, item) ? next : s)));
}

/** 清單裡目前的這一個（對話框開著時可能被別的地方改了）。 */
const current = (item: BarItem): BarItem | undefined => barShortcuts.find((s): s is BarItem => !isViewShortcut(s) && sameShortcut(s, item));

export function restoreShortcutName(item: BarItem): void {
  const now = current(item);
  if (!now?.label) return;
  replace(now, relabel(now, ""));
  announce(t("已恢復成「{name}」", { name: originalName(now) }));
}

/** 圖示列上這個捷徑的按鈕（看得到的才算）。 */
function buttonOf(item: BarItem): HTMLElement | null {
  const index = barShortcuts.findIndex((s) => sameShortcut(s, item));
  const b = index < 0 ? null : document.querySelector<HTMLElement>(`.activity-wiki .activity-wiki-page[data-index="${index}"]`);
  return b && b.getClientRects().length > 0 ? b : null;
}

/**
 * 改名：在捷徑旁邊彈出小卡片（箭頭指著捷徑，看得出在改哪一個）：名稱、圖示上的字（旁邊是圖示的樣子）、完整路徑；
 * 左下「恢復成檔名」（改過才有）。Enter 存，Esc 或點卡片外面取消。圖示列上看不到這個捷徑時放在畫面中間。
 */
export function renameShortcut(item: BarItem): Promise<void> {
  const dialog = document.createElement("dialog");
  dialog.className = "choice shortcut-rename";
  dialog.setAttribute("aria-labelledby", "shortcut-rename-title");
  const h = document.createElement("h2");
  h.id = "shortcut-rename-title";
  h.textContent = t("捷徑的名稱");
  const p = document.createElement("p");
  p.textContent = isFileShortcut(item)
    ? t("只改捷徑上顯示的名稱，檔案本身不會改名。")
    : isWorkItemShortcut(item)
      ? t("只改捷徑上顯示的名稱，工作項目的標題不會改。")
      : t("只改捷徑上顯示的名稱，Wiki 頁面本身不會改名。");
  const form = document.createElement("form");
  form.method = "dialog";

  const name = document.createElement("input");
  name.type = "text";
  name.className = "choice-input";
  name.id = "shortcut-rename-name";
  name.maxLength = LABEL_LIMIT;
  name.value = item.label ?? "";
  name.placeholder = originalName(item);
  const mark = document.createElement("input");
  mark.type = "text";
  mark.className = "choice-input shortcut-rename-mark";
  mark.id = "shortcut-rename-mark";
  mark.maxLength = MARK_LIMIT * 2;
  mark.value = item.mark ?? "";
  const sample = document.createElement("span");
  sample.className = "wiki-badge shortcut-rename-sample";
  sample.setAttribute("aria-hidden", "true");
  const hint = document.createElement("span");
  hint.className = "shortcut-rename-hint";
  hint.textContent = t("跟著名稱，也可以自己改（最多 {n} 個字）", { n: MARK_LIMIT });
  mark.title = hint.textContent;
  const row = (label: string, input: HTMLInputElement, ...more: HTMLElement[]) => {
    const r = document.createElement("div");
    r.className = "shortcut-rename-row";
    const l = document.createElement("label");
    l.htmlFor = input.id;
    l.textContent = label;
    r.append(l, input, ...more);
    return r;
  };
  const where = document.createElement("div");
  where.className = "shortcut-rename-where";
  where.textContent = whereOf(item);

  // 圖示上的字：沒自己改時，欄位是空的，灰字與圖示跟著名稱。
  const preview = () => {
    const label = name.value.trim();
    const auto = label ? labelMark(label) : autoMark(item);
    mark.placeholder = auto;
    paintBadge(sample, item);
    sample.textContent = badgeText({ label, mark: cleanMark(mark.value) }, auto);
    sample.classList.toggle("mark-wide", wideMark(sample.textContent));
  };
  name.addEventListener("input", preview);
  mark.addEventListener("input", preview);
  preview();

  const actions = document.createElement("div");
  actions.className = "choice-actions shortcut-rename-actions";
  const restore = document.createElement("button");
  restore.type = "button";
  restore.className = "btn shortcut-rename-restore";
  restore.textContent = restoreLabel(item);
  restore.hidden = !item.label;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn";
  cancel.textContent = t("取消");
  const ok = document.createElement("button");
  ok.className = "btn btn-primary";
  ok.value = "ok";
  ok.textContent = t("改名");
  actions.append(restore, cancel, ok);
  form.append(row(t("名稱"), name), row(t("圖示上的字"), mark, sample, hint), where, actions);
  dialog.append(h, p, form);

  return new Promise((resolve) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const now = current(item);
      if (now) {
        const next = relabel(now, name.value, mark.value);
        if (next.label !== now.label || next.mark !== now.mark) {
          replace(now, next);
          announce(next.label ? t("已把捷徑改名為「{name}」", { name: next.label }) : t("已恢復成「{name}」", { name: originalName(now) }));
        }
      }
      dialog.close();
    });
    restore.addEventListener("click", () => {
      restoreShortcutName(item);
      dialog.close();
    });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve();
    });
    // 點卡片外面（背景）：取消。
    dialog.addEventListener("pointerdown", (e) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
    const anchor = buttonOf(item);
    dialog.classList.toggle("shortcut-rename-near", !!anchor);
    document.body.append(dialog);
    dialog.showModal();
    if (anchor) {
      const at = placeBeside(anchor.getBoundingClientRect(), dialog.getBoundingClientRect(), { width: innerWidth, height: innerHeight });
      dialog.style.left = `${at.left}px`;
      dialog.style.top = `${at.top}px`;
      dialog.style.setProperty("--arrow", `${at.arrow}px`);
    }
    name.focus();
    name.select();
  });
}

/** 捷徑右鍵選單裡的「改名…」「恢復成檔名」「管理左側捷徑…」。 */
export function nameMenuEntries(item: BarItem): MenuEntry[] {
  return [
    { label: t("改名…"), icon: "pencil", run: () => void renameShortcut(item).catch(reportError) },
    ...(item.label ? [{ label: restoreLabel(item), icon: "rotate-ccw", run: () => restoreShortcutName(item) }] : []),
    "-",
    "shortcuts-manage",
  ];
}

/** 管理左側捷徑：每一列是圖示、名稱（直接改）、原本的名稱、移除；拖曳或 Alt+↑↓ 排序。 */
export function openShortcutManager(): void {
  const dialog = document.createElement("dialog");
  dialog.className = "choice shortcut-manager";
  dialog.setAttribute("aria-labelledby", "shortcut-manager-title");
  const h = document.createElement("h2");
  h.id = "shortcut-manager-title";
  h.textContent = t("管理左側捷徑");
  const hint = document.createElement("p");
  hint.className = "pin-manager-hint";
  hint.textContent = t("直接改名稱，留空就用原本的名稱；拖曳左邊的把手（或按 Alt+↑↓）調整順序，按 × 從圖示列移除。檔案、頁面本身不會改名。");
  const list = document.createElement("ol");
  list.className = "shortcut-manager-list";
  const close = document.createElement("button");
  close.type = "button";
  // 改了就套用：按鈕只是關閉（和「釘選常用指令」一樣）。
  close.className = "btn";
  close.textContent = t("關閉");
  const actions = document.createElement("div");
  actions.className = "choice-actions";
  actions.append(close);
  dialog.append(h, hint, list, actions);

  const items = () => barShortcuts.filter((s): s is BarItem => !isViewShortcut(s));
  /** 照新的順序存（只排左側圖示列的；標題列的篩選捷徑留在原位）。 */
  const reorder = (ordered: BarItem[]) => setBarShortcuts(reorderShortcuts(barShortcuts, (s) => !isViewShortcut(s), ordered));
  let dragging: number | null = null;

  const render = (focus?: { index: number; part: "input" | "remove" }) => {
    const all = items();
    if (!all.length) {
      const empty = document.createElement("p");
      empty.className = "shortcuts-empty";
      empty.textContent = t("左側圖示列還沒有捷徑。把檔案、分頁、Wiki 頁面或工作項目拖到圖示列，或在它們的右鍵選單選「放到左側圖示列」。");
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(
      ...all.map((item, i) => {
        const li = document.createElement("li");
        li.className = "shortcut-manager-row";
        li.dataset.index = String(i);
        const grip = document.createElement("span");
        grip.className = "shortcut-manager-grip";
        grip.title = t("拖曳調整順序");
        grip.append(icon("grip-vertical"));
        li.draggable = true;
        const badge = document.createElement("span");
        badge.className = "wiki-badge";
        badge.setAttribute("aria-hidden", "true");
        paintBadge(badge, item);
        const input = document.createElement("input");
        input.type = "text";
        input.className = "choice-input";
        input.maxLength = LABEL_LIMIT;
        input.value = item.label ?? "";
        input.placeholder = originalName(item);
        input.setAttribute("aria-label", t("「{name}」的名稱", { name: originalName(item) }));
        const origin = document.createElement("span");
        origin.className = "shortcut-manager-origin";
        origin.textContent = shortOrigin(item);
        origin.title = whereOf(item);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn icon-only shortcut-manager-remove";
        remove.title = t("從左側圖示列移除");
        remove.setAttribute("aria-label", t("把「{name}」從左側圖示列移除", { name: shortcutName(item) }));
        remove.append(icon("x"));

        // 改名：打字時圖示跟著，離開欄位或按 Enter 才存（存了會重畫圖示列）。
        input.addEventListener("input", () => {
          badge.textContent = badgeText({ label: input.value.trim(), mark: item.mark }, input.value.trim() ? labelMark(input.value.trim()) : autoMark(item));
          badge.classList.toggle("mark-wide", wideMark(badge.textContent));
        });
        const save = () => {
          const now = current(item);
          if (!now) return;
          // 名稱改了，自己改過的圖示上的字留著（和名稱自動帶出來的一樣就不存）。
          const next = relabel(now, input.value, now.mark ?? "");
          if (next.label !== now.label || next.mark !== now.mark) replace(now, next);
          item = next;
        };
        input.addEventListener("change", save);
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            save();
            const to = i + (e.key === "ArrowUp" ? -1 : 1);
            const now = items();
            if (to < 0 || to >= now.length) return;
            const ordered = [...now];
            ordered.splice(to, 0, ...ordered.splice(i, 1));
            reorder(ordered);
            render({ index: to, part: "input" });
          }
        });
        remove.addEventListener("click", () => {
          const now = current(item);
          if (now) removeBarShortcut(now);
          announce(t("已從左側圖示列移除「{name}」", { name: shortcutName(item) }));
          render({ index: Math.min(i, items().length - 1), part: "remove" });
        });
        li.addEventListener("dragstart", (e) => {
          // 在名稱欄位裡拖曳是選字，不是排序。
          if (e.target instanceof HTMLInputElement) return e.preventDefault();
          dragging = i;
          e.dataTransfer?.setData("text/plain", "");
          li.classList.add("dragging");
        });
        li.addEventListener("dragend", () => {
          dragging = null;
          li.classList.remove("dragging");
        });
        li.addEventListener("dragover", (e) => {
          if (dragging === null) return;
          e.preventDefault();
          const after = e.clientY > li.getBoundingClientRect().top + li.offsetHeight / 2;
          for (const r of list.querySelectorAll(".drop-before, .drop-after")) r.classList.remove("drop-before", "drop-after");
          li.classList.add(after ? "drop-after" : "drop-before");
        });
        li.addEventListener("drop", (e) => {
          if (dragging === null) return;
          e.preventDefault();
          const after = li.classList.contains("drop-after");
          const from = dragging;
          dragging = null;
          const ordered = [...items()];
          const [moved] = ordered.splice(from, 1);
          const at = i + (after ? 1 : 0) - (from < i + (after ? 1 : 0) ? 1 : 0);
          ordered.splice(at, 0, moved);
          reorder(ordered);
          render();
        });
        li.append(grip, badge, input, origin, remove);
        return li;
      }),
    );
    if (focus) {
      const row = list.querySelectorAll<HTMLElement>(".shortcut-manager-row")[focus.index];
      (row?.querySelector<HTMLElement>(focus.part === "input" ? "input" : ".shortcut-manager-remove") ?? close).focus();
    }
  };

  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    // 正在改的那一欄還沒按 Enter 就關掉：照樣存。
    (document.activeElement as HTMLElement | null)?.blur();
    dialog.remove();
  });
  render();
  document.body.append(dialog);
  dialog.showModal();
  list.querySelector<HTMLInputElement>("input")?.focus();
}

/** 指令面板「捷徑：改名…」：目前開著的那一個（開著兩個時先問是哪一個）。 */
async function renameCurrent(): Promise<void> {
  const open = barShortcuts.filter((s): s is BarItem => !isViewShortcut(s) && shortcutShown(s));
  if (open.length <= 1) return open[0] ? renameShortcut(open[0]) : undefined;
  const picked = await choose(
    t("要改哪一個捷徑的名稱？"),
    "",
    open.map((s, i) => ({ id: String(i), label: shortcutName(s) })),
  );
  if (picked !== null) await renameShortcut(open[Number(picked)]);
}

export function initShortcutNames(): void {
  if (!desktop) return;
  commands.register({
    id: "shortcuts-manage",
    title: t("管理左側捷徑…"),
    group: t("檢視"),
    icon: "list-ordered",
    run: () => openShortcutManager(),
  });
  commands.register({
    id: "shortcut-rename",
    title: t("捷徑：改名…"),
    group: t("檢視"),
    icon: "pencil",
    when: () => barShortcuts.some((s) => !isViewShortcut(s) && shortcutShown(s)),
    run: () => renameCurrent(),
  });
}
