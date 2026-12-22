/**
 * 標頭上的位置（「Contoso.wiki › 產品 › 安裝」）：放不下時收起中間的幾層，換成可以按的「…」，
 * 留下最前面（在哪個 Wiki、哪個壓縮檔）和最靠近的上層；按「…」列出收起來的每一層，點了就過去。
 * 捲過大標題、後面要接頁名時（`lastOnly`），只留最靠近的上一層。
 */
import { t } from "../i18n.ts";
import { type MenuEntry, setupMenu } from "./menu.ts";

export interface Crumb {
  label: string;
  open?(): void;
}

function separator(): HTMLElement {
  const sep = document.createElement("span");
  sep.className = "issue-crumb-sep";
  sep.setAttribute("aria-hidden", "true");
  sep.textContent = "›";
  return sep;
}

export class Crumbs {
  #label: HTMLElement;
  #crumbs: readonly Crumb[] = [];
  /** 每一層的文字與它前面的「›」（第一層沒有）。 */
  #items: { el: HTMLElement; sep: HTMLElement | null }[] = [];
  #more: HTMLButtonElement;
  #moreSep = separator();
  #hidden: Crumb[] = [];
  /** 上一次量的時候的樣子：一樣就不用再量（捲動時每個畫面都會問一次）。 */
  #fitted = "";

  constructor(label: HTMLElement) {
    this.#label = label;
    this.#more = document.createElement("button");
    this.#more.type = "button";
    this.#more.id = "issue-crumb-more";
    this.#more.className = "issue-crumb-more";
    this.#more.textContent = "…";
    setupMenu(this.#more, null, (): MenuEntry[] =>
      this.#hidden.map((c) => (c.open ? { label: c.label, run: () => c.open?.() } : { heading: c.label })),
    );
  }

  /** 換一個項目；沒有位置的來源只寫一段文字。 */
  set(text: string, crumbs: readonly Crumb[] | undefined): void {
    this.#crumbs = crumbs ?? [];
    this.#fitted = "";
    this.#items = this.#crumbs.map((c, i) => {
      const el = document.createElement(c.open ? "button" : "span");
      el.textContent = c.label;
      if (el instanceof HTMLButtonElement) {
        el.type = "button";
        el.className = "issue-crumb";
        el.title = t("開啟「{name}」", { name: c.label });
        el.addEventListener("click", () => c.open?.());
      }
      return { el, sep: i ? separator() : null };
    });
    if (this.#items.length) this.#label.replaceChildren(...this.#items.flatMap(({ el, sep }) => (sep ? [sep, el] : [el])));
    else this.#label.replaceChildren(text);
  }

  /** 照現在的寬度決定收起哪幾層；`room` 是可以用的寬度（和上次一樣就不重新量）。 */
  fit(room: number, lastOnly: boolean): void {
    const n = this.#items.length;
    if (n < 2 || room <= 0) return;
    const key = `${room}|${lastOnly}`;
    if (key === this.#fitted) return;
    this.#fitted = key;
    const over = () => this.#label.scrollWidth > this.#label.clientWidth;
    this.#show(0, false);
    if (lastOnly) return this.#show(n - 2, true);
    // 先從中間收起（留最靠近的上層），還是放不下再連最前面的一起收；最後一層太長時由「…」截斷。
    for (let k = 1; k <= n - 2 && over(); k++) this.#show(k, false);
    if (over()) this.#show(n - 2, true);
  }

  /** 收起第 1～`upTo` 層；`first`：最前面那一層也收起來。 */
  #show(upTo: number, first: boolean): void {
    this.#hidden = this.#crumbs.filter((_, i) => (i ? i <= upTo : first));
    this.#items.forEach(({ el, sep }, i) => {
      el.hidden = i ? i <= upTo : first;
      if (sep) sep.hidden = el.hidden;
    });
    if (!this.#hidden.length) {
      this.#more.remove();
      this.#moreSep.remove();
      return;
    }
    this.#moreSep.hidden = first;
    if (!this.#more.isConnected) this.#items[0]!.el.after(this.#moreSep, this.#more);
    const text = t("收起來的位置：{list}", { list: this.#hidden.map((c) => c.label).join(" › ") });
    this.#more.title = text;
    this.#more.setAttribute("aria-label", text);
  }
}
