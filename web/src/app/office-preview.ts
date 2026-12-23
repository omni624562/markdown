/**
 * Word、Excel、PowerPoint 的 Office 預覽（Windows、有安裝 Office；原生端見 desktop/src/office_preview.rs）：Office 自己的預覽元件
 * 放在一個原生的子視窗裡，蓋在 `host` 上面，格式、圖表都和在 Excel 裡看到的一樣。
 *
 * 原生視窗不是網頁的一部分，所以這裡要一直追蹤 `host`：
 * - 位置與大小（捲動、調整視窗、拖動版面）改了就告訴原生端。
 * - 被選單、提示、通知、拖放提示蓋住的地方告訴原生端挖空，選單才不會被預覽擋住（點選單時也點得到）。
 * - 開著對話框（showModal）、切到別的分頁、視窗看不到時整個藏起來；`host` 拿掉一陣子後關掉預覽。
 * 一次只有一個預覽。
 */
import { type PreviewArea, desktop } from "../desktop.ts";
import { app } from "./context.ts";

/** 可能蓋在預覽上、但點不到（`pointer-events: none`）的浮動元件：用 elementFromPoint 找不到，另外列出來。 */
const FLOATING = ".app-tip, .toasts > *, .drag-hint, .remote-card-floating, .side-drop, .menu, [popover]:popover-open";
/** 找蓋住預覽的東西時，每隔幾個 CSS 像素看一次。 */
const STEP = 12;
/** `host` 不在畫面上超過這麼久就關掉預覽（切回來時再重新開）。 */
const IDLE_CLOSE_MS = 60_000;

interface Active {
  host: HTMLElement;
  frame: number;
  observer: MutationObserver;
  /** 畫面有變動（加了選單、提示…），下一個畫格要重新找蓋住的地方。 */
  dirty: boolean;
  /** 上次送給原生端的位置與挖空的地方（一樣就不再送）。 */
  sent: string;
  /** `host` 從什麼時候開始看不到（看得到時是 0）。 */
  hiddenSince: number;
}

let active: Active | null = null;
/** 每次開啟加一：開到一半又開了別的，舊的那次開好時直接關掉。 */
let generation = 0;

/** 這個檔案可以用 Office 預覽嗎（Windows、有安裝 Office）。 */
export async function previewAvailable(path: string): Promise<boolean> {
  if (!desktop) return false;
  try {
    return !!(await desktop.officePreviewAvailable(path));
  } catch {
    return false;
  }
}

/** 檔案是從網路下載的（例如工作項目的附件），Windows 不讓預覽，要先解除封鎖。 */
export async function previewBlocked(path: string): Promise<boolean> {
  if (!desktop) return false;
  try {
    return !!(await desktop.officePreviewBlocked(path));
  } catch {
    return false;
  }
}

/**
 * 拿掉檔案「從網路下載」的標記（和檔案總管「內容」裡的「解除封鎖」一樣），回傳有沒有解除。
 * 原生端先用系統的對話框確認（設定了自動解除時不問）；在那裡勾了「以後一律自動解除」時，這裡的設定跟著開。
 */
export async function unblockPreview(path: string): Promise<boolean> {
  const result = await desktop?.officePreviewUnblock(path);
  if (result === "always") app.settings.update({ officePreviewUnblock: true });
  return !!result && result !== "cancelled";
}

/** 用 Office 預覽開啟 `path`，蓋在 `host` 上（已經開著別的就先關掉）。開不了時丟出錯誤。 */
export async function attachPreview(host: HTMLElement, path: string): Promise<void> {
  const d = desktop;
  if (!d) throw new Error("no desktop");
  detachPreview();
  const mine = ++generation;
  const rect = await whenVisible(host, mine);
  if (!rect) return;
  await d.officePreviewOpen(path, scaled(rect));
  if (mine !== generation || !host.isConnected) {
    if (mine === generation) void d.officePreviewClose().catch(() => {});
    return;
  }
  const a: Active = { host, frame: 0, observer: new MutationObserver(() => (a.dirty = true)), dirty: true, sent: "", hiddenSince: 0 };
  a.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "class", "style", "hidden", "popover"] });
  active = a;
  const tick = () => {
    if (active !== a) return;
    follow(a);
    if (active === a) a.frame = requestAnimationFrame(tick);
  };
  a.frame = requestAnimationFrame(tick);
}

/** 關掉預覽（沒開著時什麼都不做）。 */
export function detachPreview(): void {
  generation++;
  const a = active;
  if (!a) return;
  active = null;
  cancelAnimationFrame(a.frame);
  a.observer.disconnect();
  void desktop?.officePreviewClose().catch(() => {});
}

/** 這個 `host` 正蓋著預覽嗎。 */
export function previewing(host: HTMLElement): boolean {
  return active?.host === host;
}

/** 等 `host` 出現在畫面上（開分頁時還沒排好版）；`host` 被拿掉或又開了別的就放棄。 */
function whenVisible(host: HTMLElement, mine: number): Promise<DOMRect | null> {
  return new Promise((resolve) => {
    const check = () => {
      if (mine !== generation || !host.isConnected) return resolve(null);
      const r = visibleRect(host);
      if (r) resolve(r);
      else requestAnimationFrame(check);
    };
    check();
  });
}

/** `host` 在畫面上看得到的範圍；看不到、或開著對話框時是 null。 */
function visibleRect(host: HTMLElement): DOMRect | null {
  if (!host.isConnected || document.hidden || !host.getClientRects().length) return null;
  if (document.querySelector("dialog:modal")) return null;
  const r = host.getBoundingClientRect();
  const left = Math.max(r.left, 0);
  const top = Math.max(r.top, 0);
  const right = Math.min(r.right, innerWidth);
  const bottom = Math.min(r.bottom, innerHeight);
  return right - left >= 1 && bottom - top >= 1 ? new DOMRect(left, top, right - left, bottom - top) : null;
}

/** CSS 像素換成實體像素（介面縮放、螢幕縮放都算進去）。 */
function scaled(r: { left: number; top: number; right: number; bottom: number }, origin = { left: 0, top: 0 }): PreviewArea {
  const z = devicePixelRatio;
  const x = Math.floor((r.left - origin.left) * z);
  const y = Math.floor((r.top - origin.top) * z);
  return { x, y, w: Math.ceil((r.right - origin.left) * z) - x, h: Math.ceil((r.bottom - origin.top) * z) - y };
}

/** 蓋在 `r` 上面的東西（相對於 `r` 的實體像素範圍）。 */
function covering(host: HTMLElement, r: DOMRect): PreviewArea[] {
  const found = new Set<Element>();
  for (let y = r.top + STEP / 2; y < r.bottom; y += STEP) {
    for (let x = r.left + STEP / 2; x < r.right; x += STEP) {
      let el = document.elementFromPoint(x, y);
      if (!el || el === host || host.contains(el)) continue;
      // 往上找到不包含 host 的最外層（整個選單、整個提示），用它的範圍挖空。
      while (el.parentElement && !el.parentElement.contains(host)) el = el.parentElement;
      found.add(el);
    }
  }
  for (const el of document.querySelectorAll(FLOATING)) found.add(el);
  const out: PreviewArea[] = [];
  for (const el of found) {
    if (el === host || el.contains(host)) continue;
    const b = el.getBoundingClientRect();
    const box = { left: Math.max(b.left, r.left), top: Math.max(b.top, r.top), right: Math.min(b.right, r.right), bottom: Math.min(b.bottom, r.bottom) };
    if (box.right > box.left && box.bottom > box.top) out.push(scaled(box, r));
  }
  return out;
}

/** 每個畫格：位置變了、或畫面有變動時，重新告訴原生端放在哪裡、哪裡要挖空。 */
function follow(a: Active): void {
  const r = visibleRect(a.host);
  if (!r) {
    if (!a.hiddenSince) a.hiddenSince = performance.now();
    if (!a.host.isConnected && performance.now() - a.hiddenSince > IDLE_CLOSE_MS) {
      detachPreview();
      return;
    }
    send(a, null, []);
    return;
  }
  a.hiddenSince = 0;
  const area = scaled(r);
  const key = JSON.stringify(area);
  if (!a.dirty && a.sent.startsWith(key)) return;
  a.dirty = false;
  send(a, area, covering(a.host, r));
}

function send(a: Active, area: PreviewArea | null, holes: PreviewArea[]): void {
  const key = `${JSON.stringify(area)}${JSON.stringify(holes)}`;
  if (key === a.sent) return;
  a.sent = key;
  void desktop?.officePreviewPlace(area, holes).catch(() => {});
}
