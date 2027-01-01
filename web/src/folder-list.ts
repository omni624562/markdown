/**
 * 工作項目附件裡寫的資料夾：把原生端列出的內容排成一張 Markdown 表格（名稱、修改日期、大小），
 * 每一列的連結是 `omarker-entry/<第幾個>`（上一層是 `omarker-entry/up`），點了由 app/folder-list.ts 處理。
 * 這裡只有資料的處理（不碰畫面），方便測試。
 */
import { t } from "./i18n.ts";

export interface FolderEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** 檔案大小（位元組）；資料夾沒有。 */
  size: number | null;
  /** 修改時間（毫秒）；讀不到時沒有。 */
  modified: number | null;
}

export interface FolderListing {
  path: string;
  /** 可以回到的上一層；已經在附件寫的那個資料夾時沒有。 */
  parent: string | null;
  entries: FolderEntry[];
  /** 項目太多，只列了前面的。 */
  more: boolean;
  /** 伺服器看起來不在公司的網路裡，原生端沒有連線（沒有項目）。 */
  outside?: boolean;
}

/** 連結的前綴（相對路徑的樣子：不會被當成網址開到瀏覽器）。 */
export const ENTRY_HREF = "omarker-entry/";

/** 連結指到哪一項：`up` 是上一層，數字是第幾個；不是清單的連結回傳 null。 */
export function entryOf(href: string, listing: FolderListing): FolderEntry | "up" | null {
  if (!href.startsWith(ENTRY_HREF)) return null;
  const id = href.slice(ENTRY_HREF.length);
  if (id === "up") return listing.parent ? "up" : null;
  return /^\d+$/.test(id) ? (listing.entries[Number(id)] ?? null) : null;
}

/** 檔案大小：KB、MB、GB（一位小數）。 */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return t("{n} 位元組", { n: bytes });
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** 修改日期：今年的寫「月/日 時:分」，其他年份加上年。 */
export function modifiedLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === new Date(now).getFullYear() ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}/${day}`;
}

/** 檔名放進 Markdown 表格的連結文字：跳脫會被當成語法的符號。 */
export function escapeName(name: string): string {
  return name.replace(/[\\`*_{}[\]<>|~#]/g, "\\$&");
}

/** 路徑的最後一段（資料夾名稱）。 */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? path;
}

/** 把清單排成 Markdown：一行說明、一張表格；空的資料夾寫一句話。 */
export function listingMarkdown(l: FolderListing, now = Date.now()): string {
  const rows: string[] = [];
  const up = l.parent ? t("上一層（{name}）", { name: escapeName(folderName(l.parent)) }) : "";
  if (up) rows.push(`| [${up}](${ENTRY_HREF}up) | | |`);
  l.entries.forEach((e, i) => {
    const modified = e.modified === null ? "" : modifiedLabel(e.modified, now);
    const size = e.isDir ? t("資料夾") : e.size === null ? "" : fileSize(e.size);
    rows.push(`| [${escapeName(e.name)}](${ENTRY_HREF}${i}) | ${modified} | ${size} |`);
  });
  const count = l.more ? t("只列出前 {n} 個項目（資料夾裡還有更多）", { n: l.entries.length }) : t("{n} 個項目", { n: l.entries.length });
  if (!rows.length) return t("這個資料夾是空的。");
  const head = [t("名稱"), t("修改日期"), t("大小")].join(" | ");
  return [count, "", `| ${head} |`, "|---|---|---|", ...rows].join("\n");
}
