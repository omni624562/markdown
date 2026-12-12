/**
 * .docx 是 zip 壓縮檔。惡意的檔案可以只有幾 MB、解壓縮後卻有好幾 GB（zip 炸彈），
 * 匯入時把記憶體用光讓程式當掉。解壓縮之前先讀 zip 的目錄，加總每個檔案解壓縮後的大小。
 */

import { t } from "./i18n.ts";

/** zip 目錄中所有檔案解壓縮後的總大小；不是有效的 zip 時回傳 null。 */
export function zipUncompressedSize(data: ArrayBuffer): number | null {
  const view = new DataView(data);
  // 檔尾的「中央目錄結尾」記錄（End of Central Directory），後面最多接 65535 位元組的註解。
  const min = Math.max(0, data.byteLength - 22 - 0xffff);
  let eocd = -1;
  for (let i = data.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > data.byteLength || view.getUint32(p, true) !== 0x02014b50) return null;
    let size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    // ZIP64：真正的大小在額外欄位裡；保守起見當成超過上限。
    if (size === 0xffffffff) size = Number.MAX_SAFE_INTEGER;
    total += size;
    p += 46 + nameLen + extraLen + commentLen;
  }
  return total;
}

/** 讀不到內容的原因：加密、權限保護（敏感度標籤），或舊版格式。 */
export function protectedMessage(): string {
  return t("這個檔案有加密或權限保護（例如公司的敏感度標籤），或是舊版的 Office 格式（.doc、.xls、.ppt），oMarker 內建的檢視讀不到內容");
}

/**
 * 不是 zip、而是 OLE 複合文件（開頭 D0 CF 11 E0 A1 B1 1A E1）：加密或套用了權限保護、敏感度標籤的 Office 檔，
 * 或是舊版的 .doc、.xls、.ppt（副檔名被改成新版的）。
 */
export function isCompoundFile(data: ArrayBuffer): boolean {
  if (data.byteLength < 8) return false;
  const b = new Uint8Array(data, 0, 8);
  return [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => b[i] === v);
}
