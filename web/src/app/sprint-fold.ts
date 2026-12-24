/**
 * Sprint 進度的收合：每張卡片（上層、人）左邊的箭頭，與工具列的「全部收合／全部展開」。
 * 按過的記在 storage，重新整理、重新打開 oMarker 都還在；沒按過的照預設（都完成的收起來）。
 */
import { t } from "../i18n.ts";
import * as storage from "../storage.ts";
import { icon } from "../ui/icons.ts";

const KEY = "sprint-review-folds";
/** 只記最近按過的幾個（每個 Sprint 的上層都不一樣，不用一直留著）。 */
const KEEP = 400;

/** 一張可以收合的卡片：`key` 分辨是哪一張，`shut` 是沒按過時收不收。 */
export interface Foldable {
  key: string;
  shut: boolean;
}

let memo: Map<string, boolean> | null = null;

/** 按過的（鍵 → 收起來）。 */
function saved(): Map<string, boolean> {
  if (memo) return memo;
  try {
    const list: unknown = JSON.parse(storage.load(KEY) ?? "[]");
    memo = new Map(Array.isArray(list) ? (list as [string, boolean][]) : []);
  } catch {
    memo = new Map();
  }
  return memo;
}

export const isFolded = (f: Foldable): boolean => saved().get(f.key) ?? f.shut;

function setFolded(items: readonly Foldable[], shut: boolean): void {
  const map = saved();
  for (const f of items) {
    // 重新放到最後面：超過上限時先拿掉最久沒按的。
    map.delete(f.key);
    map.set(f.key, shut);
  }
  memo = new Map([...map].slice(-Math.max(KEEP, items.length)));
  storage.save(KEY, JSON.stringify([...memo]));
}

/** 卡片左邊的箭頭；`name` 是這張卡片的名稱（給螢幕閱讀器）。 */
export function foldArrow(f: Foldable, name: string, changed: () => void): HTMLElement {
  const shut = isFolded(f);
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sr-fold";
  b.dataset.keep = `fold:${f.key}`;
  b.title = shut ? t("展開") : t("收合");
  b.setAttribute("aria-label", `${b.title} ${name}`);
  b.setAttribute("aria-expanded", String(!shut));
  b.append(icon(shut ? "chevron-right" : "chevron-down"));
  b.addEventListener("click", () => {
    setFolded([f], !shut);
    changed();
  });
  return b;
}

/** 「全部收合／全部展開」：有任何一張開著就是全部收合。固定表頭裡只有圖示。 */
export function foldAll(items: readonly Foldable[], changed: () => void, compact = false): HTMLElement {
  const shut = items.some((f) => !isFolded(f));
  const label = shut ? t("全部收合") : t("全部展開");
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sr-fold-all";
  b.dataset.keep = `fold-all:${compact ? "sticky" : "head"}`;
  b.append(icon(shut ? "chevrons-down-up" : "chevrons-up-down"));
  if (compact) {
    b.title = label;
    b.setAttribute("aria-label", label);
  } else b.append(label);
  b.addEventListener("click", () => {
    setFolded(items, shut);
    changed();
  });
  return b;
}
