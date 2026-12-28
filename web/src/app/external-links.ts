/**
 * 會離開 oMarker、用瀏覽器開的連結後面加一個小箭頭（樣式 `a.ext-link`），點之前就看得出來。
 * oMarker 自己會開的（連線中伺服器上的工作項目、Wiki 頁面、附件、儲存庫裡的檔案）不加。
 * 內容是各處各自畫的（預覽、工作項目、Wiki、助理的回答），所以在這裡統一看：有新的連結出現就判斷一次。
 */
import { desktop } from "../desktop.ts";
import { opensInBrowser } from "../external-links.ts";
import { app } from "./context.ts";

/** 排版過的內容裡的連結（不含裡面是圖片的、檔案小方塊）。 */
const LINKS = ".markdown-body a[href]";
// 試算表的儲存格也不加：格子的寬度是照文字算的（自動調整欄寬），多一個箭頭字就被切掉。
const skip = (a: HTMLAnchorElement) => a.classList.contains("ado-file") || !!a.querySelector("img, svg, picture") || !!a.closest(".sheet-cell");

/** 桌面版才有「在 oMarker 裡開」；網頁版所有的外部網址都是開新分頁。 */
const serverBase = () => (desktop ? (app.ado?.account?.url ?? null) : null);

function mark(a: HTMLAnchorElement, base: string | null): void {
  a.classList.toggle("ext-link", !skip(a) && opensInBrowser(a.getAttribute("href") ?? "", base));
}

export function setupExternalLinkMarks(root: HTMLElement = document.body): void {
  let base = serverBase();
  const all = () => root.querySelectorAll<HTMLAnchorElement>(LINKS).forEach((a) => mark(a, base));
  all();
  new MutationObserver((records) => {
    // 連線的伺服器換了（剛連上、登出）：哪些連結在 oMarker 裡開跟著變，全部重看。
    const now = serverBase();
    if (now !== base) {
      base = now;
      all();
      return;
    }
    for (const r of records) {
      if (r.type === "attributes") {
        const a = r.target as Element;
        if (a instanceof HTMLAnchorElement && a.matches(LINKS)) mark(a, base);
        continue;
      }
      for (const n of r.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n instanceof HTMLAnchorElement && n.matches(LINKS)) mark(n, base);
        if (n.firstElementChild) n.querySelectorAll<HTMLAnchorElement>(LINKS).forEach((a) => mark(a, base));
      }
    }
  }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
}
