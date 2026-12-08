/** 放在按鈕旁邊的小卡片（例如左側捷徑的改名）的位置。 */

/** 和捷徑之間的距離、離視窗邊緣至少多遠。 */
const GAP = 10;
const EDGE = 8;

/**
 * 改名的小卡片放在捷徑的右邊，上下對齊捷徑（放不下就往上、往左移，不超出視窗）；
 * `arrow` 是指向捷徑的小箭頭離卡片上緣多遠。
 */
export function placeBeside(anchor: { top: number; right: number; height: number }, size: { width: number; height: number }, view: { width: number; height: number }): { left: number; top: number; arrow: number } {
  const left = Math.max(EDGE, Math.min(anchor.right + GAP, view.width - EDGE - size.width));
  const center = anchor.top + anchor.height / 2;
  const top = Math.max(EDGE, Math.min(center - 28, view.height - EDGE - size.height));
  return { left, top, arrow: Math.max(14, Math.min(center - top, size.height - 14)) };
}
