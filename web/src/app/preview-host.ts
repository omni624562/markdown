/**
 * 預覽切換文件時留著整個元素（見 preview.ts 的 `PreviewHost`）：藏起來的預覽留在原位
 * （`content-visibility: hidden`，排好的版面保留著），切回來只要顯示。顯示中的那一個是 `#preview`。
 */
import type { PreviewHost } from "../preview.ts";

/** `shown`：換了顯示中的預覽元素（main.ts 改用新的元素）。 */
export function previewHost(shown: (el: HTMLElement) => void): PreviewHost {
  let current = document.getElementById("preview")!;
  return {
    create() {
      const el = document.createElement("article");
      el.className = "markdown-body preview-doc";
      // 放在目前的預覽後面；留著的元素都不動位置（搬動就要重新排版）。
      current.after(el);
      return el;
    },
    hide(el) {
      el.removeAttribute("id");
      // content-visibility: hidden 的內容不會畫出來、不能用 Tab 移進去、也不在輔助工具裡；
      // 不另外設 inert（會讓瀏覽器重新計算整份內容的樣式）。
      el.classList.add("preview-kept");
    },
    show(el) {
      el.id = "preview";
      el.classList.remove("preview-kept");
      current = el;
      shown(el);
    },
    drop(el) {
      // 顯示中的不拿掉。
      if (el !== current) el.remove();
    },
  };
}
