/**
 * 標籤輸入框的建議清單（建立工作項目、工作項目的「＋ 標籤」）：列出專案已經有的標籤，打字時篩選。
 * - 標籤從伺服器讀（每個專案讀一次），再加上這次開啟期間剛用的（伺服器的清單是一開始讀的）。
 *   伺服器沒有標籤的 API（舊版）時，改列這台電腦記住的、自己用過的標籤。
 * - 點一下或用方向鍵＋Enter／Tab 選；選了之後換掉正在打的那一段，接著可以再選下一個。
 * - 沒有選的時候 Enter 照常（送出、加上標籤），打新的標籤不受影響；Esc 先關清單。
 * - 清單用 fixed 定位，放在輸入框下面，下面放不下時改放上面，一律留在視窗內。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import {
  insertTag,
  mergeTags,
  suggestTags,
  tagToken,
  typedTags,
} from "../tag-suggest.ts";
import { app } from "./context.ts";

const KEY = "ado-tags";
/** 每個專案記住幾個自己用過的標籤。 */
const KEEP = 200;

const server = () => app.ado?.account?.url ?? "";
const storeKey = (project: string) => `${server()}|${project}`;

function readStore(): Record<string, string[]> {
  try {
    const v: unknown = JSON.parse(storage.load(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, string[]>)
      : {};
  } catch {
    return {};
  }
}

/** 這次開啟期間剛用的標籤（伺服器的清單讀過之後才加的）。 */
const fresh = new Map<string, string[]>();

/** 記住這個專案用過的標籤（新的放前面）。建立、加上標籤成功之後呼叫。 */
export function rememberTags(project: string, tags: string[]): void {
  if (!project || !tags.length) return;
  fresh.set(storeKey(project), [
    ...tags,
    ...(fresh.get(storeKey(project)) ?? []),
  ]);
  const all = readStore();
  const k = storeKey(project);
  const old = Array.isArray(all[k]) ? all[k] : [];
  const seen = new Set<string>();
  all[k] = [...tags, ...old]
    .filter(
      (x) =>
        x.trim() && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()),
    )
    .slice(0, KEEP);
  storage.save(KEY, JSON.stringify(all));
}

const fromServer = new Map<string, Promise<string[]>>();
function serverTags(project: string): Promise<string[]> {
  const k = storeKey(project);
  let p = fromServer.get(k);
  if (!p) {
    p = (desktop ? desktop.adoProjectTags(project) : Promise.resolve([]))
      .then((v) => (Array.isArray(v) ? v : []))
      .catch(() => {
        fromServer.delete(k);
        return [];
      });
    fromServer.set(k, p);
  }
  return p;
}

/**
 * 專案裡的標籤：以伺服器為準（伺服器上刪掉的不再列），加上這次剛用的。
 * 伺服器沒有標籤的 API 或讀不到時，用這台電腦記住的。
 */
export async function projectTags(project: string): Promise<string[]> {
  const k = storeKey(project);
  const server = await serverTags(project);
  const mine = readStore()[k];
  const local = server.length ? [] : Array.isArray(mine) ? mine : [];
  return mergeTags(server, fresh.get(k) ?? [], local);
}

let lists = 0;

/**
 * 在標籤輸入框加上建議清單。要在輸入框自己的按鍵處理之前呼叫（清單開著時 Enter、Tab、Esc 先給清單）。
 * `taken` 是工作項目上已經有的標籤（不再列出）。
 */
export function tagPicker(
  input: HTMLInputElement,
  project: () => string,
  taken: () => string[] = () => [],
): void {
  const list = document.createElement("ul");
  list.className = "tag-suggest";
  list.id = `tag-suggest-${++lists}`;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", t("專案裡的標籤"));
  list.hidden = true;
  input.autocomplete = "off";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");
  let items: string[] = [];
  let active = -1;
  let seq = 0;
  // 清單開著時跟著視窗大小、捲動重新定位（關掉就不聽）。
  let listening = false;
  const follow = (on: boolean) => {
    if (on === listening) return;
    listening = on;
    const f = on ? addEventListener : removeEventListener;
    f("resize", place);
    f("scroll", place, true);
  };

  const close = () => {
    follow(false);
    seq++;
    items = [];
    active = -1;
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };
  function place() {
    if (list.hidden) return;
    const r = input.getBoundingClientRect();
    const below = innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const down = below >= 160 || below >= above;
    list.style.maxHeight = `${Math.max(60, Math.min(240, down ? below : above) - 4)}px`;
    list.style.minWidth = `${Math.min(r.width, innerWidth - 16)}px`;
    list.style.maxWidth = `${innerWidth - 16}px`;
    list.style.top = down ? `${r.bottom + 2}px` : "";
    list.style.bottom = down ? "" : `${innerHeight - r.top + 2}px`;
    list.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 8 - list.offsetWidth))}px`;
  }
  const highlight = () => {
    for (const [i, li] of [...list.children].entries())
      li.setAttribute("aria-selected", String(i === active));
    const li =
      active >= 0
        ? (list.children[active] as HTMLElement | undefined)
        : undefined;
    if (li?.id) input.setAttribute("aria-activedescendant", li.id);
    else input.removeAttribute("aria-activedescendant");
    li?.scrollIntoView({ block: "nearest" });
  };
  const pick = (tag: string) => {
    const token = tagToken(
      input.value,
      input.selectionStart ?? input.value.length,
    );
    const r = insertTag(input.value, token, tag);
    input.value = r.text;
    input.setSelectionRange(r.caret, r.caret);
    input.focus();
    // 和打字一樣通知（清單接著列下一個可以選的）。
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  /** `note` 是沒有標籤可以列時顯示的一行（例如「讀取中…」）。 */
  const show = (tags: string[], query: string, note = "") => {
    items = tags;
    active = -1;
    if (!list.isConnected)
      (input.closest("dialog") ?? document.body).append(list);
    const q = query.toLowerCase();
    list.replaceChildren(
      ...tags.map((tag, i) => {
        const li = document.createElement("li");
        li.id = `${list.id}-${i}`;
        li.setAttribute("role", "option");
        li.title = tag;
        // 符合的那一段加粗。
        const at = q ? tag.toLowerCase().indexOf(q) : -1;
        if (at >= 0)
          li.append(
            tag.slice(0, at),
            Object.assign(document.createElement("b"), {
              textContent: tag.slice(at, at + q.length),
            }),
            tag.slice(at + q.length),
          );
        else li.textContent = tag;
        // 按下去時焦點不要離開輸入框。
        li.addEventListener("mousedown", (e) => e.preventDefault());
        li.addEventListener("click", () => pick(tag));
        li.addEventListener("mouseenter", () => {
          active = i;
          highlight();
        });
        return li;
      }),
    );
    if (!tags.length && note)
      list.append(
        Object.assign(document.createElement("li"), {
          className: "tag-suggest-note",
          textContent: note,
        }),
      );
    list.hidden = !list.children.length;
    input.setAttribute("aria-expanded", String(!list.hidden));
    follow(!list.hidden);
    place();
    highlight();
  };
  const update = async () => {
    const p = project();
    if (!p || document.activeElement !== input) return close();
    const mine = ++seq;
    const token = tagToken(
      input.value,
      input.selectionStart ?? input.value.length,
    );
    const taken_ = typedTags(input.value, token);
    for (const x of taken()) taken_.add(x.toLowerCase());
    const loading = projectTags(p);
    // 還沒讀到：先寫「讀取中…」，不要留白。
    const early = await Promise.race([
      loading,
      new Promise<null>((r) => setTimeout(() => r(null), 80)),
    ]);
    if (mine !== seq) return;
    if (!early) show([], token.query, t("讀取中…"));
    const all = early ?? (await loading);
    if (mine !== seq) return;
    show(suggestTags(all, token.query, taken_), token.query);
  };

  input.addEventListener("focus", () => void update());
  input.addEventListener("input", () => void update());
  input.addEventListener("click", () => void update());
  input.addEventListener("keydown", (e) => {
    if (list.hidden || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      e.preventDefault();
      const n = items.length;
      active =
        e.key === "ArrowDown"
          ? (active + 1) % n
          : active <= 0
            ? n - 1
            : active - 1;
      highlight();
    } else if (
      (e.key === "Enter" || e.key === "Tab") &&
      active >= 0 &&
      items[active]
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      pick(items[active]);
    } else if (e.key === "Escape") {
      // 先關清單；再按一次才是輸入框、對話框自己的 Esc。
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  });
  input.addEventListener("blur", () =>
    setTimeout(() => {
      if (document.activeElement === input) return;
      close();
      if (!input.isConnected) list.remove();
    }, 150),
  );
}
