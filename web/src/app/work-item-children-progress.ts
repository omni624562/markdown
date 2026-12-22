/**
 * 工作項目分頁「相關工作項目」裡「子項目」那一組的上方：一條分色長條（完成、待驗證、進行中、還沒開始）、
 * 「4/8 完成・1 待驗證・2 進行中」（顏色和長條一樣）、圖例，與工時（有填才顯示）。點長條的一段或圖例，下面的子項目只留那個狀態；再點一次全部顯示。
 * 刪除子項目之後（不重新讀取整頁）也會跟著更新。
 * 「子項目」標題右邊有「顯示：Active、New ▾」：打開的狀態才列出來（預設關掉 Closed、Removed；每一張工作項目都套用、會記住），
 * 清單最後寫出藏了幾個，「顯示全部」只打開這一張。進度條和數字還是算全部的子項目。
 */
import type { AdoWorkItemRelation } from "../desktop.ts";
import { t } from "../i18n.ts";
import { relationLabels, stateTone, workItemIdOf } from "../issue-doc.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { progressBar, progressTooltip, toneLabel } from "../ui/progress-bar.ts";
import * as storage from "../storage.ts";
import { PROGRESS_TONES, type ProgressTone, hoursText, progressOf } from "../work-item-progress.ts";

/** 一組的標題文字（標題裡另外放了按鈕時，原本的文字記在 `data-group`）。 */
export const groupTitle = (el: Element): string => ((el as HTMLElement).dataset?.group ?? el.textContent ?? "").trim();

/** 子項目那一組的標題（H3）與清單（UL）；沒有子項目時是 null。 */
export function childGroup(box: HTMLElement): { h3: HTMLElement; ul: HTMLElement } | null {
  const label = relationLabels().child;
  for (const el of box.children) {
    if (el.tagName !== "H3" || groupTitle(el) !== label) continue;
    let ul = el.nextElementSibling;
    if (ul?.classList.contains("wi-progress")) ul = ul.nextElementSibling;
    if (ul?.tagName === "UL") return { h3: el as HTMLElement, ul: ul as HTMLElement };
  }
  return null;
}

/** 標題右邊放按鈕的地方（「不顯示 ▾」「＋ 新增子項目」）；標題原本的文字記到 `data-group`。 */
export function childTools(h3: HTMLElement): HTMLElement {
  let tools = h3.querySelector<HTMLElement>(":scope > .wi-child-tools");
  if (!tools) {
    h3.dataset.group = groupTitle(h3);
    h3.classList.add("wi-child-title");
    tools = document.createElement("span");
    tools.className = "wi-child-tools";
    h3.append(tools);
  }
  return tools;
}

/** 存的是關掉的狀態（不是打開的）：之後遇到沒看過的狀態時照樣列出來。 */
const HIDE_KEY = "wi-child-hidden";
/** 預設不顯示的狀態：完成、移除的。 */
const HIDE_DEFAULT = ["Closed", "Removed"];

function hiddenStates(): string[] {
  try {
    const v: unknown = JSON.parse(storage.load(HIDE_KEY) ?? "null");
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v;
  } catch {
    // 讀不到就用預設。
  }
  return HIDE_DEFAULT;
}

/** 按了「顯示全部」的工作項目（只打開那一張，換一張又照設定）。 */
const showingAll = new Set<string>();

/** 這一張現在關掉的狀態。 */
const hiddenIn = (key: string): string[] => (showingAll.has(key) ? [] : hiddenStates());

/** 這些子項目實際有的狀態與個數。 */
function stateCounts(children: readonly AdoWorkItemRelation[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of children) counts.set(c.state, (counts.get(c.state) ?? 0) + 1);
  return counts;
}

/** 畫上（或重畫）子項目的進度；`relations` 是讀到的關聯。 */
export function renderChildProgress(box: HTMLElement, relations: readonly AdoWorkItemRelation[], id: number): void {
  box.querySelector(":scope > .wi-progress")?.remove();
  box.querySelector(":scope > .wi-child-more")?.remove();
  const group = childGroup(box);
  const children = relations.filter((r) => r.link === "child");
  if (!group || !children.length) return;
  const ul = group.ul;
  const stateOf = new Map(children.map((c) => [c.id, c.state]));
  const key = String(id);
  const tools = childTools(group.h3);
  const filterButton = stateButton(tools, children, key, () => apply());
  const more = document.createElement("p");
  more.className = "wi-child-more";
  ul.after(more);
  const p = progressOf(children);
  if (!p.total) return;
  const toneOf = new Map(children.map((c) => [c.id, stateTone(c.state)]));
  const wrap = document.createElement("div");
  wrap.className = "wi-progress";
  const head = document.createElement("div");
  head.className = "wi-progress-head";
  // 「0/6 完成・2 進行中」：完成只算結束的項目；待驗證、進行中另外寫出來，顏色和長條的那一段一樣，
  // 才不會看到長條有藍色、數字卻是 0 而以為算錯。
  const part = (tone: ProgressTone, text: string) => {
    const s = document.createElement("span");
    s.className = `wi-progress-count ${tone}`;
    s.textContent = text;
    return s;
  };
  head.replaceChildren(part("closed", t("{done}/{total} 完成", { done: p.counts.closed, total: p.total })));
  if (p.counts.resolved) head.append(t("・"), part("resolved", t("{n} 待驗證", { n: p.counts.resolved })));
  if (p.counts.active) head.append(t("・"), part("active", t("{n} 進行中", { n: p.counts.active })));
  const bar = progressBar(p, false, "wi-bar wi-bar-big");
  bar.title = progressTooltip(t("子項目"), p);
  const legend = document.createElement("div");
  legend.className = "wi-progress-legend";
  let only: ProgressTone | null = null;
  function apply(): void {
    const hide = new Set(hiddenIn(key));
    let n = 0;
    for (const li of ul.querySelectorAll<HTMLLIElement>(":scope > li")) {
      const a = li.querySelector<HTMLAnchorElement>("a[href]");
      const id = a ? workItemIdOf(a.getAttribute("href") ?? "") : null;
      // 點了圖例（只看某個狀態）：照圖例，不看「顯示 ▾」。
      if (only !== null) li.hidden = id === null || toneOf.get(id) !== only;
      else {
        // 狀態標籤會換成讀到的最新狀態（見 work-item-chips.ts）：照標籤上的。
        const chip = li.querySelector(".wi-chip")?.textContent?.trim();
        const state = chip || (id === null ? undefined : stateOf.get(id));
        li.hidden = state !== undefined && hide.has(state);
        if (li.hidden) n++;
      }
    }
    paintFilter(filterButton, children, key);
    for (const b of legend.querySelectorAll<HTMLButtonElement>("button")) b.setAttribute("aria-pressed", String(b.dataset.tone === only));
    // 清單最後：藏了幾個、一鍵全部顯示（只打開這一張）；打開了可以再藏起來。
    const hidden = hiddenStates().filter((s) => children.some((c) => c.state === s));
    more.replaceChildren();
    more.hidden = only !== null || (!n && !showingAll.has(key)) || !hidden.length;
    if (more.hidden) return;
    const link = document.createElement("button");
    link.type = "button";
    link.className = "wi-child-more-link";
    if (showingAll.has(key)) {
      more.append(t("已顯示全部的子項目"));
      link.textContent = t("收起 {states}", { states: hidden.join(t("、")) });
      link.addEventListener("click", () => {
        showingAll.delete(key);
        apply();
      });
    } else {
      more.append(t("另外 {n} 個 {states} 沒有顯示", { n, states: hidden.join(t("、")) }));
      link.textContent = t("顯示全部");
      link.addEventListener("click", () => {
        showingAll.add(key);
        apply();
      });
    }
    more.append(link);
  }
  const pick = (tone: ProgressTone) => {
    only = only === tone ? null : tone;
    apply();
  };
  for (const tone of PROGRESS_TONES) {
    if (!p.counts[tone]) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.tone = tone;
    b.setAttribute("aria-pressed", "false");
    b.title = t("只看「{label}」的子項目（再按一次全部顯示）", { label: toneLabel(tone) });
    const dot = document.createElement("span");
    dot.className = `ado-state-dot ${tone}`;
    b.append(dot, t("{label} {n}", { label: toneLabel(tone), n: p.counts[tone] }));
    b.addEventListener("click", () => pick(tone));
    legend.append(b);
  }
  // 點長條的某一段：和點圖例一樣。
  bar.addEventListener("click", (e) => {
    const seg = (e.target as HTMLElement).closest<HTMLElement>("i");
    const tone = PROGRESS_TONES.find((x) => seg?.classList.contains(`wi-bar-${x}`));
    if (tone) pick(tone);
  });
  wrap.append(head, bar, legend);
  if (p.remaining !== null || p.completed !== null) {
    const hours = document.createElement("div");
    hours.className = "wi-progress-hours";
    const done = p.completed ?? 0;
    const left = p.remaining ?? 0;
    hours.textContent = t("剩餘 {remaining} 小時・已完成 {completed} 小時・合計 {all} 小時", {
      remaining: hoursText(left),
      completed: hoursText(done),
      all: hoursText(done + left),
    });
    wrap.append(hours);
  }
  group.h3.after(wrap);
  apply();
  // 狀態標籤換成最新的狀態時重新套用（例如本來是 Closed、其實已經重新打開）。
  new MutationObserver(() => {
    if (ul.isConnected) apply();
  }).observe(ul, { subtree: true, childList: true, characterData: true });
}

/** 「顯示：Active、New ▾」：列出這些子項目實際有的狀態和個數，打開的才顯示。 */
function stateButton(tools: HTMLElement, children: readonly AdoWorkItemRelation[], key: string, changed: () => void): HTMLButtonElement {
  tools.querySelector(":scope > .wi-child-states")?.remove();
  document.getElementById("wi-child-states-popover")?.remove();
  const b = document.createElement("button");
  b.type = "button";
  b.id = "wi-child-states";
  b.className = "wi-child-states wi-child-tool";
  const counts = stateCounts(children);
  const save = (hidden: string[]) => {
    showingAll.delete(key);
    storage.save(HIDE_KEY, JSON.stringify(hidden));
    changed();
  };
  const toggle = (state: string) => {
    const off = hiddenIn(key);
    // 按過「顯示全部」：這一張的狀態都是打開的，從那裡開始改；這一張沒有的狀態（例如 Removed）照原本的設定。
    const others = hiddenStates().filter((s) => !counts.has(s));
    const here = off.filter((s) => counts.has(s));
    save([...others, ...(here.includes(state) ? here.filter((s) => s !== state) : [...here, state])]);
  };
  setupMenu(b, null, (): MenuEntry[] => [
    { heading: t("顯示這些狀態的子項目") },
    ...[...counts].map(([state, n]) => ({
      label: t("{state}（{n}）", { state, n }),
      checked: () => !hiddenIn(key).includes(state),
      keepOpen: true,
      switch: true,
      run: () => toggle(state),
    })),
    "-",
    { label: t("全部顯示"), icon: "eye", run: () => save([]) },
    { heading: t("每一張工作項目都套用") },
  ]);
  tools.prepend(b);
  return b;
}

function paintFilter(b: HTMLButtonElement, children: readonly AdoWorkItemRelation[], key: string): void {
  const off = hiddenIn(key);
  const states = [...stateCounts(children).keys()];
  const shown = states.filter((s) => !off.includes(s));
  const all = shown.length === states.length;
  b.replaceChildren(icon("eye"), all ? t("顯示：全部狀態") : shown.length ? t("顯示：{states}", { states: shown.join(t("、")) }) : t("顯示：都沒有選"), icon("chevron-down"));
  b.classList.toggle("on", !all);
  b.title = t("選要顯示哪些狀態的子項目（每一張工作項目都套用）");
}
