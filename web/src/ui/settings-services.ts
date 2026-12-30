/**
 * 設定 →「連線與 AI」：每個服務一張卡片（開關、一句說明、目前的狀態、「設定…」進到那一頁）。
 * 一頁看完哪些開著、哪個要處理（例如權杖快到期）；細項還是在各自的頁（左邊不再一個服務佔一格）。
 */
import { t } from "../i18n.ts";
import { icon } from "./icons.ts";

export interface ServiceStatus {
  text: string;
  /** `on`：正常使用中（帳號、伺服器）；`off`：還沒設定；`warn`：要處理。開著或關著不用寫，看開關就知道。 */
  tone: "on" | "off" | "warn";
}

export interface Service {
  /** 這個服務自己的設定頁。 */
  section: HTMLElement;
  /** 卡片放在哪一組（「連線」或「AI」）。 */
  group: string;
  desc: string;
  /** 開關（沒有就不放，例如網頁版的 AI 協作）。 */
  toggle?: HTMLInputElement;
  /** 是不是開著（卡片變淡用）；沒有開關的一律算開著。 */
  enabled?: () => boolean;
  status?: () => ServiceStatus | null;
}

export interface ServiceCards {
  /** 小標題與卡片，放進「連線與 AI」那一頁。 */
  content: HTMLElement[];
  /** 狀態改變（登入、連線、開關）後重畫。 */
  refresh(): void;
  /** 要處理的服務有幾個（左邊分類旁的提示用）。 */
  pending(): number;
}

export function serviceCards(services: Service[], open: (section: HTMLElement) => void): ServiceCards {
  const content: HTMLElement[] = [];
  const updates: (() => boolean)[] = [];
  for (const group of [...new Set(services.map((s) => s.group))]) {
    const h = document.createElement("h4");
    h.className = "settings-group-title";
    h.textContent = group;
    const grid = document.createElement("div");
    grid.className = "service-cards";
    for (const s of services.filter((x) => x.group === group)) {
      const title = s.section.querySelector("h3")?.textContent ?? "";
      const card = document.createElement("div");
      card.className = "service-card";
      const head = document.createElement("div");
      head.className = "service-head";
      const mark = document.createElement("span");
      mark.className = "service-icon";
      mark.append(icon(s.section.dataset.icon ?? "settings"));
      const name = document.createElement("strong");
      name.textContent = title;
      head.append(mark, name);
      if (s.toggle) {
        s.toggle.setAttribute("aria-label", t("使用{name}", { name: title }));
        head.append(s.toggle);
      }
      const desc = document.createElement("p");
      desc.textContent = s.desc;
      const foot = document.createElement("div");
      foot.className = "service-foot";
      const status = document.createElement("span");
      status.className = "service-status";
      const go = document.createElement("button");
      go.type = "button";
      go.className = "btn btn-small";
      go.textContent = t("設定…");
      go.setAttribute("aria-label", t("{name}的設定…", { name: title }));
      go.addEventListener("click", () => open(s.section));
      foot.append(status, go);
      card.append(head, desc, foot);
      grid.append(card);
      updates.push(() => {
        card.classList.toggle("is-off", s.enabled ? !s.enabled() : false);
        const st = s.status?.() ?? null;
        status.hidden = !st;
        status.textContent = st?.text ?? "";
        status.dataset.tone = st?.tone ?? "off";
        return st?.tone === "warn";
      });
    }
    content.push(h, grid);
  }
  let pending = 0;
  const refresh = () => {
    pending = updates.map((u) => u()).filter(Boolean).length;
  };
  refresh();
  return { content, refresh, pending: () => pending };
}
