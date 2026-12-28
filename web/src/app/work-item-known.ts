/**
 * 看過的工作項目的摘要（編號、類型、標題…）：依編號開啟（Ctrl+P 的 `#42`、連結、通知、「今天」）時，
 * 認得的就不用先等伺服器——直接開分頁、顯示存下來的那一份，再在背景更新。
 * 記在本機（最近的幾百個），換了伺服器就不算數。
 */
import type { AdoWorkItem } from "../desktop.ts";
import * as storage from "../storage.ts";
import { app } from "./context.ts";

const KEY = "work-items-known";
const KEEP = 300;

let known: Map<number, AdoWorkItem> | null = null;
let server = "";
let timer = 0;

const base = () => app.ado?.account?.url ?? "";

function all(): Map<number, AdoWorkItem> {
  if (known && server === base()) return known;
  server = base();
  known = new Map();
  try {
    const saved = JSON.parse(storage.load(KEY) ?? "null") as { server?: unknown; items?: unknown } | null;
    if (saved && saved.server === server && Array.isArray(saved.items)) {
      for (const w of saved.items as AdoWorkItem[]) {
        if (w && typeof w.id === "number" && typeof w.title === "string" && typeof w.kind === "string" && typeof w.webUrl === "string") known.set(w.id, w);
      }
    }
  } catch {
    // 存的內容壞了：當成沒有。
  }
  return known;
}

/** 只留摘要的欄位（讀到的完整內容有留言、附件，不存進來）。 */
const summary = (w: AdoWorkItem): AdoWorkItem => ({
  id: w.id,
  title: w.title,
  state: w.state,
  kind: w.kind,
  project: w.project,
  assignedTo: w.assignedTo,
  changed: w.changed,
  priority: w.priority,
  area: w.area ?? null,
  webUrl: w.webUrl,
});

/** 開了、讀到一個工作項目：記下摘要。 */
export function rememberWorkItem(item: AdoWorkItem): void {
  if (!base()) return;
  const list = all();
  list.delete(item.id);
  list.set(item.id, summary(item));
  while (list.size > KEEP) list.delete(list.keys().next().value!);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => storage.save(KEY, JSON.stringify({ server, items: [...list.values()] })), 500);
}

/** 這個編號的摘要：看過的、或「指派給我」清單裡的；不認得是 null。 */
export function knownWorkItem(id: number): AdoWorkItem | null {
  if (!base()) return null;
  return all().get(id) ?? app.pollItems.find((w) => w.id === id) ?? null;
}
