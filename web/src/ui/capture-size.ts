/**
 * 工作項目的說明、留言與 Wiki 頁面裡的圖片照截圖當時的大小顯示。
 *
 * 螢幕的縮放比例是 150% 時，截圖的像素是畫面上看到的 1.5 倍；瀏覽器把一個圖片像素當成一個 CSS 像素，
 * 再跟著螢幕放大 1.5 倍，圖就比截圖當時大（也比較糊）。這裡把寬度除以螢幕的縮放比例，一個圖片像素對一個螢幕像素。
 *
 * - 設定過寬度的圖（`![說明|600](…)`、Wiki 的 ` =600x`、TFS 網頁上調整過的）照設定的寬度；比頁面寬的照樣縮到放得下（CSS 的 max-width）。
 * - 最寬 600px（CSS 的 --capture-max）：截圖不會記錄是在哪個螢幕截的，在 175% 的螢幕截的圖拿到 100% 的螢幕看，
 *   還是會太大；限制之後和 TFS 網頁上差不多。要看細節時點圖片放大。
 * - oMarker 的「介面大小」是使用者要放大的，不扣掉。
 * - 寬度用 CSS 變數算：視窗移到另一個縮放比例不同的螢幕時跟著換。
 */

/**
 * 工作項目內文的圖片（不含大頭貼、附件的縮圖、編輯框裡的圖），與 Wiki 頁面裡放在伺服器上的圖片，
 * 編輯 Wiki 頁面時的預覽、編輯器裡的也一樣
 * （網路上的圖示、徽章不是截圖，照原本的大小）。
 */
const IMAGES =
  'img[data-wiki-edit-src], .issue-page-hero .issue-body img:is([data-wiki-src], [data-ado-src]), ' +
  '.issue-pane .ado-sec:not([data-kind="attachments"]) > .ado-sec-body img:not(.avatar-photo, .cm-editor img)';

/** 螢幕的縮放比例（不含介面大小）；比 100% 小時當成 100%，圖不放大。 */
export function screenScale(pixelRatio: number, uiScale: number): number {
  const s = pixelRatio / (uiScale > 0 ? uiScale : 1);
  return Number.isFinite(s) && s > 1 ? Math.round(s * 1000) / 1000 : 1;
}

/** `uiScale`：目前的介面大小（1 是 100%）。 */
export function initCaptureSize(uiScale: () => number): void {
  const update = () => document.documentElement.style.setProperty("--screen-scale", String(screenScale(window.devicePixelRatio, uiScale())));
  update();
  // 換螢幕、改縮放比例或介面大小時，視窗的 CSS 大小會變。
  window.addEventListener("resize", update);
  // load 不會往上傳，但捕捉階段收得到：之後才讀到的圖也算。
  document.addEventListener(
    "load",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.matches(IMAGES)) return;
      // SVG 沒有像素，本來就是 CSS 的大小。
      const vector = /^data:image\/svg/i.test(img.src) || /\.svg(?:$|[?#&])/i.test(img.dataset.wikiSrc ?? img.dataset.wikiEditSrc ?? img.dataset.adoSrc ?? img.src);
      if (img.hasAttribute("width") || img.style.width || !img.naturalWidth || !img.naturalHeight || vector) return;
      img.style.setProperty("--pixels", `${img.naturalWidth}px`);
      img.style.setProperty("--ratio", String(img.naturalWidth / img.naturalHeight));
      img.classList.add("capture-size");
    },
    true,
  );
}
