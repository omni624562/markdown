/**
 * Excel 檔內建檢視的縮放：看著工作表時，Ctrl+=、Ctrl+-、Ctrl+0（和調整編輯區字級同一組快速鍵）改成縮放表格。
 * 這裡只找出看得到的工作表並通知它（office-view 處理），不用載入 office-view。
 */
import { SHEET_ZOOMS } from "../settings.ts";

/** 縮放事件：`detail` 是 1（放大）、-1（縮小）或 0（恢復 100%）。 */
export const SHEET_ZOOM_EVENT = "sheet-zoom";

/** 有看得到的工作表時縮放它並回傳 true；沒有時回傳 false（快速鍵照常調整編輯區字級）。 */
export function zoomVisibleSheet(step: -1 | 0 | 1): boolean {
  const sheet = [...document.querySelectorAll<HTMLElement>(".office-view .office-sheet")].find((e) => !e.hidden && e.getClientRects().length > 0);
  if (!sheet) return false;
  sheet.dispatchEvent(new CustomEvent(SHEET_ZOOM_EVENT, { detail: step }));
  return true;
}

/** 下一個縮放級距（到頭了就不變）；`step` 是 0 時回到 100%。 */
export function nextZoom(current: number, step: -1 | 0 | 1): number {
  if (step === 0) return 100;
  const list: readonly number[] = SHEET_ZOOMS;
  if (step > 0) return list.find((z) => z > current) ?? list[list.length - 1];
  return [...list].reverse().find((z) => z < current) ?? list[0];
}

/** 存檔事件：看著可以編輯的工作表時，Ctrl+S 存回活頁簿（office-view 的 sheet-edit 處理）。 */
export const SHEET_SAVE_EVENT = "sheet-save";

/** 有看得到、可以編輯的工作表時存它並回傳 true；沒有時回傳 false（Ctrl+S 照常存目前的文件）。 */
export function saveVisibleSheet(): boolean {
  // 正在修改的 Word 文件（app/doc-edit.ts）也一樣。
  const sheet = [...document.querySelectorAll<HTMLElement>(".office-view :is(.office-sheet, .doc-editor)[data-editable]")].find((e) => !e.hidden && e.getClientRects().length > 0);
  if (!sheet) return false;
  sheet.dispatchEvent(new CustomEvent(SHEET_SAVE_EVENT));
  return true;
}
