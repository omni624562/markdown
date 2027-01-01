/**
 * 工作項目附件裡寫的資料夾路徑（例如「測試報告放在 \\伺服器\共用\…」）：附件的分頁直接列出那個資料夾的檔案，
 * 點資料夾往裡面走（開成「資料夾」分頁），點檔案就開啟（PDF、Word、Excel、PowerPoint、郵件、圖片在分頁裡看，
 * 文字檔照一般的文件開啟）。路徑由原生端自己從附件讀出來（見 desktop/src/ado/browse.rs），前端不能指定別的位置。
 */
import { desktop } from "../desktop.ts";
import { type FolderEntry, type FolderListing, ENTRY_HREF, entryOf, folderName, listingMarkdown } from "../folder-list.ts";
import { t } from "../i18n.ts";
import { isImageName, isPdfName, officeKind } from "../kinds.ts";
import { isZipName } from "../zip-list.ts";
import { icon } from "../ui/icons.ts";
import type { IssueSource } from "../ui/issue-view.ts";
import { toast } from "../ui/toast.ts";
import { showIssue } from "./ado-files.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";
import { issueView } from "./wiki-edit.ts";
import { openPath } from "./workspace-ui.ts";

/** 附件分頁用的：讀出附件裡寫的資料夾、排成 Markdown，並處理清單上的連結。 */
export interface FolderSection {
  /** 接在附件內容後面的 Markdown；附件裡沒有路徑時是空字串，讀不到資料夾時是一句說明。 */
  load(): Promise<string>;
  link(href: string): boolean;
  decorate(body: HTMLElement): void;
}

export function entryIcon(e: FolderEntry): string {
  if (e.isDir) return "folder";
  if (isImageName(e.name)) return "image";
  if (officeKind(e.name) === "mail") return "mail";
  if (isZipName(e.name)) return "file-archive";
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

/**
 * 清單上的連結前面加圖示，表格標上樣式用的類別（壓縮檔的內容清單 app/zip-view.ts 也用這一套）。
 * `actions`：小小的動作連結（「重試」「在檔案總管開啟」…）與各自的圖示。
 */
export function decorateEntries(body: HTMLElement, listing: FolderListing | null, actions: Record<string, string>): void {
  for (const a of body.querySelectorAll<HTMLAnchorElement>(`a[href^="${ENTRY_HREF}"]`)) {
    const href = a.getAttribute("href") ?? "";
    if (a.querySelector(".icon")) continue;
    if (actions[href]) {
      a.classList.add("folder-action");
      a.prepend(icon(actions[href]));
      continue;
    }
    const target = listing ? entryOf(href, listing) : null;
    if (!target) continue;
    a.classList.add("folder-entry");
    a.prepend(icon(target === "up" ? "arrow-up" : entryIcon(target)));
    a.closest("table")?.classList.add("folder-list");
  }
}

function decorate(body: HTMLElement, listing: FolderListing | null): void {
  decorateEntries(body, listing, { [RETRY]: "refresh-cw", [EXPLORER]: "folder-open" });
}

const RETRY = `${ENTRY_HREF}retry`;
const EXPLORER = `${ENTRY_HREF}explorer`;

/**
 * 一個資料夾的清單：先回傳「讀取中…」（網路磁碟慢或連不上時不讓整個分頁等），讀到之後請分頁重畫。
 * `folder`：要列哪個資料夾（附件要先問原生端附件裡寫的路徑；沒有路徑時是 null）。`shown`：這個分頁還開在畫面上。
 */
function section(key: string, folder: () => Promise<string | null>): FolderSection {
  let path: string | null = null;
  let state: { listing: FolderListing } | { error: string } | null = null;
  /** 正在讀哪個資料夾（同一個不重複讀）。 */
  let reading: string | null = null;
  const refresh = () => {
    if (app.issueKey === key) void issueView.reload();
  };
  const read = (dir: string) => {
    if (reading === dir) return;
    reading = dir;
    void desktop!
      .adoBrowseFolder(dir)
      .then((listing) => (state = { listing }))
      .catch((e: unknown) => (state = { error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        reading = null;
        if (path === dir) refresh();
      });
  };
  const actions = (retry: boolean) => {
    const [again, open] = [t("重試"), t("在檔案總管開啟")];
    return retry ? `[${again}](${RETRY}) · [${open}](${EXPLORER})` : `[${open}](${EXPLORER})`;
  };
  return {
    load: async () => {
      const dir = await folder();
      if (dir !== path) state = null;
      path = dir;
      if (!dir) return "";
      const heading = t("資料夾的內容");
      if (!state) {
        read(dir);
        const loading = t("讀取中…");
        return `**${heading}** · ${loading} ${actions(false)}`;
      }
      if ("error" in state) {
        const failed = t("讀不到這個資料夾：{error}", { error: state.error });
        return `**${heading}** · ${failed}\n\n${actions(true)}`;
      }
      if (state.listing.outside) {
        // 沒有「重試」：再試也一樣。確定是公司的資料夾時，可以自己在檔案總管開啟。
        const skipped = t("這台伺服器看起來不在公司的網路裡，所以沒有自動連線。確定是公司的資料夾時，請在檔案總管開啟。");
        return `**${heading}** · ${skipped}\n\n${actions(false)}`;
      }
      return `**${heading}** · ${listingMarkdown(state.listing)}\n\n${actions(false)}`;
    },
    link: (href) => {
      if (href === RETRY) {
        state = null;
        refresh();
        return true;
      }
      if (href === EXPLORER) {
        if (path) void desktop!.adoBrowseReveal(path).catch(reportError);
        return true;
      }
      const listing = state && "listing" in state ? state.listing : null;
      const target = listing ? entryOf(href, listing) : null;
      if (!target || !listing) return false;
      open(target, listing);
      return true;
    },
    decorate: (body) => decorate(body, state && "listing" in state ? state.listing : null),
  };
}

/** 附件的內容是資料夾路徑時列出那個資料夾（給附件的分頁用；`key` 是那個分頁的識別）。 */
export function attachmentFolder(key: string, url: string): FolderSection {
  // 附件裡寫的路徑只問一次（原生端自己從附件讀出來）；問不到（例如離線）時當成沒有路徑，附件的內容照樣顯示。
  let asked: Promise<string | null> | null = null;
  return section(key, () => (asked ??= desktop!.adoAttachmentFolder(url).catch(() => null)));
}

/** 在分頁裡列出附件寫的資料夾底下的子資料夾。 */
export function showFolder(path: string): void {
  if (!desktop) return;
  const key = `folder:${path}`;
  const s = section(key, async () => path);
  const source: IssueSource = {
    key,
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
