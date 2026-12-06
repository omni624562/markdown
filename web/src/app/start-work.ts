/**
 * 起始頁的「指派給我的工作項目」（連上 Azure DevOps 時）：和工作項目面板的預設清單一樣，列前幾個，點了打開那一張。
 * 先顯示上次讀到的（或「讀取中…」），再向伺服器讀最新的；一分鐘內重畫起始頁不重複讀。
 */
import { desktop } from "../desktop.ts";
import { fillStartWork, type StartWork } from "../ui/start-page.ts";
import { app } from "./context.ts";
import { myWorkItems } from "./daily-notes.ts";
import { openWorkItemById } from "./quick-open.ts";
import { showPanel } from "./workspace-ui.ts";

const FRESH_MS = 60_000;
let last: { at: number; account: string; items: StartWork["items"]; error?: string } | null = null;

export async function renderStartWork(page: HTMLElement, stale: () => boolean): Promise<void> {
  const account = app.ado?.account;
  if (!desktop || !account) return;
  const key = account.url;
  const fill = (items: StartWork["items"], error?: string) =>
    fillStartWork(page, {
      items,
      error,
      open: (id) => void openWorkItemById(id),
      all: () => showPanel("workitems"),
    });
  const cached = last?.account === key ? last : null;
  fill(cached ? cached.items : null, cached?.error);
  if (cached && Date.now() - cached.at < FRESH_MS) return;
  let items: StartWork["items"] = [];
  let error: string | undefined;
  try {
    items = await myWorkItems();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  last = { at: Date.now(), account: key, items, error };
  if (!stale()) fill(items, error);
}
