/**
 * Excel 內建檢視的左右捲軸放在頁籤列的右邊（和 Excel 一樣）：表格本身不顯示左右捲軸，
 * 頁籤列右邊放一條一樣比例的捲軸，兩邊的捲動位置互相同步。
 */

/** 在 `bar`（頁籤列）最後加上捲軸，控制 `view`（表格的捲動區）的左右捲動。 */
export function setupSheetHScroll(view: HTMLElement, bar: HTMLElement): void {
  // 只有觸控（手機、平板）時表格照樣用手指左右滑，不換位置。
  if (!matchMedia("(any-pointer: fine)").matches) return;
  const track = document.createElement("div");
  track.className = "office-sheet-hscroll";
  // 只是表格捲軸的替身：鍵盤、螢幕閱讀器用表格本身捲動。
  track.setAttribute("aria-hidden", "true");
  track.tabIndex = -1;
  const inner = document.createElement("div");
  track.append(inner);
  bar.append(track);
  view.classList.add("hscroll-outside");

  const max = (el: HTMLElement) => Math.max(0, el.scrollWidth - el.clientWidth);
  // 照比例對到另一邊；差不到 1 像素就不動（兩邊互相觸發 scroll 時會停下來）。
  const follow = (from: HTMLElement, to: HTMLElement) => {
    const range = max(from);
    const left = range ? (from.scrollLeft / range) * max(to) : 0;
    if (Math.abs(to.scrollLeft - left) >= 1) to.scrollLeft = left;
  };
  const size = () => {
    // 捲軸的拉桿和表格看得到的比例一樣長。
    const ratio = view.clientWidth ? view.scrollWidth / view.clientWidth : 1;
    inner.style.width = `${Math.round(track.clientWidth * ratio)}px`;
    track.classList.toggle("idle", ratio <= 1.001);
    follow(view, track);
  };
  // 拖著捲軸時表格不反過來調整捲軸（凍結時表格一次捲一整欄，會把拉桿拉回去）；放開後再對齊。
  let dragging = false;
  track.addEventListener("pointerdown", () => (dragging = true));
  window.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    follow(view, track);
  });
  view.addEventListener("scroll", () => !dragging && follow(view, track), { passive: true });
  track.addEventListener(
    "scroll",
    () => {
      const range = max(track);
      const left = snapLeft(view, range ? (track.scrollLeft / range) * max(view) : 0);
      if (Math.abs(view.scrollLeft - left) >= 1) view.scrollLeft = left;
    },
    { passive: true },
  );
  // 表格本身沒有左右捲軸（overflow-x: hidden）：觸控板左右滑、Shift+滾輪照樣左右捲動。
  view.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) return;
      const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
      if (!dx || (!e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY))) return;
      e.preventDefault();
      const step = dx * (e.deltaMode === 1 ? 16 : 1);
      // 凍結時至少捲一整欄（往捲動的方向），不然一點點的捲動會被拉回原本的欄。
      view.scrollLeft = snapLeft(view, view.scrollLeft + step, Math.sign(step));
    },
    { passive: false },
  );
  const observer = new ResizeObserver(size);
  observer.observe(view);
  observer.observe(track);
  // 換工作表、縮放、調整欄寬時表格的寬度會變。
  new MutationObserver(() => {
    const table = view.querySelector("table");
    if (table) observer.observe(table);
    size();
  }).observe(view, { childList: true });
  const table = view.querySelector("table");
  if (table) observer.observe(table);
  size();
}

/**
 * 凍結窗格時捲到最近的一欄的開頭（和 Excel 一樣一次一整欄，不會有半欄藏在凍結的欄後面）。
 * `direction` 是捲動的方向：至少往那邊捲一欄。
 */
function snapLeft(view: HTMLElement, left: number, direction = 0): number {
  if (!view.classList.contains("freeze-snap-x")) return left;
  const pad = parseFloat(getComputedStyle(view).scrollPaddingLeft) || 0;
  const origin = view.getBoundingClientRect().left + view.clientLeft - view.scrollLeft + pad;
  const now = view.scrollLeft;
  const stops = [0, ...[...view.querySelectorAll<HTMLElement>("table.sheet-grid thead th:not(:first-child):not(.frozen-col)")].map((th) => th.getBoundingClientRect().left - origin)].filter(
    (at) => at >= 0 && (direction > 0 ? at > now + 1 : direction < 0 ? at < now - 1 : true),
  );
  if (!stops.length) return direction > 0 ? view.scrollWidth : direction < 0 ? 0 : left;
  return stops.reduce((best, at) => (Math.abs(at - left) < Math.abs(best - left) ? at : best));
}
