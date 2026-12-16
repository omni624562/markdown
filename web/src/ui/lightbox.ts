/**
 * 點圖片放大檢視：圖片縮放到畫面大小；點圖片切換成原始大小（可以捲動），
 * 點旁邊或按 Esc 關閉。即時預覽中可以按「編輯原始碼」回到圖片的 Markdown。
 *
 * 同一處有好幾張圖（郵件的圖片附件、文件裡的圖片、工作項目裡連到圖片的連結）時是一組：
 * 左右兩邊的按鈕或鍵盤 ←／→ 換上一張、下一張（頭尾相接），下面寫「第幾張／共幾張」與檔名，
 * 再下面一排縮圖，點了直接跳到那一張。只有一張時這些都不出現。
 * 下方的「複製圖片」把目前這一張以 PNG 放到剪貼簿。
 */
import { t } from "../i18n.ts";
import { copyImage } from "./copy-image.ts";
import { icon } from "./icons.ts";

/** 一組裡的一張圖：已經有網址的直接給；要另外讀的（伺服器上的附件）給函式，換到那一張才讀。 */
export interface LightboxItem {
  name: string;
  src: string | (() => Promise<string>);
  editSource?: () => void;
}

let el: HTMLDialogElement | null = null;

export function openLightbox(src: string, alt: string, editSource?: () => void): void {
  openGallery([{ name: alt, src, editSource }], 0);
}

/** 第 `index` 張往前（-1）或往後（+1）是哪一張；頭尾相接。 */
export function stepIndex(index: number, delta: number, count: number): number {
  return count > 0 ? (((index + delta) % count) + count) % count : 0;
}

export function openGallery(items: readonly LightboxItem[], start: number): void {
  if (!items.length) return;
  el?.remove();
  const many = items.length > 1;
  const dialog = document.createElement("dialog");
  dialog.className = "lightbox";
  dialog.classList.toggle("gallery", many);
  const img = document.createElement("img");
  img.title = t("按一下切換原始大小");
  const status = document.createElement("p");
  status.className = "lightbox-status";
  status.setAttribute("role", "status");
  const bar = document.createElement("div");
  bar.className = "lightbox-bar";
  const count = document.createElement("span");
  count.className = "lightbox-count";
  const caption = document.createElement("span");
  caption.className = "lightbox-name";
  const edit = document.createElement("button");
  edit.type = "button";
  edit.textContent = t("編輯原始碼");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "lightbox-copy";
  copy.append(icon("copy"), t("複製圖片"));
  copy.addEventListener("click", () => void copyImage(img));
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = t("關閉");
  close.addEventListener("click", () => dialog.close());
  bar.append(...(many ? [count] : []), caption, copy, edit, close);

  /** 讀好的圖（要另外讀的只讀一次）。 */
  const loaded = new Map<number, string>();
  const thumbs: HTMLButtonElement[] = [];
  let index = stepIndex(start, 0, items.length);
  /** 換得很快時，晚到的那一張不要蓋掉現在這一張。 */
  let turn = 0;

  const fill = (i: number, src: string) => {
    loaded.set(i, src);
    const thumb = thumbs[i];
    if (thumb && !thumb.querySelector("img")) {
      const small = document.createElement("img");
      small.src = src;
      small.alt = "";
      thumb.replaceChildren(small);
    }
  };
  const show = (i: number) => {
    index = stepIndex(i, 0, items.length);
    const item = items[index]!;
    const mine = ++turn;
    dialog.classList.remove("actual-size");
    dialog.setAttribute("aria-label", item.name ? t("圖片：{name}", { name: item.name }) : t("圖片"));
    count.textContent = t("{n} / {total}", { n: index + 1, total: items.length });
    caption.textContent = item.name;
    caption.title = item.name;
    edit.hidden = !item.editSource;
    img.alt = item.name;
    thumbs.forEach((b, n) => {
      b.setAttribute("aria-current", n === index ? "true" : "false");
      if (n === index) b.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    const ready = (src: string) => {
      fill(index, src);
      if (mine !== turn) return;
      status.hidden = true;
      img.hidden = false;
      copy.disabled = false;
      img.src = src;
    };
    const have = loaded.get(index) ?? (typeof item.src === "string" ? item.src : null);
    if (have !== null) return ready(have);
    img.hidden = true;
    copy.disabled = true;
    status.hidden = false;
    status.textContent = t("讀取中…");
    const at = index;
    void (item.src as () => Promise<string>)().then(
      (src) => {
        fill(at, src);
        if (mine === turn) ready(src);
      },
      (e: unknown) => {
        if (mine !== turn) return;
        const reason = e instanceof Error ? e.message : String(e);
        status.textContent = t("無法讀取這張圖片：{reason}", { reason });
      },
    );
  };
  const step = (delta: number) => show(index + delta);

  edit.addEventListener("click", () => {
    const run = items[index]?.editSource;
    dialog.close();
    run?.();
  });
  dialog.append(img, status, bar);
  if (many) {
    const nav = (delta: number, label: string, name: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `lightbox-nav lightbox-${name}`;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.append(icon(delta < 0 ? "chevron-left" : "chevron-right"));
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        step(delta);
      });
      return b;
    };
    const strip = document.createElement("div");
    strip.className = "lightbox-thumbs";
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", t("這一組的圖片"));
    items.forEach((item, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lightbox-thumb";
      const label = t("第 {n} 張：{name}", { n: i + 1, name: item.name });
      b.title = label;
      b.setAttribute("aria-label", label);
      // 還沒讀的先寫第幾張，讀到了換成縮圖。
      b.textContent = String(i + 1);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        show(i);
      });
      thumbs.push(b);
      strip.append(b);
      if (typeof item.src === "string") fill(i, item.src);
    });
    dialog.append(nav(-1, t("上一張（←）"), "prev"), nav(1, t("下一張（→）"), "next"), strip);
    dialog.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const delta = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (!delta) return;
      e.preventDefault();
      step(delta);
    });
  }
  img.addEventListener("click", (e) => {
    e.stopPropagation();
    dialog.classList.toggle("actual-size");
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (el === dialog) el = null;
  });
  document.body.append(dialog);
  el = dialog;
  dialog.showModal();
  show(index);
  close.focus();
}

/**
 * 點了 `root` 裡的一張圖：`root` 裡看得到的圖（不是連結裡的、沒被擋下的遠端圖片）是一組，從點的那一張開始。
 */
export function openImageGallery(root: ParentNode, clicked: HTMLImageElement): void {
  const images = [...root.querySelectorAll<HTMLImageElement>("img")].filter(
    (i) => i === clicked || (!i.closest("a[href]") && !i.classList.contains("remote-blocked") && !!(i.currentSrc || i.src) && i.naturalWidth > 0),
  );
  openGallery(
    images.map((i) => ({ name: i.alt, src: i.currentSrc || i.src })),
    Math.max(0, images.indexOf(clicked)),
  );
}
