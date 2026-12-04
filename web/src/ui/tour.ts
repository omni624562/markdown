/**
 * 導覽：一次標出畫面上的一個地方（四周變暗、框起來），旁邊一張小卡片用一句話說明，
 * 「上一步」「下一步」「略過」。卡片一律留在視窗裡（放在目標下面，放不下就放上面，左右不超出）。
 * 找不到或看不到的目標（例如沒有開啟的功能）跳過。Esc 略過，← → 換上一步、下一步。
 */
import { t } from "../i18n.ts";

export interface TourStep {
  /** 要標出的元素（CSS 選擇器）。 */
  target: string;
  title: string;
  text: string;
}

const visible = (el: Element | null): el is HTMLElement => {
  if (!(el instanceof HTMLElement) || el.closest("[hidden]")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

const GAP = 10;
const MARGIN = 8;

/** 開始導覽；結束（做完或略過）時 `done(finished)`。 */
export function startTour(all: TourStep[], done?: (finished: boolean) => void): void {
  const steps = all.filter((s) => visible(document.querySelector(s.target)));
  if (!steps.length) return done?.(false);
  document.querySelector(".tour")?.remove();

  const root = document.createElement("div");
  root.className = "tour";
  const ring = document.createElement("div");
  ring.className = "tour-ring";
  const card = document.createElement("div");
  card.className = "tour-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  const title = document.createElement("h3");
  title.id = "tour-title";
  card.setAttribute("aria-labelledby", title.id);
  const text = document.createElement("p");
  const foot = document.createElement("div");
  foot.className = "tour-foot";
  const count = document.createElement("span");
  count.className = "tour-count";
  const btn = (label: string, cls: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = label;
    return b;
  };
  const skip = btn(t("略過"), "btn btn-small tour-skip");
  const prev = btn(t("上一步"), "btn btn-small tour-prev");
  const next = btn(t("下一步"), "btn btn-small btn-primary tour-next");
  foot.append(count, skip, prev, next);
  card.append(title, text, foot);
  root.append(ring, card);
  document.body.append(root);

  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let i = 0;

  const place = () => {
    const el = document.querySelector(steps[i].target);
    if (!visible(el)) return;
    const r = el.getBoundingClientRect();
    const pad = 4;
    Object.assign(ring.style, {
      left: `${r.left - pad}px`,
      top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`,
      height: `${r.height + pad * 2}px`,
    });
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    card.style.maxWidth = `${Math.min(340, vw - MARGIN * 2)}px`;
    const c = card.getBoundingClientRect();
    // 目標下面放得下就放下面，否則上面；都放不下（目標很高，例如圖示列）就放在目標右邊。
    let top: number;
    let left: number;
    if (r.bottom + GAP + c.height <= vh - MARGIN) {
      top = r.bottom + GAP;
      left = r.left;
    } else if (r.top - GAP - c.height >= MARGIN) {
      top = r.top - GAP - c.height;
      left = r.left;
    } else {
      top = r.top;
      left = r.right + GAP;
      if (left + c.width > vw - MARGIN) left = r.left - GAP - c.width;
    }
    left = Math.max(MARGIN, Math.min(left, vw - MARGIN - c.width));
    top = Math.max(MARGIN, Math.min(top, vh - MARGIN - c.height));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  };

  const show = () => {
    const s = steps[i];
    title.textContent = s.title;
    text.textContent = s.text;
    count.textContent = t("{n}／{total}", { n: i + 1, total: steps.length });
    prev.hidden = i === 0;
    const last = i === steps.length - 1;
    next.textContent = last ? t("完成") : t("下一步");
    skip.hidden = last;
    place();
    next.focus();
  };

  const end = (finished: boolean) => {
    root.remove();
    window.removeEventListener("resize", place);
    document.removeEventListener("keydown", onKey, true);
    before?.focus();
    done?.(finished);
  };

  const go = (d: number) => {
    const n = i + d;
    if (n < 0) return;
    if (n >= steps.length) return end(true);
    i = n;
    show();
  };

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") end(false);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "Tab") {
      // 焦點留在卡片裡。
      const buttons = [...card.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.hidden);
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(at + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  skip.addEventListener("click", () => end(false));
  prev.addEventListener("click", () => go(-1));
  next.addEventListener("click", () => go(1));
  window.addEventListener("resize", place);
  document.addEventListener("keydown", onKey, true);
  show();
}
