/**
 * 編輯框裡打 # 跳出工作項目清單（和網頁版一樣）：沒打字時列出指派給我的，打了標題的一部分或編號就到伺服器找
 * （同一個專案）。選了之後插入「#編號」，存回去時換成工作項目連結（見 md-edit.ts 的 applyWorkItemLinks）。
 */
import { type AdoWorkItem, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { type WorkItemLink, hashQuery, insertHash } from "../md-edit.ts";
import { DEFAULT_WORK_ITEM_FILTER } from "../work-item-filter.ts";
import { kindKey } from "../work-item-colors.ts";
import { app } from "./context.ts";
import { rankMatches } from "./parent-pick.ts";
import { type TextField, placeNearCaret, rememberWorkItem } from "./md-field.ts";

/** 清單最多列幾個。 */
const MAX = 8;

let lists = 0;

export interface HashPicker {
  /** 這次選過的、原本就連著的工作項目（存回去時把「#編號」換成連結）。 */
  links(): WorkItemLink[];
}

/**
 * 在編輯框加上 # 的清單。要在編輯框自己的按鍵處理之前呼叫：清單開著時 Enter、Tab 是選，Esc 是關清單。
 * `self`：正在編輯的工作項目（不列它自己）。
 */
export function hashPicker(textarea: TextField, project: () => string, initial: WorkItemLink[] = [], self?: number): HashPicker {
  const chosen = new Map(initial.map((l) => [l.id, l]));
  textarea.setLinks([...chosen.values()]);
  const list = document.createElement("ul");
  list.className = "mention-list wi-hash-list";
  list.id = `wi-hash-list-${++lists}`;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", t("要連結的工作項目"));
  list.hidden = true;
  let items: AdoWorkItem[] = [];
  let active = 0;
  let seq = 0;
  let at: { start: number; query: string } | null = null;

  const close = () => {
    seq++;
    at = null;
    items = [];
    list.hidden = true;
    textarea.removeAttribute("aria-activedescendant");
    textarea.removeAttribute("aria-expanded");
  };
  const highlight = () => {
    for (const [i, li] of [...list.children].entries()) li.setAttribute("aria-selected", String(i === active));
    const li = list.children[active] as HTMLElement | undefined;
    if (li?.id) textarea.setAttribute("aria-activedescendant", li.id);
    li?.scrollIntoView({ block: "nearest" });
  };
  const pick = (i: number) => {
    const w = items[i];
    if (!w || !at) return;
    const r = insertHash(textarea.value, at.start, textarea.selectionStart, w.id);
    textarea.value = r.text;
    textarea.setSelectionRange(r.caret, r.caret);
    rememberWorkItem(w);
    if (w.webUrl) chosen.set(w.id, { id: w.id, url: w.webUrl });
    textarea.setLinks([...chosen.values()]);
    close();
    textarea.focus();
  };
  /** 畫出清單；`note` 是沒有結果時的說明（還在找時是「讀取中…」）。 */
  const show = (found: AdoWorkItem[], note: string) => {
    items = found.slice(0, MAX);
    active = 0;
    if (!list.isConnected) textarea.after(list);
    list.replaceChildren(
      ...items.map((w, i) => {
        const li = document.createElement("li");
        li.id = `${list.id}-${i}`;
        li.setAttribute("role", "option");
        const dot = Object.assign(document.createElement("span"), { className: "wi-hash-kind" });
        dot.dataset.wiKind = kindKey(w.kind);
        dot.setAttribute("aria-hidden", "true");
        const text = Object.assign(document.createElement("span"), { className: "wi-hash-text" });
        text.append(
          Object.assign(document.createElement("span"), { className: "mention-name", textContent: w.title }),
          Object.assign(document.createElement("span"), { className: "mention-unique", textContent: [`${w.kind} ${w.id}`, w.state, w.assignedTo].filter(Boolean).join("・") }),
        );
        li.append(dot, text);
        li.addEventListener("mousedown", (e) => e.preventDefault());
        li.addEventListener("click", () => pick(i));
        li.addEventListener("mouseenter", () => {
          active = i;
          highlight();
        });
        return li;
      }),
    );
    if (!items.length) {
      if (!note) {
        list.hidden = true;
        return;
      }
      list.append(Object.assign(document.createElement("li"), { className: "mention-none", textContent: note }));
    }
    const opening = list.hidden;
    list.hidden = false;
    placeNearCaret(list, textarea);
    if (opening) list.scrollIntoView({ block: "nearest" });
    textarea.setAttribute("aria-expanded", "true");
    textarea.setAttribute("aria-controls", list.id);
    highlight();
  };
  const update = async () => {
    const q = textarea.selectionStart === textarea.selectionEnd ? hashQuery(textarea.value, textarea.selectionStart) : null;
    if (!q || !desktop) return close();
    at = q;
    const mine = ++seq;
    const name = project();
    const text = q.query.trim();
    if (!text) {
      const mineItems = app.pollItems.filter((w) => w.id !== self && (!name || w.project === name));
      return show(mineItems, t("打標題的一部分或編號找工作項目"));
    }
    show([], t("讀取中…"));
    // 打字很快時只找最後一次。
    await new Promise((r) => setTimeout(r, 250));
    if (mine !== seq) return;
    const filter = { ...DEFAULT_WORK_ITEM_FILTER, person: "", state: "all" as const, projects: name ? [name] : [] };
    const found = await desktop.adoWorkItems(text, filter).catch(() => [] as AdoWorkItem[]);
    if (mine !== seq) return;
    show(
      rankMatches(
        found.filter((w) => w.id !== self),
        text,
      ),
      t("找不到「{name}」", { name: text }),
    );
  };

  textarea.addEventListener("input", () => void update());
  textarea.addEventListener("keydown", (e) => {
    if (list.hidden || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      highlight();
    } else if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey) || e.key === "Tab") {
      if (!items.length) return close();
      e.preventDefault();
      e.stopImmediatePropagation();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  });
  textarea.addEventListener("blur", () => setTimeout(() => document.activeElement !== textarea && close(), 150));
  return { links: () => [...chosen.values()] };
}
