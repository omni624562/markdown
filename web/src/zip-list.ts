/**
 * ZIP 壓縮檔的內容清單：原生端列出壓縮檔裡一個資料夾的項目（desktop/src/zip_view.rs），這裡決定每一項點了怎麼開、
 * 並排成和「附件資料夾清單」同一種 Markdown 表格（folder-list.ts）。只有資料的處理（不碰畫面），方便測試。
 */
import { type FolderEntry, type FolderListing, ENTRY_HREF, entryOf, escapeName, listingMarkdown } from "./folder-list.ts";
import { t } from "./i18n.ts";
import { isViewerDoc } from "./kinds.ts";
import { isImageName, isReadableFileName } from "./repo-links.ts";

export interface ZipEntry extends FolderEntry {
  /** 第幾個項目（檔案才有）：開啟、另存時用它指定。 */
  index: number | null;
}

export interface ZipListing {
  /** 壓縮檔的檔名。 */
  name: string;
  /** 列出的資料夾（用 `/` 分隔；最上層是空字串）。 */
  path: string;
  /** 上一層（最上層是空字串）；已經在最上層時是 null。 */
  parent: string | null;
  entries: ZipEntry[];
  more: boolean;
  /** 整個壓縮檔裡有幾個檔案。 */
  files: number;
  /** 沒有列出的項目數（路徑不安全或是符號連結）。 */
  skipped: number;
  /** 第幾層（壓縮檔裡的壓縮檔）。 */
  depth: number;
}

/** 開啟壓縮檔之後原生端給的編號與檔名。 */
export interface ZipOpened {
  id: string;
  name: string;
}

/** 「全部解壓縮」的結果。 */
export interface ZipExtracted {
  folder: string;
  files: number;
  failed: { path: string; reason: string }[];
  failedCount: number;
  skipped: number;
  stopped: string | null;
}

/** 文字檔超過這麼大就不直接開（和原生端 `MAX_TEXT_BYTES` 一樣；真正把關的是原生端）。 */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;
/** 壓縮檔裡的壓縮檔最多看到第幾層（和原生端 `MAX_DEPTH` 一樣）。 */
export const MAX_ZIP_DEPTH = 3;
/** 原生端回的錯誤：這個編號的壓縮檔已經不在了（開太多個時最久沒用的會被清掉）；重新開啟一次就好。 */
export const ZIP_CLOSED = "zip-closed";

/** 只做 .zip（7z、rar 照舊只能下載）。 */
export function isZipName(name: string): boolean {
  return /\.zip$/i.test(name);
}

/**
 * 清單上的一項點了怎麼開：`image` 放大檢視、`doc`（PDF、Word、Excel、PowerPoint、郵件）開成檢視分頁、
 * `text` 開成唯讀的文字分頁、`zip` 再往裡面看；`other`（執行檔、看不懂的格式）不能直接看，只能另存。
 */
export type ZipEntryKind = "folder" | "image" | "doc" | "text" | "zip" | "other";

export function zipEntryKind(e: { name: string; isDir: boolean }): ZipEntryKind {
  if (e.isDir) return "folder";
  if (isImageName(e.name)) return "image";
  if (isViewerDoc(e.name)) return "doc";
  if (isZipName(e.name)) return "zip";
  return isReadableFileName(e.name) ? "text" : "other";
}

/** 路徑的每一層：`截圖/原圖` → `[{ name: "截圖", path: "截圖" }, { name: "原圖", path: "截圖/原圖" }]`。 */
export function zipCrumbs(dir: string): { name: string; path: string }[] {
  const parts = dir.split("/").filter(Boolean);
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join("/") }));
}

/**
 * 換成附件資料夾清單的樣子（共用它的表格與圖示）：上一層是最上層（空字串）時改寫成壓縮檔的檔名，
 * 「上一層（測試報告.zip）」才寫得出來、也才認得出那一列。
 */
export function asFolderListing(l: ZipListing): FolderListing {
  return { ...l, parent: l.parent === null ? null : l.parent || l.name };
}

/** 清單上的連結指到哪一項：`up` 是上一層（最上層沒有），其他是第幾個；不是清單的連結回傳 null。 */
export function zipEntryOf(href: string, l: ZipListing): ZipEntry | "up" | null {
  if (href === `${ENTRY_HREF}up`) return l.parent === null ? null : "up";
  const hit = entryOf(href, l);
  return hit === "up" ? null : (hit as ZipEntry | null);
}

/** 把清單排成 Markdown（和附件資料夾清單同一種表格）；空的壓縮檔、沒有列出的項目各寫一句話。 */
export function zipListingMarkdown(l: ZipListing, now = Date.now()): string {
  const body = !l.entries.length && l.parent === null ? t("這個壓縮檔是空的。") : listingMarkdown(asFolderListing(l), now);
  const skipped = l.skipped ? t("另外有 {n} 個項目沒有列出（路徑不安全，或是符號連結）。", { n: l.skipped }) : "";
  return skipped ? `${body}\n\n${skipped}` : body;
}

/** 「全部解壓縮」完成後的說明：解到哪裡、幾個檔案，以及沒解出來的原因。 */
export function extractedMessage(r: ZipExtracted): string {
  const parts = [t("已解壓縮 {n} 個檔案到 {folder}", { n: r.files, folder: r.folder })];
  if (r.stopped) parts.push(t("中途停下來了：{reason}", { reason: r.stopped }));
  if (r.failedCount) {
    const first = r.failed[0];
    parts.push(
      first
        ? t("有 {n} 個檔案沒有解出來（例如「{path}」：{reason}）", { n: r.failedCount, path: first.path, reason: first.reason })
        : t("有 {n} 個檔案沒有解出來", { n: r.failedCount }),
    );
  }
  if (r.skipped) parts.push(t("{n} 個項目的路徑不安全或是符號連結，沒有解", { n: r.skipped }));
  return parts.join(t("；"));
}

/** 讀不到壓縮檔時顯示的 Markdown（訊息裡的符號不當成語法）。 */
export function zipErrorMarkdown(message: string): string {
  const title = t("沒辦法顯示這個壓縮檔的內容");
  return `**${title}**\n\n${escapeName(message)}`;
}
