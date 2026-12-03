/**
 * 點一下 ZIP 壓縮檔：開一個分頁列出裡面有哪些檔案（和附件資料夾清單同一種畫面，見 app/folder-list.ts），
 * 資料夾可以點進去、上方的路徑可以往回走；點檔案照類型用現有的方式檢視——圖片放大（同一層的圖片是一組）、
 * PDF 與 Office 文件、郵件開成檢視分頁、文字開成唯讀分頁、壓縮檔裡的壓縮檔再往裡面看（最多 3 層）。
 * 其他類型（執行檔、看不懂的格式）不能直接看，只能「另存到電腦…」。清單上另外有「全部解壓縮到資料夾…」。
 *
 * 壓縮檔是別人給的檔案：讀取、解壓縮與所有安全檢查都在原生端（desktop/src/zip_read.rs、zip_view.rs），
 * 這裡只用「編號＋第幾個項目」指定。解出來的檔案只在 oMarker 裡看，不會交給系統預設的程式；
 * 內容也不會送給 AI（這些分頁不是 `viewedFile` 認得的本機檔案，見 item-tabs.ts 與 app/assistant.ts）。
 */
import { attachmentLink } from "../attachments.ts";
import { desktop } from "../desktop.ts";
import { ENTRY_HREF } from "../folder-list.ts";
import { t } from "../i18n.ts";
import { isPdfName } from "../kinds.ts";
import { basename, dirname, folderLabel } from "../paths.ts";
import { fenceLanguage, isMarkdownName } from "../repo-links.ts";
import { icon } from "../ui/icons.ts";
import type { IssueSource } from "../ui/issue-view.ts";
import type { LightboxItem } from "../ui/lightbox.ts";
import { toast } from "../ui/toast.ts";
import {
  type ZipEntry,
  type ZipListing,
  type ZipOpened,
  MAX_TEXT_BYTES,
  MAX_ZIP_DEPTH,
  ZIP_CLOSED,
  asFolderListing,
  extractedMessage,
  zipEntryOf,
  zipCrumbs,
  zipEntryKind,
  zipErrorMarkdown,
  zipListingMarkdown,
} from "../zip-list.ts";
import { app } from "./context.ts";
import { decorateEntries } from "./folder-list.ts";
import { reportError } from "./git-actions.ts";
import { openItem } from "./item-tabs.ts";
import { issueView } from "./wiki-edit.ts";

/** 一個壓縮檔從哪裡來、怎麼開。 */
export interface ZipSource {
  /** 辨認是不是同一個壓縮檔（同一個不重複下載）。 */
  key: string;
  name: string;
  /** 標頭上的位置（例如「附件」、所在的資料夾）。 */
  label: string;
  /** 請原生端開啟（下載、讀目錄），回傳之後用來指定它的編號。 */
  open(): Promise<ZipOpened>;
  /** 讀不出來（有密碼、損壞）時還能做的事：把壓縮檔本身存到電腦（本來就在電腦上的沒有）。 */
  saveZip?(): void;
}

/** 這次開過的壓縮檔（切換資料夾、再點一次不重新下載）。 */
const opened = new Map<string, Promise<ZipOpened>>();

function openZip(source: ZipSource): Promise<ZipOpened> {
  let got = opened.get(source.key);
  if (!got) {
    got = source.open();
    opened.set(source.key, got);
    got.catch(() => opened.delete(source.key));
  }
  return got;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** 用壓縮檔的編號做一件事；原生端說這個編號已經不在了（開太多個時最久沒用的會被清掉）就重新開啟再做一次。 */
async function withZip<T>(source: ZipSource, run: (id: string) => Promise<T>): Promise<T> {
  try {
    return await run((await openZip(source)).id);
  } catch (e) {
    if (message(e) !== ZIP_CLOSED) throw e;
    opened.delete(source.key);
    try {
      return await run((await openZip(source)).id);
    } catch (again) {
      throw message(again) === ZIP_CLOSED ? new Error(t("這個壓縮檔已經關閉了，請重新開啟。")) : again;
    }
  }
}

const RETRY = `${ENTRY_HREF}retry`;
const EXTRACT = `${ENTRY_HREF}extract-all`;
const SAVE_ZIP = `${ENTRY_HREF}save-zip`;
const ACTIONS = { [RETRY]: "refresh-cw", [EXTRACT]: "folder-output", [SAVE_ZIP]: "download" };

/** 「另存到電腦…」：把壓縮檔裡的一個檔案存到使用者選的位置。 */
function saveEntry(source: ZipSource, entry: ZipEntry): Promise<void> {
  const index = entry.index;
  if (index === null) return Promise.resolve();
  return withZip(source, (id) => desktop!.zipSaveEntry(id, index)).then((path) => {
    if (path) toast(t("已存到 {path}", { path }), { tone: "success" });
  });
}

/** 不直接開的檔案：說明原因，旁邊是「另存到電腦…」。 */
function offerSave(source: ZipSource, entry: ZipEntry, why: string): void {
  toast(why, { action: { label: t("另存到電腦…"), run: () => void saveEntry(source, entry).catch(reportError) } });
}

/** 「全部解壓縮到資料夾…」：選資料夾（原生端在裡面建立一個新的資料夾），完成後說明解到哪裡。 */
function extractAll(source: ZipSource): void {
  const waiting = toast(t("選好資料夾之後開始解壓縮「{name}」，完成時會在這裡通知。", { name: source.name }), { duration: 600_000 });
  void withZip(source, (id) => desktop!.zipExtractAll(id))
    .then((r) => {
      if (!r) return;
      const clean = !r.stopped && !r.failedCount && !r.skipped;
      toast(extractedMessage(r), { tone: clean ? "success" : r.files ? "info" : "error", duration: clean ? 8000 : 20_000 });
    })
    .catch(reportError)
    .finally(() => waiting.dismiss());
}

/** 圖片：放大檢視；同一層的圖片是一組，可以換上一張、下一張（換到那一張才讀）。 */
async function openImage(source: ZipSource, entry: ZipEntry, listing: ZipListing): Promise<void> {
  const images = listing.entries.filter((e) => e.index !== null && zipEntryKind(e) === "image");
  const read = (e: ZipEntry) => () => withZip(source, (id) => desktop!.zipImage(id, e.index!));
  // 點的那一張先讀：讀不到時說明原因，不開空的檢視。
  const src = await read(entry)();
  const items: LightboxItem[] = images.map((e) => ({ name: e.name, src: e === entry ? src : read(e) }));
  const { openGallery } = await import("../ui/lightbox.ts");
  openGallery(items, Math.max(0, images.indexOf(entry)));
}

/** PDF、Office 文件、郵件：解到暫存資料夾，開成檢視分頁（沒有「用預設的程式開啟」，改成「另存到電腦…」）。 */
async function openDoc(source: ZipSource, entry: ZipEntry): Promise<void> {
  const waiting = toast(t("正在解開「{name}」…", { name: entry.name }), { duration: 600_000 });
  try {
    const path = await withZip(source, (id) => desktop!.zipViewFile(id, entry.index!));
    const opts = { label: t("「{name}」裡的檔案", { name: source.name }), linkable: false, contained: { saveAs: () => saveEntry(source, entry) } };
    if (isPdfName(entry.name)) await (await import("./pdf-view.ts")).showPdf(path, opts);
    else await (await import("./office-view.ts")).showOffice(path, opts);
  } finally {
    waiting.dismiss();
  }
}

/** 文字檔：唯讀的分頁（Markdown 照常排版，其他的當成程式碼上色）；不是可以編輯、存檔的文件。 */
function showText(source: ZipSource, entry: ZipEntry): void {
  const index = entry.index!;
  const markdown = isMarkdownName(entry.name);
  const folder = entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "";
  void openItem({
    key: `ziptext:${source.key}|${entry.path}`,
    origin: { kind: "repo", icon: "file-text", text: t("壓縮檔裡的檔案") },
    label: source.name,
    title: entry.name,
    webUrl: "",
    fileName: markdown ? entry.name : `${entry.name}.md`,
    crumbs: [
      { label: source.name, open: () => showZip(source) },
      ...zipCrumbs(folder).map((c) => ({ label: c.name, open: () => showZip(source, c.path) })),
    ],
    load: async () => {
      const text = await withZip(source, (id) => desktop!.zipText(id, index));
      if (markdown) return text;
      // 其他文字檔放進程式碼區塊（圍欄比內容裡最長的 ` 多一個）。
      const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
      return `${fence}${fenceLanguage(entry.name)}\n${text.replace(/\n$/, "")}\n${fence}`;
    },
    insertLink: () => toast(t("壓縮檔裡的檔案不能插入成連結。")),
    // 內容裡的相對連結指不到壓縮檔裡的其他檔案：不處理，也不交給瀏覽器。
    link: (href) => !href.startsWith("#") && !/^[a-z][a-z0-9+.-]*:/i.test(href),
  }).catch(reportError);
}

/** 點了清單上的檔案。 */
function openEntry(source: ZipSource, entry: ZipEntry, listing: ZipListing): void {
  const kind = zipEntryKind(entry);
  const name = entry.name;
  if (kind === "image") void openImage(source, entry, listing).catch(reportError);
  else if (kind === "doc") void openDoc(source, entry).catch(reportError);
  else if (kind === "text") {
    if ((entry.size ?? 0) > MAX_TEXT_BYTES) offerSave(source, entry, t("「{name}」超過 2 MB，不直接顯示；可以另存到電腦再開啟。", { name }));
    else showText(source, entry);
  } else if (kind === "zip") {
    if (listing.depth >= MAX_ZIP_DEPTH) {
      offerSave(source, entry, t("壓縮檔裡的壓縮檔最多看到第 {n} 層；「{name}」請另存到電腦再開啟。", { n: MAX_ZIP_DEPTH, name }));
    } else {
      const index = entry.index!;
      showZip({
        key: `${source.key}>${entry.path}`,
        name,
        label: t("「{name}」裡的檔案", { name: source.name }),
        open: () => withZip(source, (id) => desktop!.zipOpenNested(id, index)),
        saveZip: () => void saveEntry(source, entry).catch(reportError),
      });
    }
  } else {
    offerSave(source, entry, t("「{name}」不能在 oMarker 裡直接看，只能另存到電腦。", { name }));
  }
}

/** 每個檔案那一列的最後加上「另存到電腦…」的按鈕；不能直接看的檔案在滑鼠提示裡說明。 */
function addSaveButtons(body: HTMLElement, source: ZipSource, listing: ZipListing): void {
  const table = body.querySelector<HTMLTableElement>("table.folder-list");
  if (!table || table.classList.contains("zip-list")) return;
  table.classList.add("zip-list");
  const head = table.tHead?.rows[0];
  if (head) {
    const th = document.createElement("th");
    th.className = "zip-save-col";
    const label = document.createElement("span");
    label.className = "sr-only";
    label.textContent = t("另存");
    th.append(label);
    head.append(th);
  }
  for (const row of table.tBodies[0]?.rows ?? []) {
    const cell = row.insertCell();
    cell.className = "zip-save-col";
    const a = row.querySelector<HTMLAnchorElement>("a.folder-entry");
    const entry = a ? zipEntryOf(a.getAttribute("href") ?? "", listing) : null;
    if (!a || !entry || entry === "up" || entry.isDir) continue;
    const kind = zipEntryKind(entry);
    a.title =
      kind === "other"
        ? t("不能在 oMarker 裡直接看，只能另存到電腦")
        : kind === "zip"
          ? t("按一下看裡面的檔案")
          : kind === "image"
            ? t("按一下放大")
            : t("按一下開啟");
    if (kind === "other") a.classList.add("zip-unviewable");
    const save = document.createElement("button");
    save.type = "button";
    save.className = "zip-save icon-only";
    save.title = t("另存到電腦…");
    save.setAttribute("aria-label", t("另存「{name}」", { name: entry.name }));
    save.append(icon("download"));
    save.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void saveEntry(source, entry).catch(reportError);
    });
    cell.append(save);
  }
}

/** 在分頁裡列出壓縮檔的內容（`dir` 是壓縮檔裡的資料夾，最上層是空字串）；已經開著就切過去。 */
export function showZip(source: ZipSource, dir = ""): void {
  if (!desktop) return;
  const key = `zip:${source.key}|${dir}`;
  let listing: ZipListing | null = null;
  const crumbs = zipCrumbs(dir);
  const reload = () => {
    if (app.issueKey === key) void issueView.reload();
  };
  const item: IssueSource = {
    key,
    origin: { kind: "repo", icon: "file-archive", text: t("壓縮檔") },
    label: source.label,
    title: crumbs.at(-1)?.name ?? source.name,
    webUrl: "",
    fileName: `${source.name}.md`,
    // 上方的路徑：位置 › 壓縮檔 › 資料夾 › …，點了往回走（目前這一層只顯示文字）。
    crumbs: [
      { label: source.label },
      { label: source.name, open: dir ? () => showZip(source) : undefined },
      ...crumbs.map((c, i) => ({ label: c.name, open: i < crumbs.length - 1 ? () => showZip(source, c.path) : undefined })),
    ],
    load: async () => {
      const heading = t("壓縮檔的內容");
      const [again, extract, save] = [t("重試"), t("全部解壓縮到資料夾…"), t("把壓縮檔另存到電腦…")];
      try {
        listing = await withZip(source, (id) => desktop!.zipList(id, dir));
      } catch (e) {
        // 有密碼、損壞、太多項目…：說明原因；壓縮檔本身還是可以存到電腦。
        listing = null;
        const actions = [`[${again}](${RETRY})`, ...(source.saveZip ? [`[${save}](${SAVE_ZIP})`] : [])];
        return `${zipErrorMarkdown(message(e))}\n\n${actions.join(" · ")}`;
      }
      const files = t("共 {n} 個檔案", { n: listing.files });
      return `**${heading}** · ${files} · [${extract}](${EXTRACT})\n\n${zipListingMarkdown(listing)}`;
    },
    insertLink: () => toast(t("壓縮檔裡的檔案不能插入成連結。")),
    link: (href) => {
      if (href === RETRY) {
        opened.delete(source.key);
        reload();
        return true;
      }
      if (href === EXTRACT) {
        extractAll(source);
        return true;
      }
      if (href === SAVE_ZIP) {
        source.saveZip?.();
        return true;
      }
      const target = listing ? zipEntryOf(href, listing) : null;
      if (!target || !listing) return false;
      if (target === "up") showZip(source, listing.parent ?? "");
      else if (target.isDir) showZip(source, target.path);
      else openEntry(source, target, listing);
      return true;
    },
    decorate: (body) => {
      decorateEntries(body, listing && asFolderListing(listing), ACTIONS);
      if (listing) addSaveButtons(body, source, listing);
    },
  };
  void openItem(item).catch(reportError);
}

/** 工作項目的 ZIP 附件（`href` 是附件的連結；另存用原本的「另存新檔」）。 */
export function showAttachmentZip(href: string, save: (href: string) => void): boolean {
  const base = app.ado?.account?.url;
  const link = desktop && base ? attachmentLink(href, base) : null;
  if (!link) return false;
  showZip({
    key: `att:${link.url}`,
    name: link.name,
    label: t("附件"),
    open: () => desktop!.adoZipAttachment(link.url, link.name),
    saveZip: () => save(href),
  });
  return true;
}

/** 儲存庫裡的 ZIP 檔（例如 Wiki 的附件 `/.attachments/測試報告.zip`）。 */
export function showRepoZip(project: string, repo: string, path: string, version: string | null, name: string): void {
  showZip({
    key: `repo:${project}/${repo}${path}@${version ?? ""}`,
    name,
    label: t("附件"),
    open: () => desktop!.adoZipRepoFile(project, repo, path, version),
  });
}

/** 專案資料夾裡、或附件寫的資料夾底下的 ZIP 檔。 */
export function showLocalZip(path: string): void {
  showZip({
    key: `file:${path}`,
    name: basename(path),
    label: folderLabel(path, app.workspaceRoot) || dirname(path),
    open: () => desktop!.zipOpenFile(path),
  });
}

/** 手上的壓縮檔內容（郵件裡的附件；`data` 讀出 Base64）。`from` 是那封郵件的名稱。 */
export function showDataZip(key: string, name: string, from: string, data: () => string): void {
  showZip({
    key: `data:${key}`,
    name,
    label: t("「{name}」的附件", { name: from }),
    open: () => desktop!.zipOpenData(name, data()),
  });
}
