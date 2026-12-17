/**
 * 助理輸入框的「/」：在輸入框開頭打「/」，上方列出寫作動作（摘要、改寫、翻譯…），
 * 繼續打字可以篩選（中文名稱或英文代號都行，例如「/摘要」「/sum」），↑↓ 選、Enter 或 Tab 執行、Esc 關掉；
 * 滑鼠點一下也可以。執行時拿掉打的「/…」，和按動作列、「更多…」裡的動作一樣。
 * 清單和選單長得一樣（`.menu`），固定在輸入框上方、不超出視窗。
 */
import type { AssistantAction } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { filterSlash, slashQuery } from "../slash-complete.ts";
import { icon } from "../ui/icons.ts";
import { actionLabel, type ComposerParts } from "./assistant-composer.ts";

type SlashParts = Pick<ComposerParts, "actions" | "available" | "run" | "hasSelection">;

export function initSlash(input: HTMLTextAreaElement, box: HTMLElement, p: SlashParts): void {
  const list = document.createElement("div");
  list.id = "assistant-slash";
  list.className = "menu assistant-slash";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", t("助理的動作"));
  list.hidden = true;
  document.body.append(list);
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-autocomplete", "list");

  let shown: AssistantAction[] = [];
  let active = 0;

  const close = () => {
    if (list.hidden) return;
    list.hidden = true;
    shown = [];
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "false");
  };

  const highlight = (i: number) => {
    active = (i + shown.length) % shown.length;
    list.querySelectorAll<HTMLElement>("[role=option]").forEach((el, j) => {
      el.setAttribute("aria-selected", String(j === active));
      if (j === active) {
        input.setAttribute("aria-activedescendant", el.id);
        el.scrollIntoView({ block: "nearest" });
      }
    });
  };

  const choose = (a: AssistantAction) => {
    // 拿掉打的「/…」，游標後面的字留著。
    input.value = input.value.slice(input.selectionStart ?? input.value.length).trimStart();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    close();
    p.run(a);
  };

  // 放在輸入框正上方，和輸入框一樣寬；上面的空間不夠時變矮、可以捲動。
  const place = () => {
    const r = box.getBoundingClientRect();
    list.style.left = `${Math.max(8, r.left)}px`;
    list.style.width = `${Math.min(r.width, innerWidth - 16)}px`;
    list.style.bottom = `${innerHeight - r.top + 6}px`;
    list.style.maxHeight = `${Math.max(120, Math.min(360, r.top - 14))}px`;
  };

  const update = () => {
    const at = input.selectionStart ?? 0;
    const q = input.selectionStart === input.selectionEnd ? slashQuery(input.value.slice(0, at)) : null;
    if (q === null) return close();
    const { main, more } = p.actions();
    const all = [...main, ...more].filter((a) => p.available?.(a) ?? true);
    const items = filterSlash(
      all.map((a, i) => ({ id: String(i), title: actionLabel(a), keywords: a.group === "custom" ? "" : a.id })),
      q,
    ).map((it) => all[Number(it.id)]);
    if (!items.length) return close();
    const same = items.length === shown.length && items.every((a, i) => a === shown[i]);
    shown = items;
    if (!same) {
      const selected = p.hasSelection();
      list.replaceChildren(
        ...items.map((a, i) => {
          const b = document.createElement("button");
          b.type = "button";
          b.id = `assistant-slash-${i}`;
          b.tabIndex = -1;
          b.setAttribute("role", "option");
          // 要先選取文字、還沒選：字變淡（和「更多…」一樣），滑鼠移上去說明。
          if (a.needsSelection && !selected) {
            b.classList.add("menu-muted");
            b.title = t("先選取要「{name}」的文字", { name: a.label() });
          }
          const name = Object.assign(document.createElement("span"), { textContent: actionLabel(a) });
          b.append(icon(a.icon ?? "wand-sparkles"), name);
          // 英文代號也能篩選：寫在右邊。
          if (a.group !== "custom") b.append(Object.assign(document.createElement("small"), { textContent: `/${a.id}` }));
          // 按下去時焦點留在輸入框（不然輸入框失去焦點，清單就關掉了）。
          b.addEventListener("pointerdown", (e) => e.preventDefault());
          b.addEventListener("click", () => choose(a));
          b.addEventListener("pointermove", () => active !== i && highlight(i));
          return b;
        }),
      );
      active = 0;
    }
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    place();
    highlight(Math.min(active, items.length - 1));
  };

  input.addEventListener("input", update);
  input.addEventListener("click", update);
  input.addEventListener("blur", close);
  addEventListener("resize", () => !list.hidden && place());
  // 在送出（Enter）之前處理：清單打開時 Enter 是執行選到的動作。
  input.addEventListener(
    "keydown",
    (e) => {
      if (list.hidden || e.isComposing || e.keyCode === 229) return;
      const keys: Record<string, () => void> = {
        ArrowDown: () => highlight(active + 1),
        ArrowUp: () => highlight(active - 1),
        Enter: () => choose(shown[active]),
        Tab: () => choose(shown[active]),
        Escape: close,
      };
      const run = keys[e.key];
      if (!run || (e.key === "Enter" && e.shiftKey) || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      run();
    },
    true,
  );
}
