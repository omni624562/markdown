/**
 * 內容裡的圖片（預覽、工作項目、Wiki 頁面、儲存庫的檔案）：滑鼠移到圖片上，右上角出現「複製圖片」與「放大檢視」；
 * 右鍵有同樣的項目（右鍵只是捷徑）。複製成 PNG，可以直接貼到 Word、Teams、簡報。
 * 放大檢視（ui/lightbox.ts）的下方也有「複製圖片」。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { openImageGallery } from "../ui/lightbox.ts";
import { copyImage } from "../ui/copy-image.ts";
import { floatingMenu } from "./activity-bar.ts";

/** 有圖片工具的內容區（其他地方的圖片，例如頭像、圖示、縮圖，不出現）。 */
const SCOPE = "#preview, .issue-pane .issue-body";
/** 比這個小的圖（行內的小圖示）不出現工具，免得蓋住圖本身。 */
const MIN_SIZE = 48;

/** 讀好、看得到的圖（沒被擋下的遠端圖片、不是還在讀的）。 */
function usable(img: HTMLImageElement): boolean {
  return !img.classList.contains("remote-blocked") && !!(img.currentSrc || img.src) && img.naturalWidth > 0;
}

function zoom(img: HTMLImageElement): void {
  const root = img.closest<HTMLElement>(SCOPE);
  if (root) openImageGallery(root, img);
}

function entries(img: HTMLImageElement) {
  return [
    { label: t("複製圖片"), icon: "copy", run: () => void copyImage(img) },
    { label: t("放大檢視"), icon: "zoom-in", run: () => zoom(img) },
  ];
}

/** 內容區裡、有圖片工具的圖。 */
function contentImage(target: EventTarget | null): HTMLImageElement | null {
  if (!(target instanceof HTMLImageElement) || !target.closest(SCOPE)) return null;
  // 整個分頁就是一張圖、PDF、Office 文件：有自己的工具列。
  if (target.closest(".image-view, .pdf-view, .office-excel, .office-previewing, button")) return null;
  return usable(target) ? target : null;
}

export function initImageActions(): void {
  const tools = document.createElement("div");
  tools.className = "image-tools";
  tools.hidden = true;
  let current: HTMLImageElement | null = null;
  const button = (label: string, name: string, run: (img: HTMLImageElement) => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "image-tool";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(name));
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const img = current;
      // 開了放大檢視或選單之後不留在畫面上。
      if (name !== "copy") hide();
      if (img) run(img);
    });
    return b;
  };
  tools.append(button(t("複製圖片"), "copy", (img) => void copyImage(img)), button(t("放大檢視"), "zoom-in", zoom));
  document.body.append(tools);

  const hide = () => {
    tools.hidden = true;
    current = null;
  };
  const place = (img: HTMLImageElement) => {
    const r = img.getBoundingClientRect();
    if (r.width < MIN_SIZE || r.height < MIN_SIZE) return hide();
    current = img;
    tools.hidden = false;
    // 圖片的右上角（捲到一半時跟著看得到的部分往下）。
    const top = Math.max(r.top, img.closest(SCOPE)?.parentElement?.getBoundingClientRect().top ?? 0) + 6;
    tools.style.top = `${Math.min(top, r.bottom - tools.offsetHeight - 6)}px`;
    tools.style.left = `${r.right - tools.offsetWidth - 6}px`;
  };
  // pointermove（不是 pointerover）：捲動之後滑鼠不動、再動一下就回來。
  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch" || tools.contains(e.target as Node)) return;
      const img = contentImage(e.target);
      if (img) {
        if (img !== current || tools.hidden) place(img);
      } else if (current) hide();
    },
    { passive: true },
  );
  document.addEventListener("scroll", () => current && hide(), { capture: true, passive: true });
  window.addEventListener("blur", hide);
  // 點了圖片（放大檢視）或其他地方：收起來。
  document.addEventListener("pointerdown", (e) => !tools.contains(e.target as Node) && current && hide(), true);
  window.addEventListener("resize", hide);

  // 右鍵：同樣的項目。
  let menuFor: HTMLImageElement | null = null;
  const menu = floatingMenu("image-menu-anchor", () => (menuFor ? entries(menuFor) : []));
  document.addEventListener("contextmenu", (e) => {
    const img = contentImage(e.target);
    if (!img) return;
    e.preventDefault();
    menuFor = img;
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    // Linux 按下右鍵就觸發 contextmenu：等放開再開，免得放開時被當成點在選單外。
    if (e.buttons & 2) window.addEventListener("pointerup", () => setTimeout(() => menu.open(at)), { once: true });
    else setTimeout(() => menu.open(at));
  });

  // 工作項目、Wiki 頁面裡的圖：點一下放大（和預覽一樣）；連結裡的圖照連結處理。
  document.addEventListener("click", (e) => {
    const img = contentImage(e.target);
    if (!img || !img.closest(".issue-body") || img.closest("a[href]")) return;
    zoom(img);
  });
}
