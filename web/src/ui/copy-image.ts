/**
 * 「複製圖片」：圖片轉成 PNG 放到剪貼簿，可以直接貼到 Word、Teams、簡報。
 * 內容裡的圖片（app/image-actions.ts）和放大檢視（ui/lightbox.ts）共用。
 */
import { t } from "../i18n.ts";
import { toast } from "./toast.ts";

/** 圖片轉成 PNG（剪貼簿只收 PNG）：先直接畫到畫布上；畫不出來（例如別的來源的圖）時重新讀一次再畫。 */
export async function imagePng(img: HTMLImageElement): Promise<Blob> {
  if (!img.complete || !img.naturalWidth) await img.decode();
  try {
    return await drawPng(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  } catch {
    const res = await fetch(img.currentSrc || img.src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (blob.type === "image/png") return blob;
    const bitmap = await createImageBitmap(blob);
    return drawPng(bitmap, bitmap.width, bitmap.height);
  }
}

function drawPng(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/png"));
}

/** 複製圖片：成功、失敗都提示。 */
export async function copyImage(img: HTMLImageElement): Promise<void> {
  try {
    // 交給剪貼簿的是還在轉換的 PNG：點了之後馬上寫入，不會因為轉換太久被當成不是使用者的動作。
    await navigator.clipboard.write([new ClipboardItem({ "image/png": imagePng(img) })]);
  } catch {
    toast(t("無法複製這張圖片。"), { tone: "error" });
    return;
  }
  toast(t("已複製圖片"), { tone: "success", duration: 1500 });
}
