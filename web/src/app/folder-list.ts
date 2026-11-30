/**
 * 工作項目附件裡寫的資料夾路徑（例如「測試報告放在 \\伺服器\共用\…」）：附件的分頁直接列出那個資料夾的檔案，
 * 點資料夾往裡面走（開成「資料夾」分頁），點檔案就開啟（PDF、Word、Excel、PowerPoint、郵件、圖片在分頁裡看，
 * 文字檔照一般的文件開啟）。路徑由原生端自己從附件讀出來（見 desktop/src/ado/browse.rs），前端不能指定別的位置。
 */
import { desktop } from "../desktop.ts";
import { type FolderEntry, type FolderListing, ENTRY_HREF, entryOf, folderName, listingMarkdown } from "../folder-list.ts";
import { t } from "../i18n.ts";
import { isImageName, isPdfName, officeKind } from "../kinds.ts";
import { icon } from "../ui/icons.ts";
import type { IssueSource } from "../ui/issue-view.ts";
import { toast } from "../ui/toast.ts";
import { showIssue } from "./ado-files.ts";
import { reportError } from "./git-actions.ts";
import { openPath } from "./workspace-ui.ts";

/** 附件分頁用的：讀出附件裡寫的資料夾、排成 Markdown，並處理清單上的連結。 */
export interface FolderSection {
  /** 接在附件內容後面的 Markdown；附件裡沒有路徑時是空字串，讀不到資料夾時是一句說明。 */
  load(): Promise<string>;
  link(href: string): boolean;
  decorate(body: HTMLElement): void;
}

function entryIcon(e: FolderEntry): string {
  if (e.isDir) return "folder";
  if (isImageName(e.name)) return "image";
  if (officeKind(e.name) === "mail") return "mail";
  return isPdfName(e.name) || officeKind(e.name) ? "file-text" : "file";
}

/** 點了清單上的一項：資料夾往裡面走，檔案開啟（先告訴原生端這是使用者開過的檔案，重開程式後分頁還開得回來）。 */
function open(target: FolderEntry | "up", listing: FolderListing): void {
  if (target === "up") {
    if (listing.parent) showFolder(listing.parent);
    return;
  }
  if (target.isDir) {
    showFolder(target.path);
    return;
  }
  void desktop!
    .adoBrowseOpened(target.path)
    .then(() => openPath(target.path))
    .catch(reportError);
}

/** 清單上的連結前面加圖示，表格標上樣式用的類別。 */
function decorate(body: HTMLElement, listing: FolderListing | null): void {
  if (!listing) return;
  for (const a of body.querySelectorAll<HTMLAnchorElement>(`a[href^="${ENTRY_HREF}"]`)) {
    const target = entryOf(a.getAttribute("href") ?? "", listing);
    if (!target || a.querySelector(".icon")) continue;
    a.classList.add("folder-entry");
    a.prepend(icon(target === "up" ? "arrow-up" : entryIcon(target)));
    a.closest("table")?.classList.add("folder-list");
  }
}

function section(read: () => Promise<FolderListing | null>): FolderSection {
  let listing: FolderListing | null = null;
  return {
    load: async () => {
      listing = null;
      try {
        listing = await read();
      } catch (e) {
        return t("讀不到附件裡寫的資料夾：{error}", { error: e instanceof Error ? e.message : String(e) });
      }
      const heading = t("資料夾的內容");
      return listing ? `**${heading}** · ${listingMarkdown(listing)}` : "";
    },
    link: (href) => {
      const target = listing ? entryOf(href, listing) : null;
      if (!target || !listing) return false;
      open(target, listing);
      return true;
    },
    decorate: (body) => decorate(body, listing),
  };
}

/** 附件的內容是資料夾路徑時列出那個資料夾（給附件的分頁用）。 */
export function attachmentFolder(url: string): FolderSection {
  return section(() => desktop!.adoAttachmentFolder(url));
}

/** 在分頁裡列出附件寫的資料夾底下的子資料夾。 */
export function showFolder(path: string): void {
  if (!desktop) return;
  const s = section(() => desktop!.adoBrowseFolder(path));
  const source: IssueSource = {
    key: `folder:${path}`,
    origin: { kind: "repo", icon: "folder-open", text: t("資料夾") },
    label: path,
    title: folderName(path),
    webUrl: "",
    fileName: `${folderName(path)}.md`,
    load: s.load,
    insertLink: () => toast(t("資料夾不能插入成連結。")),
    link: s.link,
    decorate: s.decorate,
  };
  void showIssue(source).catch(reportError);
}
