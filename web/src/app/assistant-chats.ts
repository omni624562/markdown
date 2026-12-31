/**
 * 助理的「對話紀錄」：這個專案之前的對話（按「新對話」時收進來的），可以搜尋、打開接著問、刪除。
 * 清單開在助理標題列的按鈕下面；存取在 ../assistant-chat-store.ts，換成哪一段對話由 app/assistant.ts 做。
 */
import { ARCHIVE_LIMITS, type ArchivedChat, archiveChat, chatMatches, chatTitle, listArchived, takeArchived } from "../assistant-chat-store.ts";
import type { TranscriptItem } from "../assistant-text.ts";
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { placeMenu } from "../ui/menu-place.ts";
import { toast } from "../ui/toast.ts";

export interface ChatListHost {
  /** 目前的專案資料夾；沒有開專案時是 null（對話不會留下來）。 */
  root(): string | null;
  /** 目前畫面上的對話。 */
  current(): { transcript: TranscriptItem[]; at: number | null };
  /** 換成對話紀錄裡的那一段（目前的那一段收進紀錄）。 */
  open(id: string): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const pad = (n: number) => String(n).padStart(2, "0");
const dayStart = (ms: number) => new Date(new Date(ms).setHours(0, 0, 0, 0)).getTime();

/** 今天、昨天、更早。 */
function groupOf(at: number, now: number): 0 | 1 | 2 {
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  return days <= 0 ? 0 : days === 1 ? 1 : 2;
}

function when(at: number, now: number): string {
  const d = new Date(at);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (groupOf(at, now) < 2) return time;
  return d.getFullYear() === new Date(now).getFullYear() ? `${d.getMonth() + 1}/${d.getDate()}` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** 標題列的「對話紀錄」按鈕（清單第一次打開時才建立）。 */
export function chatListButton(host: ChatListHost): HTMLButtonElement {
  const button = el("button", "btn icon-only assistant-chats-btn");
  button.type = "button";
  button.id = "assistant-chats";
  button.title = t("對話紀錄");
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-haspopup", "dialog");
  button.append(icon("history"));

  let box: HTMLDivElement | null = null;
  let query = "";

  const place = () => {
    if (!box) return;
    box.style.maxHeight = "";
    const { width, height } = box.getBoundingClientRect();
    const p = placeMenu(button.getBoundingClientRect(), { width, height }, { width: window.innerWidth, height: window.innerHeight });
    Object.assign(box.style, { left: `${p.left}px`, top: `${p.top}px`, right: "auto", bottom: "auto", maxHeight: `${p.maxHeight}px` });
  };

  const fill = (focusSearch = false) => {
    if (!box) return;
    const root = host.root();
    const now = Date.now();
    const cur = host.current();
    const archived = root ? listArchived(root) : [];
    const head = el("div", "chat-list-head");
    head.append(el("strong", "", t("對話紀錄")));
    const body = el("div", "chat-list-body");
    const parts: HTMLElement[] = [head];

    // 搜尋：對話多了才出現。
    const total = archived.length + (cur.transcript.length ? 1 : 0);
    let search: HTMLInputElement | null = null;
    if (total > 5 || query) {
      search = el("input", "chat-list-search");
      search.type = "search";
      search.placeholder = t("搜尋對話…");
      search.setAttribute("aria-label", t("搜尋對話"));
      search.value = query;
      search.addEventListener("input", () => {
        query = search!.value;
        fill(true);
      });
      parts.push(search);
    }

    interface Row {
      at: number;
      title: string;
      count: number;
      chat?: ArchivedChat;
    }
    const rows: Row[] = [];
    if (cur.transcript.length && chatMatches(cur, query)) rows.push({ at: cur.at ?? now, title: chatTitle(cur), count: cur.transcript.length });
    for (const chat of archived) if (chatMatches(chat, query)) rows.push({ at: chat.at, title: chatTitle(chat), count: chat.transcript.length, chat });

    const labels = [t("今天"), t("昨天"), t("更早")];
    let lastGroup = -1;
    for (const row of rows) {
      const g = groupOf(row.at, now);
      if (g !== lastGroup) {
        body.append(el("div", "chat-list-group", labels[g]));
        lastGroup = g;
      }
      const item = el("div", "chat-list-row");
      const open = el("button", "chat-list-open");
      open.type = "button";
      const text = el("span", "chat-list-text");
      text.append(el("b", "", row.title || t("（沒有文字）")), el("small", "", [when(row.at, now), t("{n} 組問答", { n: row.count })].join(" · ")));
      open.append(text);
      item.append(open);
      const chat = row.chat;
      if (!chat) {
        // 目前畫面上的這一段：不用再打開。
        item.classList.add("current");
        open.disabled = true;
        open.append(el("span", "chat-list-tag", t("目前")));
      } else {
        open.addEventListener("click", () => {
          box?.hidePopover();
          host.open(chat.id);
        });
        const del = el("button", "chat-list-del");
        del.type = "button";
        del.title = t("刪除這段對話");
        del.setAttribute("aria-label", t("刪除對話：{title}", { title: row.title }));
        del.append(icon("trash"));
        del.addEventListener("click", () => {
          if (!root || !takeArchived(root, chat.id)) return;
          fill();
          place();
          toast(t("已刪除對話"), { action: { label: t("復原"), run: () => void (archiveChat(root, chat, chat.at, chat.id), fill(), place()) } });
        });
        item.append(del);
      }
      body.append(item);
    }
    if (!rows.length) {
      const empty = !root ? t("開啟專案資料夾後，對話才會留下來。") : query ? t("沒有符合的對話。") : t("這個專案還沒有之前的對話。按「新對話」時，原本的對話會留在這裡。");
      body.append(el("p", "chat-list-empty", empty));
    }
    parts.push(body);
    if (root) parts.push(el("div", "chat-list-foot", t("只存在這台電腦；每個專案最多留 {n} 段之前的對話", { n: ARCHIVE_LIMITS.perProject })));
    box.replaceChildren(...parts);
    if (focusSearch) search?.focus();
  };

  button.addEventListener("click", () => {
    if (!box) {
      box = el("div", "menu chat-list");
      box.popover = "auto";
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-label", t("對話紀錄"));
      box.addEventListener("toggle", (e) => {
        const open = (e as ToggleEvent).newState === "open";
        button.setAttribute("aria-expanded", String(open));
        if (!open) query = "";
      });
      document.body.append(box);
    }
    if (box.matches(":popover-open")) return void box.hidePopover();
    fill();
    box.showPopover();
    place();
    (box.querySelector<HTMLElement>(".chat-list-search, .chat-list-open:not(:disabled)") ?? box).focus();
  });
  return button;
}
