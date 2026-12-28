/**
 * 連結點了會不會離開 oMarker、用瀏覽器開（畫面上的記號在 app/external-links.ts）。
 */
import { attachmentLink } from "./attachments.ts";
import { parseRemoteLink } from "./remote-links.ts";
import { parseImageLink, parseRepoFileLink, parseViewerLink, parseZipLink } from "./repo-links.ts";

/**
 * 點了會用瀏覽器開嗎：網址是 http(s)，而且不是 oMarker 自己會開的那幾種
 * （連線中伺服器上的工作項目、Wiki 頁面、附件、儲存庫裡看得了的檔案）。
 * `base` 是連線中的 Azure DevOps 伺服器；沒有連線（或網頁版）時是 null，所有外部網址都用瀏覽器開。
 */
export function opensInBrowser(href: string, base: string | null): boolean {
  if (!/^https?:\/\//i.test(href)) return false;
  if (!base) return true;
  return !(
    parseRemoteLink(href, base) ||
    parseImageLink(href, base) ||
    parseZipLink(href, base) ||
    parseViewerLink(href, base) ||
    parseRepoFileLink(href, base) ||
    attachmentLink(href, base)
  );
}
