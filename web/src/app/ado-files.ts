/**
 * Azure DevOps 儲存庫裡的文字檔、工作項目的附件、Wiki 頁面的編輯與儲存：在 oMarker 裡閱讀。
 */
import { setBounded } from "../bounded.ts";
import { attachmentKind, attachmentLink } from "../attachments.ts";
import { desktop, type AdoWiki } from "../desktop.ts";
import { timeAgo } from "../history-label.ts";
import { t, currentLang } from "../i18n.ts";
import type { PreviewPlugin } from "../preview.ts";
import { fenceLanguage, isMarkdownName, isReadableFileName, parseImageLink, parseRepoFileLink, parseViewerLink, parseZipLink, repoFileUrl, resolveRepoPath, type RepoFileLink } from "../repo-links.ts";
import { saveDraft } from "../session.ts";
import * as storage from "../storage.ts";
import { choose } from "../ui/choice.ts";
import type { IssueSource } from "../ui/issue-view.ts";
import { type LightboxItem, openGallery, openLightbox } from "../ui/lightbox.ts";
import { busy, announce, toast } from "../ui/toast.ts";
import { recentEditor } from "../wiki-coedit.ts";
import { isWikiShortcut } from "../wiki-shortcuts.ts";
import { wikiPageLink, pageName, flattenPages } from "../wiki-text.ts";
import { attachmentFolder } from "./folder-list.ts";
import { reportError } from "./git-actions.ts";
import { insertLinkIntoDoc } from "./insert-link.ts";
import { anchorItems, closeItemsWhere, itemSlot, openItem, openNextBeside, tabOrder } from "./item-tabs.ts";
import { forgetListCopies, offlineImage, withOfflineCopy } from "./offline-copies.ts";
import { adoMe, wikiCheckedAt, wikiNewer, renderWikiBar } from "./wiki-edit.ts";
import { wikiPanel, barShortcuts, setBarShortcuts, openBarShortcut } from "./work-items-panel.ts";
import { markSaved } from "./autosave.ts";
import { app } from "./context.ts";
import { askNewWikiPage } from "./wiki-new-page.ts";
import { backlinkWarning } from "./wiki-backlinks.ts";
import { showPdf } from "./pdf-view.ts";
import { showOffice } from "./office-view.ts";
import { officeKind } from "../kinds.ts";
import { showAttachmentZip, showRepoZip } from "./zip-view.ts";
import { editAttachment } from "./attachment-edit.ts";


export const repoImagesPlugin: PreviewPlugin = {
  name: "repo-images",
  prepare(content) {
    if (!app.repoFile) return;
    for (const img of content.querySelectorAll<HTMLImageElement>("img")) {
      const path = resolveRepoPath(app.repoFile.path, img.getAttribute("src") ?? "");
      if (!path) continue;
      img.dataset.repoSrc = path;
      img.removeAttribute("src");
    }
  },
  apply(_root, scope) {
    const file = app.repoFile;
    if (!file) return;
    for (const img of scope.querySelectorAll<HTMLImageElement>("img[data-repo-src]")) {
      void desktop!
        .adoRepoImage(file.project, file.repo, img.dataset.repoSrc!, file.version)
        .then((url) => (img.src = url))
        .catch((e) => (img.title = e instanceof Error ? e.message : String(e)));
    }
  },
};

/**
 * 工作項目的附件（連到連線中伺服器上的附件時回傳 true）：文字檔開成唯讀分頁，圖片放大檢視，
 * ZIP 開一個分頁列出裡面的檔案，PDF、Office 文件在分頁裡檢視；其他檔案為了安全只能另存新檔。
 */
export function openAttachment(href: string, owner?: { id: number; project: string }, edit = false): boolean {
  const base = app.ado?.account?.url;
  const link = desktop && base ? attachmentLink(href, base) : null;
  if (!link) return false;
  const kind = attachmentKind(link.name);
  if (kind === "text") {
    void showRepoFile({ kind: "attachment", url: link.url, name: link.name }, owner);
  } else if (kind === "image") {
    showImage(link.name, offlineImage(`ado-img:${link.url}`, () => desktop!.adoImage(link.url)));
  } else if (kind === "zip") {
    showAttachmentZip(href, saveAttachment);
  } else if (kind === "save") {
    toast(t("「{name}」為了安全不直接開啟：直接開啟的只有 PDF、圖片、文字檔、ZIP、Word、Excel、PowerPoint 文件與 Outlook 郵件。需要的話請用「另存新檔」，確認來源可信再開啟。", { name: link.name }), {
      tone: "error",
      action: { label: t("另存新檔"), run: () => saveAttachment(href) },
    });
  } else if (officeKind(link.name)) {
    // Word、Excel、PowerPoint：下載後在分頁裡檢視。工作項目的 Excel、Word 附件（.xlsx、.docx）可以修改，存檔時換掉原本的附件。
    const wait = busy(t("正在下載「{name}」…", { name: link.name }));
    void Promise.all([attachmentViewPath(link.url, link.name, edit), owner && /\.(xlsx|docx)$/i.test(link.name) ? import("./attachment-sheet.ts") : null])
      .then(([path, saver]) =>
        showOffice(path, {
          label: t("附件"),
          linkable: false,
          ado: true,
          openExternally: () => desktop!.adoAttachmentOpen(link.url, link.name),
          saveSheet: saver && owner ? saver.attachmentSaver(owner, link.url, link.name, edit) : undefined,
        }),
      )
      .catch(reportError)
      .finally(wait.dismiss);
  } else if (/\.pdf$/i.test(link.name)) {
    // PDF：下載後在分頁裡檢視；「用預設的程式開啟」重新下載後交給 Windows。
    const wait = busy(t("正在下載「{name}」…", { name: link.name }));
    void attachmentViewPath(link.url, link.name)
      .then((path) =>
        showPdf(path, { label: t("附件"), linkable: false, openExternally: () => desktop!.adoAttachmentOpen(link.url, link.name) }),
      )
      .catch(reportError)
      .finally(wait.dismiss);
  } else {
    const wait = busy(t("正在下載「{name}」…", { name: link.name }));
    void desktop!.adoAttachmentOpen(link.url, link.name).catch(reportError).finally(wait.dismiss);
  }
  return true;
}

/** 這次執行下載過的附件（網址 → 暫存檔）：附件的網址是伺服器給的識別碼，內容不會變。 */
const viewedAttachments = new Map<string, string>();

/**
 * 附件下載到暫存資料夾後的路徑（給分頁檢視）。這次執行下載過、暫存檔還在的直接用，不再下載一次；
 * `fresh`（要修改這個附件）時一定重新下載。
 */
async function attachmentViewPath(url: string, name: string, fresh = false): Promise<string> {
  const hit = fresh ? undefined : viewedAttachments.get(url);
  if (hit) {
    const there = await desktop!.pathsExist([hit]).catch(() => null);
    if (there?.[0]) return hit;
  }
  const path = await desktop!.adoAttachmentView(url, name);
  setBounded(viewedAttachments, url, path, 60);
  return path;
}

/** 儲存庫裡的 PDF、Office 文件、郵件（例如 Wiki 的附件）：下載後在分頁裡檢視。 */
export function viewRepoDoc(project: string, repo: string, path: string, version: string | null, name: string): void {
  const wait = busy(t("正在下載「{name}」…", { name }));
  void desktop!
    .adoRepoFileView(project, repo, path, version)
    .then((local) => {
      const opts = { label: t("附件"), linkable: false, openExternally: () => desktop!.openWithDefault(local) };
      return /\.pdf$/i.test(name) ? showPdf(local, opts) : showOffice(local, { ...opts, ado: true });
    })
    .catch(reportError)
    .finally(wait.dismiss);
}

/** 附件另存新檔。 */
export function saveAttachment(href: string): void {
  const base = app.ado?.account?.url;
  const link = desktop && base ? attachmentLink(href, base) : null;
  if (!link) return;
  void desktop!
    .adoAttachmentSave(link.url, link.name)
    .then((path) => path && toast(t("已存到 {path}", { path }), { tone: "success" }))
    .catch(reportError);
}

/**
 * 連到連線中伺服器上、可以閱讀的儲存庫檔案或附件時，在主要區域開啟並回傳 true；
 * 連到伺服器上的圖片（附件、儲存庫或 Wiki 裡的圖片）在 oMarker 裡放大檢視，不開瀏覽器。
 */
export function openRepoFileLink(href: string): boolean {
  const base = app.ado?.account?.url;
  if (!desktop || !base) return false;
  const image = parseImageLink(href, base);
  if (image) {
    const d = desktop;
    const read = (l: RepoFileLink) => () => (l.kind === "attachment" ? offlineImage(`ado-img:${l.url}`, () => d.adoImage(l.url)) : d.adoRepoImage(l.project, l.repo, l.path, l.version));
    // 同一份內容裡連到圖片的連結是一組（例如工作項目的好幾張截圖），可以換上一張、下一張；換到那一張才讀。
    const hrefs = siblingLinks(href).filter((h) => h === href || !!parseImageLink(h, base));
    const items: LightboxItem[] = hrefs.map((h) => {
      const l = h === href ? image : parseImageLink(h, base)!;
      return { name: l.name, src: read(l) };
    });
    // 點的那一張先讀：讀不到時照原本的方式說明，不開空的檢視。
    const first = read(image)();
    void first
      .then((src) => {
        const at = Math.max(0, hrefs.indexOf(href));
        items[at] = { name: image.name, src };
        openGallery(items, at);
      })
      .catch(reportError);
    return true;
  }
  const zip = parseZipLink(href, base);
  if (zip) {
    showRepoZip(zip.project, zip.repo, zip.path, zip.version, zip.name);
    return true;
  }
  const doc = parseViewerLink(href, base);
  if (doc?.kind === "git") {
    viewRepoDoc(doc.project, doc.repo, doc.path, doc.version, doc.name);
    return true;
  }
  const link = parseRepoFileLink(href, base);
  if (!link) return false;
  void showRepoFile(link);
  return true;
}

/**
 * 和 `href` 這個連結在同一份內容裡的連結（照畫面上的順序、不重複）；找不到那個連結時只有它自己。
 * 「同一份內容」是預覽、工作項目或 Wiki 的檢視區。
 */
function siblingLinks(href: string): string[] {
  const all = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")];
  const clicked = all.find((a) => a.getAttribute("href") === href && a.offsetParent !== null) ?? all.find((a) => a.getAttribute("href") === href);
  const root = clicked?.closest<HTMLElement>(".issue-pane, #preview, .cm-content");
  if (!clicked || !root) return [href];
  const hrefs = [...root.querySelectorAll<HTMLAnchorElement>("a[href]")].map((a) => a.getAttribute("href")!);
  return [...new Set(hrefs)];
}

/** 讀到圖片就放大檢視；讀不到時說明原因。 */
export function showImage(name: string, load: Promise<string>): void {
  void load.then((src) => openLightbox(src, name)).catch(reportError);
}

/**
 * 在主要區域閱讀儲存庫裡的文字檔或附件：Markdown 照常排版，其他文字檔當成程式碼上色。
 * 知道是哪個工作項目的附件（`owner`）時，標頭有「編輯」：在分頁裡修改、存回（app/attachment-edit.ts）。
 */
export function showRepoFile(link: RepoFileLink, owner?: { id: number; project: string }): Promise<void> {
  const base = app.ado!.account!.url;
  const git = link.kind === "git" ? link : null;
  const webUrl = link.kind === "git" ? repoFileUrl(base, link) : link.url;
  const folder = git ? git.path.slice(0, git.path.lastIndexOf("/")) || "/" : "";
  // 附件的內容是資料夾路徑（例如「測試報告放在 \\伺服器\共用\…」）時，下面直接列出那個資料夾的檔案。
  const listed = link.kind === "attachment" && !isMarkdownName(link.name) ? attachmentFolder(`file:${webUrl}`, link.url) : null;
  return showIssue({
    key: `file:${webUrl}`,
    origin: git
      ? { kind: "repo", icon: "git-branch", text: t("Azure DevOps 儲存庫") }
      : { kind: "repo", icon: "paperclip", text: t("工作項目附件") },
    label: git ? `${git.repo}${folder === "/" ? "" : folder}${git.version ? ` @ ${git.version}` : ""}` : t("附件"),
    title: link.name,
    webUrl,
    fileName: isMarkdownName(link.name) ? link.name : `${link.name}.md`,
    load: async () => {
      const [text, files] = await Promise.all([
        link.kind === "git" ? desktop!.adoRepoText(link) : desktop!.adoAttachmentText(link.url),
        listed ? listed.load() : "",
      ]);
      app.repoFile = git;
      if (isMarkdownName(link.name)) return text;
      // 其他文字檔放進程式碼區塊（圍欄比內容裡最長的 ` 多一個）。
      const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
      const block = `${fence}${fenceLanguage(link.name)}\n${text.replace(/\n$/, "")}\n${fence}`;
      return files ? `${block}\n\n${files}` : block;
    },
    insertLink: () => {
      insertLinkIntoDoc(wikiPageLink(link.name, webUrl), link.name);
    },
    edit: link.kind === "attachment" && owner ? () => void editAttachment(owner, link.url).catch(reportError) : undefined,
    decorate: listed?.decorate,
    // 檔案裡的相對連結：同一個儲存庫的文字檔在這裡切換，其他檔案用瀏覽器開。
    link: listed
      ? listed.link
      : git
      ? (href) => {
          const path = resolveRepoPath(git.path, href);
          if (!path) return false;
          const name = path.slice(path.lastIndexOf("/") + 1);
          if (isReadableFileName(name)) void showRepoFile({ ...git, path, name });
          else void desktop?.openExternal(repoFileUrl(base, git, path)).catch(reportError);
          return true;
        }
      : undefined,
  });
}

/** 開啟工作項目、issue、Wiki 頁面（開在分頁裡；Git 歷史開著時先關掉）。 */
export function showIssue(source: IssueSource): Promise<void> {
  return openItem(source);
}

/** 存回 Wiki 時伺服器上比較新的版本（發生衝突後，使用者選擇覆蓋時用它）。 */
export const wikiServerEtag = new Map<string, string>();

/** 在分頁裡編輯 Wiki 頁面（Ctrl+S 存回伺服器）；已經開著就切換過去。 */
export async function editWikiPage(wiki: AdoWiki, path: string): Promise<void> {
  const open = app.docs.find((d) => d.wiki?.wikiId === wiki.id && d.wiki.path === path);
  if (open) {
    app.activate(open);
    return;
  }
  const target = { projectId: wiki.projectId, wikiId: wiki.id, repositoryId: wiki.repositoryId, path };
  // 開始編輯前先看最後是誰、什麼時候改的：別人剛改過就提醒（對方可能還在編輯）。
  const [info, me] = await Promise.all([
    desktop!.adoWikiPageInfo(target).catch(() => null),
    adoMe(),
  ]);
  const recent = info && recentEditor(info, me);
  if (recent) {
    const choice = await choose(
      t("這一頁剛有人改過"),
      t("{who} {ago}改過「{name}」，可能還在編輯。兩個人同時編輯時，後存檔的人要比較差異、合併修改；可以先聯絡對方。", {
        who: recent.author,
        ago: timeAgo(recent.at),
        name: pageName(path),
      }),
      [
        { id: "edit", label: t("仍要編輯"), primary: true },
        { id: "cancel", label: t("取消") },
      ],
    );
    if (choice !== "edit") return;
  }
  const page = await desktop!.adoWikiPage(wiki, path);
  if (!page.etag) throw new Error(t("伺服器沒有提供這一頁的版本，無法確認存回時有沒有蓋掉別人的修改，所以不能在這裡編輯。"));
  // 編輯器一律用 \n 換行，先統一，免得一開就顯示成有變更。
  const content = page.content.replace(/\r\n?/g, "\n");
  // 閱讀這一頁的分頁換成編輯（同一頁只有一個分頁，位置不變）。
  const key = `wiki:${wiki.id}:${path}`;
  const slot = itemSlot(key);
  closeItemsWhere((k) => k === key);
  const doc = app.makeDoc({
    name: `${pageName(path)}.md`,
    kind: "markdown",
    baseline: app.hash(content),
    wiki: { ...target, wikiName: wiki.name, etag: page.etag },
  });
  saveDraft(doc.id, content);
  storage.save(`wiki-base:${doc.id}`, content);
  wikiCheckedAt.set(doc.id, Date.now());
  app.addTab(doc, slot ? slot.after : undefined);
  if (slot) anchorItems(slot.right, doc.id);
  const last = info?.author && info.date && Number.isFinite(Date.parse(info.date))
    ? t("最後修改：{who}，{ago}。", { who: info.author, ago: timeAgo(Date.parse(info.date)) })
    : "";
  const hint = t("按 Ctrl+S 存回 Wiki，編完按狀態列的「完成編輯」換回閱讀。編輯中有人存檔時，上方會出現提示。");
  toast(last ? `${hint} ${last}` : hint, { duration: 8000 });
}

/**
 * 結束編輯 Wiki 頁面：關掉編輯的分頁（還沒存回的修改先問要不要存），換回閱讀這一頁。
 * 取消或存回失敗（例如有衝突要處理）時留在編輯。
 */
export async function finishWikiEdit(): Promise<void> {
  const doc = app.active;
  const target = doc.wiki;
  if (!target) return;
  // 閱讀的分頁放回編輯分頁原本的位置（它左邊那個分頁的右邊）。
  const order = tabOrder();
  const left = order[order.indexOf(doc.id) - 1] ?? null;
  await app.closeTab(doc.id);
  if (app.docs.includes(doc)) return;
  openNextBeside(left && left !== doc.id ? left : null);
  try {
    await openBarShortcut({ wiki: target.wikiId, wikiName: target.wikiName, path: target.path });
  } finally {
    openNextBeside(undefined);
  }
}

/** 新增 Wiki 頁面（`parent` 是上層頁面，null 是最上層）：問標題、建立，然後直接開始編輯。 */
export async function createWikiPage(wiki: AdoWiki, parent: string | null): Promise<void> {
  if (wiki.code) {
    toast(t("從程式碼儲存庫發佈的 Wiki 要在儲存庫裡新增 Markdown 檔（用 Git 提交）。"));
    return;
  }
  // 這個 Wiki 的頁面（檢查同名、找共用的範本）：Wiki 面板上沒有這個 Wiki 時另外讀。
  const tree =
    wikiPanel?.pagesOf(wiki.id) ??
    (await withOfflineCopy(`wiki-pages:${wiki.id}`, () => desktop!.adoWikiPages(wiki)).catch(() => []));
  const answer = await askNewWikiPage(wiki, parent, flattenPages(tree));
  if (!answer) return;
  const { path, title, body } = answer;
  await desktop!.adoWikiCreate(wiki, path, body);
  announce(t("已建立 Wiki 頁面「{name}」", { name: title }));
  forgetListCopies("wiki");
  void wikiPanel?.refresh().then(() => {
    if (wikiPanel?.has(wiki.id)) wikiPanel.reveal(wiki.id, path);
  });
  await editWikiPage(wiki, path);
}

/** 刪除 Wiki 頁面（子頁面一起刪除，和網頁版一樣）；先確認，刪除後關閉檢視、重新讀取清單、拿掉圖示列上的捷徑。 */
export async function deleteWikiPage(wiki: AdoWiki, path: string): Promise<void> {
  const name = pageName(path);
  const inside = (p: string) => p === path || p.startsWith(`${path}/`);
  // 現在的版本：確認之後再比一次，這段時間被別人改過就不刪（讀不到時不比）。
  const seen = desktop!.adoWikiPageEtag(wiki, path).catch(() => null);
  // 子頁面數：Wiki 面板上沒有這個 Wiki 時另外讀它的頁面樹（讀不到就不寫數字）。
  const pages =
    wikiPanel?.pagesOf(wiki.id) ??
    (await withOfflineCopy(`wiki-pages:${wiki.id}`, () => desktop!.adoWikiPages(wiki)).catch(() => []));
  const childPaths = flattenPages(pages).filter((p) => p.startsWith(`${path}/`));
  const children = childPaths.length;
  const editing = app.docs.filter((d) => d.wiki?.wikiId === wiki.id && inside(d.wiki.path));
  // 哪些頁面連到這裡（刪除後連結會失效）；第一次要讀整個 Wiki，等太久就不寫。
  const linked = await backlinkWarning(wiki, path, childPaths);
  const parts = [
    children
      ? t("「{name}」和底下的 {n} 個子頁面都會從伺服器刪除，大家都看不到了。", { name, n: children })
      : t("「{name}」會從伺服器刪除，大家都看不到了。", { name }),
    linked ?? "",
    editing.length ? t("正在編輯這些頁面的分頁會保留內容，但不能再存回伺服器。") : "",
    t("刪除後只能從 Wiki 儲存庫的修改紀錄找回。"),
  ];
  const choice = await choose(t("刪除 Wiki 頁面？"), parts.filter(Boolean).join(currentLang() === "en" ? " " : ""), [
    { id: "delete", label: children ? t("刪除這一頁和子頁面") : t("刪除這一頁"), danger: true },
    { id: "cancel", label: t("取消"), primary: true },
  ]);
  if (choice !== "delete") return;
  await desktop!.adoWikiDelete(wiki, path, (await seen) ?? null);
  announce(t("已刪除 Wiki 頁面「{name}」", { name }));
  // 開著的是這一頁或子頁面時關閉；圖示列上的捷徑一併拿掉。
  closeItemsWhere((key) => {
    const [kind, id, ...rest] = key.split(":");
    return kind === "wiki" && id === wiki.id && inside(rest.join(":"));
  });
  const left = barShortcuts.filter((s) => !isWikiShortcut(s) || !(s.wiki === wiki.id && inside(s.path)));
  if (left.length !== barShortcuts.length) setBarShortcuts(left);
  forgetListCopies("wiki");
  void wikiPanel?.refresh();
}

/** 把分頁的內容存回 Wiki 頁面；伺服器上的版本被別人改過時回傳那個版本（交給衝突處理）。 */
export async function saveWikiPage(text: string, force: boolean): Promise<{ name: string; diskText: string } | void> {
  const doc = app.active;
  const target = doc.wiki!;
  const etag = (force && wikiServerEtag.get(doc.id)) || target.etag;
  const out = await desktop!.adoWikiSave(target, text, etag);
  if (out.status === "conflict") {
    if (out.etag) wikiServerEtag.set(doc.id, out.etag);
    return { name: doc.name, diskText: out.content.replace(/\r\n?/g, "\n") };
  }
  wikiServerEtag.delete(doc.id);
  wikiNewer.delete(doc.id);
  doc.wiki = { ...target, etag: out.etag ?? target.etag };
  storage.save(`wiki-base:${doc.id}`, text);
  markSaved(doc, text);
  app.persistSession();
  app.renderTabs();
  renderWikiBar();
  // 存回伺服器是大家都看得到的動作：畫面上要看得出存好了（通知也會念給螢幕閱讀器聽）。
  toast(t("已存回 Wiki 頁面「{name}」", { name: pageName(target.path) }), { tone: "success" });
}
