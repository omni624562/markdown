/**
 * 工作項目、Wiki 頁面等唯讀內容的分頁（和文件的分頁排在同一列）。
 * 這裡只有資料的處理（開在哪個分頁、關掉後切到哪裡、存下與讀回），畫面在 app/item-tabs.ts。
 */

import { kindKey } from "./work-item-colors.ts";
import { type ItemShortcut, isFileShortcut, isShortcutFile, isWorkItemShortcut, toShortcut } from "./wiki-shortcuts.ts";

/** 關掉 `closing` 之後切到哪一個分頁：右邊那一個，最右邊時改左邊；沒有其他分頁時回傳 null。 */
export function neighborAfterClose(ids: readonly string[], closing: string): string | null {
  const i = ids.indexOf(closing);
  if (i < 0) return null;
  return ids[i + 1] ?? ids[i - 1] ?? null;
}

/** 排分頁需要的資料：項目分頁接在哪個文件分頁後面（`after`，null 是排在一般分頁的最前面）、有沒有固定。 */
export interface ItemPlacing {
  id: string;
  after: string | null;
  pinned: boolean;
}

/**
 * 分頁列上的順序：固定的文件、固定的項目，接著是一般分頁——每個文件後面跟著接在它後面的項目分頁。
 * 接在固定文件後面的排到一般分頁最前面；接的文件不在了（例如切換到別的專案）的排到最後面。
 */
export function arrangeTabs(docs: readonly { id: string; pinned?: boolean }[], items: readonly ItemPlacing[]): string[] {
  const pinnedDocs = new Set(docs.filter((d) => d.pinned).map((d) => d.id));
  const known = new Set(docs.map((d) => d.id));
  const anchor = (i: ItemPlacing): string | null | undefined =>
    i.after === null || pinnedDocs.has(i.after) ? null : known.has(i.after) ? i.after : undefined;
  const loose = items.filter((i) => !i.pinned);
  const group = (a: string | null | undefined) => loose.filter((i) => anchor(i) === a).map((i) => i.id);
  return [
    ...docs.filter((d) => d.pinned).map((d) => d.id),
    ...items.filter((i) => i.pinned).map((i) => i.id),
    ...group(null),
    ...docs.filter((d) => !d.pinned).flatMap((d) => [d.id, ...group(d.id)]),
    ...group(undefined),
  ];
}

/**
 * 用拖曳改分頁的順序：把 `drag` 放到 `target` 的前面（`before`）或後面。
 * 回傳文件的新順序（id）與項目分頁的新順序和各自接在哪個文件後面；不能這樣放時回傳 null。
 * 固定的分頁和一般的分頁分開排：拖到另一區的位置不算（固定或取消固定請用右鍵選單）。
 */
export function reorderTabs(
  docs: readonly { id: string; pinned?: boolean }[],
  items: readonly ItemPlacing[],
  drag: string,
  target: string,
  before: boolean,
): { docs: string[]; items: { id: string; after: string | null }[] } | null {
  if (drag === target) return null;
  const pinned = (id: string) => !!(docs.find((d) => d.id === id)?.pinned ?? items.find((i) => i.id === id)?.pinned);
  if (pinned(drag) !== pinned(target)) return null;
  const order = arrangeTabs(docs, items).filter((id) => id !== drag);
  const at = order.indexOf(target);
  if (at < 0) return null;
  order.splice(before ? at : at + 1, 0, drag);
  const docIds = new Set(docs.map((d) => d.id));
  // 固定的文件一定排在固定的項目前面：固定區裡文件與項目的相對位置不變，只換同一種之間的順序。
  const newDocs = order.filter((id) => docIds.has(id));
  let anchor: string | null = null;
  const newItems: { id: string; after: string | null }[] = [];
  for (const id of order) {
    if (docIds.has(id)) {
      if (!pinned(id)) anchor = id;
      continue;
    }
    const item = items.find((i) => i.id === id)!;
    newItems.push({ id, after: item.pinned ? item.after : anchor });
  }
  return { docs: newDocs, items: newItems };
}

/**
 * 新的項目分頁放在目前分頁的右邊：回傳接在哪個文件後面，與插在項目清單的哪個位置。
 * `current` 是目前的分頁（文件或項目的 id）。
 */
export function placeNewItem(
  docs: readonly { id: string; pinned?: boolean }[],
  items: readonly ItemPlacing[],
  current: string,
): { after: string | null; index: number } {
  const item = items.findIndex((i) => i.id === current);
  if (item >= 0) {
    const cur = items[item];
    // 固定的項目在最前面一區：新的放在一般分頁最前面。
    if (cur.pinned) return { after: null, index: firstOf(items, null) };
    return { after: cur.after, index: item + 1 };
  }
  const doc = docs.find((d) => d.id === current);
  const after = doc && !doc.pinned ? doc.id : null;
  return { after, index: firstOf(items, after) };
}

/** 接在 `after` 後面的第一個項目的位置（沒有時放最後面）。 */
function firstOf(items: readonly ItemPlacing[], after: string | null): number {
  const i = items.findIndex((x) => !x.pinned && x.after === after);
  return i < 0 ? items.length : i;
}

/** 在分頁裡檢視的本機檔案（圖片、PDF、Office 文件與郵件）：分頁的 key 是 `類型:路徑`。 */
export const FILE_ORIGINS = ["image", "pdf", "office"] as const;
export type FileOrigin = (typeof FILE_ORIGINS)[number];

/**
 * 檢視本機檔案的分頁 key（`pdf:C:\…\a.pdf`）裡的路徑；不是這種分頁、或是下載到暫存資料夾的附件、
 * 從 ZIP 壓縮檔解到暫存資料夾的檔案（`omarker-zip`）時回傳 null：這些分頁不還原，內容也不送給 AI。
 */
export function viewedFile(key: string): string | null {
  const at = key.indexOf(":");
  const path = key.slice(at + 1);
  if (at < 0 || !(FILE_ORIGINS as readonly string[]).includes(key.slice(0, at))) return null;
  return isShortcutFile(path) && !/[\\/]omarker-(attachments|zip)[\\/]/i.test(path) ? path : null;
}

/** 存下來、下次開啟時還原的分頁（工作項目、Wiki 頁面，以及檢視本機檔案的分頁；其他的不知道怎麼重新開啟）。 */
export interface SavedItemTab {
  key: string;
  name: string;
  /** 滑鼠提示，例如「Task 123：標題」。 */
  title: string;
  /** 來源（`ado`、`wiki`、`image`、`pdf`、`office`），決定圖示。 */
  origin: "ado" | "wiki" | FileOrigin;
  /** 工作項目、Wiki 頁面怎麼重新開啟；檢視檔案的分頁沒有（路徑在 key 裡）。 */
  ref: ItemShortcut | null;
  /** 接在哪個文件分頁後面（null 是一般分頁的最前面）。 */
  after: string | null;
  pinned: boolean;
}

/** 存下來的分頁最多幾個。 */
export const SAVED_ITEM_TABS_LIMIT = 30;

/** 讀回存下的分頁；格式不對的略過。 */
export function parseSavedItemTabs(raw: string | null): SavedItemTab[] {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: SavedItemTab[] = [];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    if (typeof o.key !== "string" || typeof o.name !== "string") continue;
    const file = (FILE_ORIGINS as readonly unknown[]).includes(o.origin) && o.key.startsWith(`${String(o.origin)}:`) && viewedFile(o.key) !== null;
    const ref = file ? null : toShortcut(o.ref);
    if (!file && (!ref || isFileShortcut(ref) || (o.origin !== "ado" && o.origin !== "wiki"))) continue;
    if (out.some((t) => t.key === o.key)) continue;
    const pinned = o.pinned === true;
    out.push({
      key: o.key,
      name: o.name,
      title: typeof o.title === "string" ? o.title : o.name,
      origin: o.origin as SavedItemTab["origin"],
      ref: ref as ItemShortcut | null,
      after: typeof o.after === "string" ? o.after : null,
      pinned,
    });
  }
  return out.slice(0, SAVED_ITEM_TABS_LIMIT);
}

/**
 * 項目分頁上顯示的字：工作項目名稱前面加編號、圖示用類型的顏色（`kind` 是 `kindKey`）；
 * Wiki 頁面的滑鼠提示是完整位置（Wiki › 上層 › 頁面），和文件分頁提示完整路徑一樣。
 */
export function itemTabText(name: string, title: string, ref: ItemShortcut | null): { name: string; title: string; kind?: string } {
  if (!ref) return { name, title };
  if (isWorkItemShortcut(ref)) return { name: `${ref.workItem} ${name}`, title, kind: kindKey(ref.kind) };
  const where = [ref.wikiName, ...ref.path.split("/").filter(Boolean)].filter(Boolean);
  return { name, title: where.length ? where.join(" › ") : title };
}
