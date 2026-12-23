/**
 * 從 HTML 字串找出 `<a …>…</a>`：給工作項目的 @、# 連結用。
 *
 * 不用 `/<a\b([^>]*)>([\s\S]*?)<\/a>/`：少了 `</a>` 時，每個 `<a>` 都要一路找到最後，幾百 KB 的內容
 * 會讓畫面停住好幾秒。這裡一路往後找一次，沒有結尾就停。
 */
export interface Anchor {
  /** 標籤裡的屬性（`<a` 和 `>` 之間）。 */
  attrs: string;
  /** `<a>` 和 `</a>` 之間的 HTML。 */
  inner: string;
}

export function anchorsIn(html: string): Anchor[] {
  const out: Anchor[] = [];
  const open = /<a(?=[\s>/])/gi;
  const close = /<\/a>/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const start = m.index + m[0].length;
    const end = html.indexOf(">", start);
    if (end < 0) break;
    close.lastIndex = end + 1;
    const last = close.exec(html);
    if (!last) break;
    out.push({ attrs: html.slice(start, end), inner: html.slice(end + 1, last.index) });
    open.lastIndex = last.index + last[0].length;
  }
  return out;
}

/** HTML 片段的純文字（拿掉標籤，不解開 `&amp;`）；沒有 `>` 的 `<` 照原樣留著。 */
export function stripTags(html: string): string {
  return html.replace(/<[^<>]*>/g, "");
}
