/**
 * 資料夾：開啟、切換專案、遠端資料夾（WebDAV、SSH），以及資料夾文件索引（待辦總覽、標籤、反向連結）。
 */
import { batchFolderChanged } from "./assistant-batch.ts";
import { parseDoc } from "../../pkg/md_wasm.js";
import { formatKeys } from "../commands.ts";
import { desktop, isRemote, displayPath, remoteId, type DavConnection, remoteRoot, type Folder, type Entry } from "../desktop.ts";
import { setTaskLine, setTaskDone, plainTaskText } from "../doc-index.ts";
import { fromDesktop, desktopHandle } from "../files.ts";
import { t } from "../i18n.ts";
import { backlinks } from "../links.ts";
import { dirname, rebase, basename, isInside } from "../paths.ts";
import { isImageName, isPdfName, officeKind } from "../kinds.ts";
import { showOffice } from "./office-view.ts";
import { showPdf } from "./pdf-view.ts";
import { isZipName } from "../zip-list.ts";
import { showLocalZip } from "./zip-view.ts";
import { localForViewing } from "./big-file.ts";
import { fileLink } from "../file-link.ts";
import { imageMarkdown } from "../image-markdown.ts";
import { insertAtCursor } from "./image-paste.ts";
import { showImage } from "./image-view.ts";
import { samePath } from "../projects.ts";
import { draftVersion, loadDraft, loadProjectView, dropDraft, loadSession } from "../session.ts";
import * as storage from "../storage.ts";
import { choose } from "../ui/choice.ts";
import type { TreeAction } from "../ui/filetree.ts";
import { cometBadge } from "../ui/comet-badge.ts";
import { projectLabel } from "../start-page.ts";
import { icon } from "../ui/icons.ts";
import { HOSTKEY_DECLINED, SshDialog, jumpPasswordHost } from "../ui/ssh-dialog.ts";
import { TagsPanel } from "../ui/tags-panel.ts";
import { TasksPanel } from "../ui/tasks-panel.ts";
import { announce, progressToast, toast } from "../ui/toast.ts";
import { WebDavDialog } from "../ui/webdav-dialog.ts";
import { WorkspaceIndex, type OpenDoc, type IndexedDoc } from "../workspace-index.ts";
import { refreshTitlePins } from "./title-pins.ts";
import { commands } from "./commands.ts";
import { reportError } from "./git-actions.ts";
import { searchPanel } from "./git-history.ts";
import { gitPanel } from "./work-item-updates.ts";
import { wikiPanel, workItemsPanel } from "./work-items-panel.ts";
import type { Doc, SidePanel } from "../main.ts";
import { app } from "./context.ts";
import { repoNoteEl } from "./repo-sources.ts";
import { docName } from "./doc-names.ts";
import { renameFileShortcuts } from "./file-shortcuts.ts";
import { rightTab, selectRightTab, showBacklinksCount, syncRightTabs } from "./right-tabs.ts";
import { assistantContextChanged } from "./assistant.ts";
import { showFilters } from "./filter-collapse.ts";
import { cometChangeWarning, refreshCometGuards } from "./comet-files.ts";
import { autoSaveNow, autoSavePending } from "./autosave.ts";
import { markdownFiles, updateLinksAfterRename } from "./wiki-links.ts";
import { reloadDocs, reloadRemoteDocs } from "./desktop-startup.ts";
import { renderSaveState, updateActiveHeading } from "./outline.ts";
import { refreshHistory } from "./history-panel.ts";
import { notificationsShown } from "./notifications.ts";


// 從其他程式切回來時，資料夾中的檔案可能改過了（其他程式直接改寫檔案時不一定有變動通知）。
// 重新掃描整個資料夾在網路磁碟上很慢，一分鐘內最多一次。
let indexScannedAt = 0;

/** 文件中的待辦、標籤與連結（截止日沒寫年份就是今年）。 */
const docInfo = (text: string) => parseDoc(text, new Date().getFullYear());

const docIndex = new WorkspaceIndex(
  (known, root) => desktop!.scanDocs(known, root),
  (paths) => desktop!.readDocs(paths),
  docInfo,
);

/** 已開啟的 Markdown 分頁（以編輯器中的內容為準）。 */
function openDocsForIndex(): OpenDoc[] {
  return app.docs
    .filter((d) => (d === app.active ? app.cur.kind : d.kind) === "markdown")
    .map((d) => {
      // 內容的版本：CodeMirror 的文件物件（內容不變時是同一個），還沒載入的分頁看草稿寫過幾次。
      // 版本沒變就不必取出整份文字、也不必讀草稿（每次編輯後都會重新整理面板）。
      const doc = d === app.active ? app.editor.view.state.doc : d.state?.doc;
      return {
        id: d.id,
        path: app.docPath(d),
        name: docName(d),
        version: doc ?? `draft:${draftVersion(d.id)}`,
        text: () => (doc ? doc.toString() : (loadDraft(d.id) ?? "")),
      };
    });
}

/** 資料夾（本機）中的所有文件加上已開啟的分頁；網頁版與遠端資料夾只有已開啟的分頁。 */
export async function indexedDocs(): Promise<IndexedDoc[]> {
  const root = desktop && app.workspaceRoot && !isRemote(app.workspaceRoot.path) ? app.workspaceRoot.path : null;
  if (app.indexStale || !root) {
    app.indexStale = false;
    indexScannedAt = Date.now();
    await docIndex.refresh(root).catch((e) => {
      app.indexStale = true;
      throw e;
    });
  }
  return docIndex.docs(openDocsForIndex());
}

/** 讀出索引裡幾份文件的全文（問整個專案時用）。 */
export function indexedTexts(docs: readonly IndexedDoc[]): Promise<string[]> {
  return docIndex.texts(docs);
}

export function indexScope(): string {
  if (desktop && app.workspaceRoot && !isRemote(app.workspaceRoot.path)) return "folder";
  return "tabs";
}

// 在 init 時建立。
let tasksPanel: TasksPanel;

// 在 init 時建立。
let tagsPanel: TagsPanel;

/** 列出有這個標籤的文件。 */
export function openTag(tag: string): void {
  showPanel("tags");
  void tagsPanel.select(tag);
}

let backlinksSeq = 0;
/** 大綱面板下方的反向連結：哪些文件連到目前的文件。 */
export async function renderBacklinks(): Promise<void> {
  const el = app.$("section#backlinks");
  const path = app.cur.fileHandle?.path;
  const seq = ++backlinksSeq;
  if (!path || app.cur.kind !== "markdown" || indexScope() !== "folder") {
    el.hidden = true;
    showBacklinksCount(0);
    return;
  }
  const docsNow = await indexedDocs().catch(() => null);
  if (!docsNow || seq !== backlinksSeq) return;
  app.fileListCache ??= await desktop!.listFiles(app.workspaceRoot!.path).catch(() => []);
  const list = backlinks(path, docsNow, markdownFiles(app.fileListCache));
  // 摘要要用到那一行的內容：只讀連過來的這幾份。
  const texts = await docIndex.texts(list.map((b) => b.doc)).catch(() => list.map(() => ""));
  if (seq !== backlinksSeq) return;
  el.hidden = false;
  el.replaceChildren();
  showBacklinksCount(list.length);
  const h = document.createElement("h3");
  h.textContent = list.length ? t("反向連結（{n}）", { n: list.length }) : t("反向連結");
  el.append(h);
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "outline-empty";
    p.textContent = t("還沒有其他文件連到這裡。在別的文件中輸入 [[ 就能連過來。");
    el.append(p);
    return;
  }
  const ul = document.createElement("ul");
  for (const [i, b] of list.entries()) {
    const lines = texts[i].split("\n");
    for (const line of b.lines.slice(0, 3)) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      const name = document.createElement("strong");
      name.textContent = b.doc.rel.replace(/\.(md|markdown)$/i, "");
      const snippet = document.createElement("span");
      snippet.textContent = plainTaskText(lines[line - 1] ?? "").replace(/^[-*+>#\s]+|^\d+[.)]\s+/g, "");
      btn.append(name, snippet);
      btn.title = t("{file}：第 {line} 行", { file: b.doc.rel, line });
      btn.addEventListener("click", () => openIndexed(b.doc, line));
      li.append(btn);
      ul.append(li);
    }
  }
  el.append(ul);
}

/** 索引中的文件對應的分頁（面板列出後才開啟的也算）。 */
function tabOfIndexed(doc: IndexedDoc): Doc | undefined {
  return (doc.tabId ? app.docs.find((d) => d.id === doc.tabId) : undefined) ?? (doc.path ? app.tabForPath(doc.path) : undefined);
}

/** 打開索引中的文件並跳到某一行。 */
export function openIndexed(doc: IndexedDoc, line: number): void {
  const tab = tabOfIndexed(doc);
  if (tab) {
    if (tab !== app.active) app.activate(tab);
    app.editor.reveal(line);
  } else if (doc.path) void openPath(doc.path, line).catch(reportError);
}

let indexPanelsTimer = 0;
/** 待辦、標籤、反向連結面板顯示中時重新整理（編輯中延遲一下）。 */
/** 打字後只更新待辦與標籤（`backlinks: false`）：反向連結是「其他文件連到這份」，打字不會改變它。 */
let indexBacklinks = false;
export function refreshIndexPanels(delay = 0, { backlinks = true } = {}): void {
  clearTimeout(indexPanelsTimer);
  // 排隊中的更新有要求反向連結的話，合併後仍然要更新。
  indexBacklinks ||= backlinks;
  indexPanelsTimer = window.setTimeout(() => {
    const withBacklinks = indexBacklinks;
    indexBacklinks = false;
    if (!app.outlineShown) return;
    if (app.sidePanel === "tasks") void tasksPanel.refresh();
    if (app.sidePanel === "tags") void tagsPanel.refresh();
    if (withBacklinks && (app.sidePanel === "outline" || outlineOnRight())) void renderBacklinks();
    // 換了文件、存檔後：右側欄的「歷史」開著時重新列出這份檔案的版本。
    if (withBacklinks && outlineOnRight()) void refreshHistory();
  }, delay);
}

/** 視窗夠寬時，大綱可以固定放在內文右邊（設定「大綱放在右邊」）。 */
export const wideQuery = matchMedia("(min-width: 1100px)");
export function outlinePlacedRight(): boolean {
  return app.settings.value.outlineRight && wideQuery.matches && !app.narrowQuery.matches;
}
/** 大綱在右邊、而且沒有收起來。 */
export function outlineOnRight(): boolean {
  return outlinePlacedRight() && app.rightOutlineShown;
}

/** 使用者要把 Wiki 面板放在右側（和左邊的面板同時開著）。 */
export let wikiRightWanted = storage.load("wiki-right") === "1";
/** Wiki 面板真的在右側：視窗夠寬、連線到 Azure DevOps 時才放（否則留在左邊）。 */
export function wikiPlacedRight(): boolean {
  return wikiRightWanted && !!app.ado?.account && wideQuery.matches && !app.narrowQuery.matches;
}
/** 視窗不夠寬（900px 以下）時右側欄不佔一欄，改成蓋在文件上的抽屜（這時只有助理、歷史會放在右側欄）。 */
export const drawerQuery = matchMedia("(max-width: 900px)");
/** 右側欄是一欄而且開著、有東西可以看（大綱、Wiki，或使用者打開過的助理；見 app/right-tabs.ts）。 */
export function rightColumnOn(): boolean {
  return app.rightOutlineShown && !drawerQuery.matches && rightTab() !== null;
}
/** 視窗不夠寬：右側欄是蓋在文件上的抽屜（只有助理、歷史會這樣開）。 */
export function rightDrawerOn(): boolean {
  const tab = rightTab();
  return app.rightOutlineShown && drawerQuery.matches && (tab === "assistant" || tab === "history");
}

/** 把 Wiki 面板移到右側或移回左邊。 */
export function setWikiRight(on: boolean): void {
  wikiRightWanted = on;
  storage.save("wiki-right", on ? "1" : "");
  if (on && !app.rightOutlineShown) setRightOutline(true);
  else app.applyLayout();
  if (on && !wikiPlacedRight()) toast(t("視窗寬一點時 Wiki 才會放在右側（現在先留在左邊）。"));
  if (!on) showPanel("wiki");
}

export function setRightOutline(shown: boolean): void {
  app.rightOutlineShown = shown;
  storage.save("outline-right", shown ? "shown" : "hidden");
  app.applyLayout();
  if (shown) {
    void renderBacklinks();
    updateActiveHeading();
  }
}

/**
 * 依設定把大綱面板移到右邊或放回左邊的側邊欄。
 * 面板連標籤名稱一起找：文件標題也有 id（`# Outline Right` 是 `outline-right`），只用 id 會找到預覽裡的標題。
 */
export function placeOutline(): void {
  const panel = app.$("section#panel-outline");
  const right = app.$("aside#outline-right");
  const onRight = outlinePlacedRight();
  const outlineTab = app.$<HTMLButtonElement>("#side-tab-outline");
  if (onRight && panel.parentElement !== right) {
    // 右側欄裡大綱放上面（Wiki 也在右側時排在下面）。
    right.prepend(panel);
    panel.hidden = false;
    outlineTab.hidden = true;
    if (app.sidePanel === "outline") showPanel("files", false);
    void renderBacklinks();
    updateActiveHeading();
  } else if (!onRight && panel.parentElement === right) {
    app.$("#panel-files").after(panel);
    outlineTab.hidden = false;
    panel.hidden = app.sidePanel !== "outline";
  }
  placeWiki(right);
  syncRightTabs();
  const drawer = rightDrawerOn();
  right.classList.toggle("right-drawer", drawer);
  right.hidden = !(rightColumnOn() || drawer);
}

/** 依設定把 Wiki 面板移到右側欄或放回左邊的側邊欄。 */
function placeWiki(right: HTMLElement): void {
  const panel = app.$("section#panel-wiki");
  const tab = app.$("#side-tab-wiki");
  const onRight = wikiPlacedRight();
  if (onRight && panel.parentElement !== right) {
    right.append(panel);
    panel.hidden = false;
    // 標出 Wiki 在右側（不用 hidden：連線狀態也用它）：右側欄開著時圖示列不顯示 Wiki 的圖示，
    // 右側欄收起來時才顯示，按一下打開右側欄（見 styles.css 的 `.placed-right`）。
    tab.classList.add("placed-right");
    if (app.sidePanel === "wiki") showPanel("workitems", false);
    if (app.rightOutlineShown) wikiPanel?.shown();
  } else if (!onRight && panel.parentElement === right) {
    app.$("#panel-workitems").after(panel);
    tab.classList.remove("placed-right");
    panel.hidden = app.sidePanel !== "wiki";
  }
  const tabLabel = onRight ? t("Wiki（在右側欄；按一下打開 Wiki，游標移到搜尋框）") : t("Wiki（Azure DevOps）");
  tab.title = tabLabel;
  tab.setAttribute("aria-label", tabLabel);
  const dock = document.getElementById("wiki-dock");
  if (dock) {
    const label = onRight ? t("移回左邊的側邊欄") : t("移到右側（和左邊的面板同時開著）");
    dock.title = label;
    dock.setAttribute("aria-label", label);
    dock.replaceChildren(icon(onRight ? "panel-left" : "panel-right"));
    dock.hidden = !onRight && !wideQuery.matches;
  }
}

/**
 * 要開的面板圖示還沒出現（Azure DevOps、GitHub 要等連線讀到，Git 要等狀態讀到）時先顯示檔案，
 * 記在這裡；圖示出現後再切回來（例如上次關閉時開著 Azure DevOps，下次啟動仍然回到它）。
 */
export let pendingPanel: SidePanel | null = null;

/** 面板的圖示不能用了（例如中斷連線）：先換到檔案，圖示再出現時切回來。 */
export function panelUnavailable(panel: SidePanel): void {
  // 圖示已經藏起來，showPanel 會改開檔案並記住原本要的面板。
  if (app.sidePanel === panel) showPanel(panel, false);
}

/** 面板的圖示出現了：剛才因為還不能用而沒開成，現在切過去。 */
export function panelAvailable(panel: SidePanel): void {
  if (pendingPanel === panel) showPanel(panel, false);
}

/**
 * 切換側邊欄的面板。`reveal`：側邊欄收著時打開（啟動時還原面板不打開）。
 * `focusInput`：從圖示列或指令打開搜尋、標籤面板時，游標直接放進輸入框（其他面板不動焦點）。
 */
export function showPanel(panel: SidePanel, reveal = true, focusInput = false): void {
  const requested = panel;
  if (panel === "git" && app.$("#side-tab-git").hidden) panel = "files";
  if ((panel === "workitems" || panel === "wiki" || panel === "notifications") && app.$(`#side-tab-${panel}`).hidden) panel = "files";
  // 不能用而改開檔案時不記住（下次啟動仍然開原本要的面板）。
  pendingPanel = panel === requested ? null : requested;
  // 大綱在右邊時一直顯示，不用切換左邊的側邊欄。
  if (panel === "outline" && outlinePlacedRight()) {
    // 要看大綱（指令、快速鍵）：右側欄切到大綱那一頁；啟動時還原等自動的切換不動使用者選的分頁。
    if (!app.rightOutlineShown) setRightOutline(true);
    if (reveal) selectRightTab("outline");
    else updateActiveHeading();
    return;
  }
  // Wiki 在右側時一直顯示（右側欄收起來時打開），不用切換左邊的側邊欄。
  if (panel === "wiki" && wikiPlacedRight()) {
    if (!app.rightOutlineShown) setRightOutline(true);
    if (reveal) selectRightTab("wiki");
    wikiPanel?.shown();
    // 從圖示列打開：和搜尋、標籤面板一樣，游標直接放進搜尋框。
    if (focusInput) {
      // 搜尋框收合著時先展開。
      showFilters("wiki");
      wikiPanel?.focusSearch();
    }
    return;
  }
  app.sidePanel = panel;
  if (!pendingPanel) storage.save("side-panel", panel);
  for (const tab of app.sideTabs) {
    const on = tab.dataset.panel === panel;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    if (tab.dataset.panel === "outline" && outlinePlacedRight()) continue;
    if (tab.dataset.panel === "wiki" && wikiPlacedRight()) continue;
    app.$(`#panel-${tab.dataset.panel}`).hidden = !on;
  }
  if (reveal && !app.outlineShown) app.setOutline(true);
  if (panel === "outline") updateActiveHeading();
  if (panel === "workitems") workItemsPanel?.shown();
  if (panel === "notifications") notificationsShown();
  if (panel === "wiki") wikiPanel?.shown();
  if (panel === "search" && app.searchStale) {
    app.searchStale = false;
    searchPanel?.rerun();
  }
  refreshIndexPanels();
  if (focusInput && app.outlineShown) {
    if (panel === "search") searchPanel?.focus();
    if (panel === "tags") tagsPanel.focus();
  }
}

/** 沒開資料夾時，檔案面板列出幾個專案（側邊欄比起始頁有空間，列得比較多）。 */
const FILES_PANEL_PROJECTS = 10;

/** 遠端連線的位置：主機與路徑（例如 `ssh.test › home › me`）；網址看不懂時照原樣。 */
function remoteWhere(url: string): string {
  try {
    const u = new URL(url);
    return [u.host, ...decodeURIComponent(u.pathname).split("/").filter(Boolean)].join(" › ");
  } catch {
    return url;
  }
}

/** 檔案面板的一列：左邊的標示、名稱（後面可以接小標籤），下面一行淡色的位置。 */
function filesRow(mark: Element, name: string, where: string, title: string, run: () => void, badges: Element[] = []): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.title = title;
  const line = Object.assign(document.createElement("span"), { className: "files-row-name" });
  line.append(Object.assign(document.createElement("span"), { textContent: name }), ...badges);
  b.append(mark, line, Object.assign(document.createElement("small"), { className: "files-row-where", textContent: where }));
  b.addEventListener("click", run);
  return b;
}

/**
 * 沒有開啟資料夾時的檔案面板：最上面是最近的專案（和起始頁同一份清單、同樣的順序，用自訂的名稱與顏色，
 * 下面一行是位置；記住的遠端連線也列在這裡），接著是「開啟資料夾…」「新專案…」，最後是其他方式
 * （下載儲存庫、連線到遠端資料夾）。還沒有專案時，最上面改成一句說明。
 */
export async function renderFilesEmpty(): Promise<void> {
  const box = app.$("#files-empty");
  app.$("#files-head").hidden = !app.workspaceRoot;
  box.hidden = !!app.workspaceRoot;
  if (app.workspaceRoot) return;
  if (!desktop) {
    const p = document.createElement("p");
    p.textContent = t("開啟資料夾、管理檔案與搜尋整個資料夾需要桌面版（Windows，免安裝）。");
    const a = Object.assign(document.createElement("a"), {
      className: "btn",
      href: app.DOWNLOAD_URL,
      textContent: t("下載桌面版"),
    });
    box.replaceChildren(p, a);
    return;
  }
  const command = (id: string) => () => void commands.run(id).catch(reportError);
  const button = (iconName: string, label: string, id: string, primary = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = primary ? "btn btn-primary" : "btn";
    b.append(icon(iconName), label);
    b.addEventListener("click", command(id));
    return b;
  };
  // 專案清單讀到之前先空著（讀得很快），免得說明一閃而過。
  const top = Object.assign(document.createElement("div"), { className: "files-projects" });
  const main = document.createElement("div");
  main.className = "files-main";
  main.append(button("folder-open", t("開啟資料夾…"), "open-folder", true), button("folder-plus", t("新專案…"), "new-project"));
  const other = document.createElement("ul");
  other.className = "files-other";
  for (const source of app.projectUi!.repoSources()) {
    const b = document.createElement("button");
    b.type = "button";
    // 狀態（還沒登入、帳號）放在名稱下面一行，和上面的專案一樣。
    const label = Object.assign(document.createElement("span"), { className: "repo-label" });
    label.append(Object.assign(document.createElement("span"), { textContent: source.title.replace(/…$/, "") }), repoNoteEl(source));
    b.append(icon(source.icon), label);
    b.addEventListener("click", () => source.run());
    const li = document.createElement("li");
    li.append(b);
    other.append(li);
  }
  if (app.features.remote) {
    for (const [iconName, label, id] of [
      ["cloud", t("連線到 WebDAV"), "connect-webdav"],
      ["server", t("用 SSH 連線"), "connect-ssh"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.append(icon(iconName), label);
      b.addEventListener("click", command(id));
      const li = document.createElement("li");
      li.append(b);
      other.append(li);
    }
  }
  const otherHead = document.createElement("h3");
  otherHead.textContent = t("其他方式");
  box.replaceChildren(top, main, ...(other.children.length ? [otherHead, other] : []));

  const [projects, conns] = await Promise.all([
    app.projectUi!.refresh(),
    app.features.remote ? desktop.davConnections().catch(() => []) : [],
  ]);
  if (app.workspaceRoot || !top.isConnected) return;
  const folders = projects.slice(0, FILES_PANEL_PROJECTS);
  if (!folders.length && !conns.length) {
    const p = document.createElement("p");
    p.textContent = t("開啟一個資料夾，就能在這裡瀏覽、新增、重新命名檔案，也能搜尋整個資料夾的內容。");
    top.replaceChildren(p);
    return;
  }
  const head = document.createElement("div");
  head.className = "files-projects-head";
  const h = document.createElement("h3");
  h.textContent = t("最近的專案");
  head.append(h);
  if (projects.length) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "files-all-projects";
    more.append(t("全部專案"), icon("chevron-right"));
    more.title = t("全部專案…");
    more.addEventListener("click", command("project-overview"));
    head.append(more);
  }
  const list = document.createElement("ul");
  list.className = "recent-list files-project-list";
  for (const p of folders) {
    const dot = Object.assign(document.createElement("span"), { className: "project-dot" });
    if (p.color) dot.dataset.color = p.color;
    const { name, where } = projectLabel(p.path, p.label);
    const li = document.createElement("li");
    li.append(filesRow(dot, name, where, displayPath(p.path), () => void openRecentFolder(p.path), p.comet ? [cometBadge()] : []));
    list.append(li);
  }
  for (const c of conns) {
    const title = c.kind === "ssh" ? c.url : t("{url}（{user}）", { url: c.url, user: c.username });
    const badge = Object.assign(document.createElement("span"), { className: "files-kind-badge", textContent: c.kind === "ssh" ? "SSH" : "WebDAV" });
    const li = document.createElement("li");
    const x = document.createElement("button");
    x.type = "button";
    x.className = "recent-forget";
    x.title = t("從清單移除（也會刪除記住的密碼）");
    x.setAttribute("aria-label", t("移除「{name}」", { name: c.name }));
    x.append(icon("x"));
    x.addEventListener("click", () => void desktop!.davForget(c.id).then(renderFilesEmpty).catch(reportError));
    li.append(filesRow(icon(c.kind === "ssh" ? "server" : "cloud"), c.name, remoteWhere(c.url), title, () => void openRemote(c), [badge]), x);
    list.append(li);
  }
  top.replaceChildren(head, list);
}

export const davDialog = desktop ? new WebDavDialog(desktop) : null;
export const sshDialog = desktop ? new SshDialog(desktop) : null;

/** 原生端在遠端檔案的連線沒有連上時回傳的錯誤開頭。 */
export const NOT_CONNECTED = [t("還沒有連線到遠端資料夾"), t("這個檔案屬於另一個遠端連線")];

/** 遠端檔案所屬的連線目前沒有連上：提示重新連線（不自動跳出對話框打斷）。 */
export async function suggestReconnect(path: string, message: (name: string) => string, label = t("重新連線")): Promise<boolean> {
  const id = remoteId(path);
  const c = (await desktop?.davConnections().catch(() => []))?.find((x) => x.id === id);
  if (!c) return false;
  toast(message(c.name), {
    duration: 15000,
    action: { label, run: () => void openRemote(c).catch(reportError) },
  });
  return true;
}

/** 開啟已儲存的遠端連線（WebDAV 或 SSH）；沒有記住密碼時先詢問。 */
export async function openRemote(c: Pick<DavConnection, "id" | "kind" | "name" | "url" | "username">): Promise<void> {
  if (!desktop || !davDialog || !sshDialog) return;
  const root = remoteRoot(c);
  let folder: Folder | null;
  try {
    // SSH 主機金鑰不在 known_hosts 裡（例如被刪掉了）時，原生端用系統的對話框再確認一次。
    folder = await desktop.reopenFolder(root);
  } catch (e) {
    const message = String(e instanceof Error ? e.message : e);
    // 使用者在系統的對話框沒有信任主機金鑰。
    if (message === HOSTKEY_DECLINED) return;
    const jump = jumpPasswordHost(message);
    if (message !== "NEED_PASSWORD" && jump === null) throw e;
    folder =
      c.kind === "ssh"
        ? await sshDialog.open({ passwordOnly: true, host: c.url, username: c.username, root, name: c.name, jump: jump ?? undefined })
        : await davDialog.open({ passwordOnly: true, url: c.url, username: c.username, id: c.id });
  }
  if (!folder) return;
  await setWorkspace(folder);
  showPanel("files");
  await reloadRemoteDocs(folder.path);
}

export async function setWorkspace(folder: Folder | null): Promise<void> {
  // 換到另一個專案：分頁也換成那個專案的（關掉資料夾時分頁留著）。
  if (folder && (app.tabScope === null || !samePath(app.tabScope, folder.path))) await switchTabs(folder.path);
  app.workspaceRoot = folder;
  refreshTitlePins();
  app.fileListCache = null;
  if (folder) storage.save("workspace", folder.path);
  else storage.remove("workspace");
  await app.renderProjectName();
  refreshCometGuards(); // 讀到專案清單後才知道是不是 COMET 專案：開著的設定檔跟著鎖上
  refreshTitlePins(); // 讀到專案名稱之後再一次：釘在標題列的按鈕，提示裡的專案名稱跟著換（「在 Codex 開啟「產品筆記」」）
  await app.fileTree?.setRoot(folder?.path ?? null, folder?.name, folder ? loadProjectView(folder.path).expanded : []);
  app.treeActive = app.cur.fileHandle?.path ?? null;
  await app.fileTree?.setActive(app.treeActive);
  await renderFilesEmpty();
  void gitPanel?.refresh();
  assistantContextChanged();
  batchFolderChanged();
}

/**
 * 換成另一個專案的分頁：先記下目前的分頁（沒存的內容留在草稿裡，切回來還在），
 * 再還原那個專案上次開著的分頁。從「沒有開啟資料夾」換過去時，開著的檔案和沒存的分頁一起帶過去。
 */
async function switchTabs(scope: string): Promise<void> {
  app.flushDraft();
  if (autoSavePending()) await autoSaveNow();
  if (app.review.active) app.review.finish();
  app.persistSession();
  const carry = app.tabScope === null ? app.docs.filter((d) => d.dirty || d.fileBacked) : [];
  if (app.tabScope === null) {
    for (const d of app.docs) if (!carry.includes(d)) dropDraft(d.id);
    storage.remove("tabs");
  }
  app.tabScope = scope;
  storage.save("tab-scope", scope);
  const saved = loadSession(scope);
  const next = app.docsFrom(saved);
  const fresh = [...next];
  for (const d of carry) {
    const path = app.docPath(d);
    if (!next.some((n) => n.id === d.id || (path && n.path && samePath(n.path, path)))) next.push(d);
  }
  if (!next.length) next.push(app.makeDoc({ name: t("未命名.md"), kind: "markdown" }));
  const target = next.find((d) => d.id === saved?.activeId) ?? (next.includes(app.active) ? app.active : next[0]);
  app.docs = next;
  if (target === app.active) {
    app.persistSession();
    app.renderTabs();
  } else {
    app.activate(target);
  }
  // 分頁收起來的期間檔案可能被改過：重新讀一次（和啟動時一樣）。
  if (app.docsLoaded) void reloadDocs(fresh);
}

/**
 * 關閉目前的專案：分頁收起來（和切換專案一樣記住，沒存的內容留在草稿裡，下次開啟這個專案時還原），
 * 換成一個空白分頁，檔案樹回到「開啟資料夾」的畫面。`quiet`：不顯示「已關閉」的通知（刪除專案時用）。
 */
export async function closeProject(quiet = false): Promise<void> {
  const folder = app.workspaceRoot;
  if (!folder || !desktop) return;
  const name = app.projectUi?.current?.label ?? folder.name;
  app.flushDraft();
  if (autoSavePending()) await autoSaveNow();
  if (app.review.active) app.review.finish();
  app.persistSession();
  await desktop.closeFolder();
  app.tabScope = null;
  storage.remove("tab-scope");
  storage.remove("tabs");
  const blank = app.makeDoc({ name: t("未命名.md"), kind: "markdown" });
  app.docs = [blank];
  app.activate(blank);
  app.persistSession();
  app.renderTabs();
  await setWorkspace(null);
  if (!quiet) announce(t("已關閉「{name}」。分頁都記住了，下次開啟這個專案會還原", { name }));
}

export async function openRecentFolder(path: string): Promise<void> {
  try {
    await setWorkspace(await desktop!.reopenFolder(path));
    showPanel("files");
  } catch (e) {
    reportError(e);
    await renderFilesEmpty(); // 找不到的資料夾已從清單移除
  }
}

/** 這次開過的遠端 PDF、Office 文件：遠端路徑 → 下載到本機暫存資料夾的位置。 */
const remoteViewed = new Map<string, Promise<string>>();

/** 開啟（或切換到）指定路徑的檔案，可再跳到指定的行與欄。 */
export async function openPath(path: string, line?: number, column?: number): Promise<void> {
  // 圖片不是文字檔：在唯讀的分頁裡檢視。
  if (isImageName(path)) return showImage(path);
  // PDF、Word、Excel、PowerPoint、郵件：在分頁裡唯讀檢視。遠端資料夾（WebDAV、SSH）裡的先下載到暫存資料夾。
  if ((isPdfName(path) || officeKind(path)) && desktop) {
    const d = desktop;
    let shown = path;
    const opts: { label?: string; linkable?: boolean; openExternally?: () => Promise<void>; local?: string; editable?: boolean } = {};
    if (isRemote(path)) {
      // 同一份遠端檔案這次開過就用下載好的那一份（切換分頁、再點一次不重新下載）。
      let got = remoteViewed.get(path);
      if (!got) {
        const progress = progressToast(t("正在下載「{name}」…", { name: basename(path) }));
        got = d.davViewFile(path).finally(() => progress.dismiss());
        remoteViewed.set(path, got);
        got.catch(() => remoteViewed.delete(path));
      }
      const local = (shown = await got);
      Object.assign(opts, { label: displayPath(dirname(path)), linkable: false, openExternally: () => d.openWithDefault(local) });
    } else {
      // 本機、網路磁碟上的大檔案：先複製到本機的暫存資料夾（顯示進度，可以取消或改用預設的程式開啟；
      // 很大的先問），分頁讀那一份；分頁的 key、標頭、連結仍然是原本的路徑。小檔案照舊直接開。
      const local = await localForViewing(path);
      if (local === null) return;
      if (local !== path) opts.local = local;
      // 目前開啟的資料夾（專案）裡的 Excel 檔可以在內建檢視裡修改並存回。
      if (app.workspaceRoot && isInside(path, app.workspaceRoot.path)) opts.editable = true;
    }
    return isPdfName(path) ? showPdf(shown, opts) : showOffice(shown, opts);
  }
  // ZIP 壓縮檔：開一個分頁列出裡面的檔案（遠端資料夾裡的不支援）。
  if (isZipName(path) && desktop && !isRemote(path)) return showLocalZip(path);
  const existing = app.tabForPath(path);
  if (existing) app.activate(existing);
  else if (desktop) app.openOpenedFile(fromDesktop(await desktop.reopenFile(path)));
  if (line) {
    if (app.view === "preview") app.setView("split");
    app.editor.reveal(line, column);
  }
  if (app.narrowQuery.matches) app.setOutline(false);
}

/** 檔案樹右鍵選單與快速鍵的動作。 */
/** 從電腦上傳檔案到遠端資料夾（SSH、WebDAV）。 */
export async function uploadFiles(dir: string, files: File[]): Promise<void> {
  if (!desktop || !app.fileTree || !files.length) return;
  const progress = toast(t("上傳中…（{n} 個檔案）", { n: files.length }), { duration: 600_000 });
  let done = 0;
  try {
    for (const f of files) {
      await desktop.davUpload(dir, f.name, await f.arrayBuffer());
      done++;
    }
  } finally {
    progress.dismiss();
    app.fileListCache = null;
    await app.fileTree.refresh([dir]);
  }
  announce(done === 1 ? t("已上傳「{name}」", { name: files[0].name }) : t("已上傳 {n} 個檔案", { n: done }));
}

/** 選電腦上的檔案上傳到遠端資料夾。 */
function pickAndUpload(dir: string): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.addEventListener("change", () => void uploadFiles(dir, [...(input.files ?? [])]).catch(reportError));
  input.click();
}

/**
 * 重新命名檔案或資料夾（檔案面板的「重新命名」、在分頁上改已經存成檔案的文件都走這裡）：改磁碟上的名稱，
 * 開著的分頁跟著換到新路徑與新名稱，再問要不要更新其他文件裡連到它的連結。
 */
export async function renameEntry(entry: Entry, name: string): Promise<void> {
  const d = desktop;
  if (!d) return;
  // COMET 的檔案（例如 AGENTS.md、docs/spec）：改名前多問一次。
  const comet = cometChangeWarning(entry.path, "rename");
  if (comet) {
    const choice = await choose(t("要改名 COMET 的檔案嗎？"), comet, [
      { id: "rename", label: t("仍要改名"), danger: true },
      { id: "cancel", label: t("取消"), primary: true },
    ]);
    if (choice !== "rename") return;
  }
  const parent = dirname(entry.path);
  // 改名前記下各文件的連結，改名後才知道哪些要更新。
  // 不在開啟的資料夾裡的檔案（自己另外開的）：資料夾裡的文件不會連到它，不用查連結、也不用更新檔案樹。
  const local = !isRemote(entry.path) && !!app.workspaceRoot && isInside(entry.path, app.workspaceRoot.path);
  const before = local ? await indexedDocs().catch(() => []) : [];
  app.fileListCache ??= local && app.workspaceRoot ? await d.listFiles(app.workspaceRoot.path).catch(() => []) : app.fileListCache;
  const filesBefore = markdownFiles(app.fileListCache ?? []);
  const to = await d.renameEntry(entry.path, name);
  // 已開啟的分頁（含改名資料夾底下的檔案）改用新路徑。
  app.stash();
  for (const doc of app.docs) {
    const moved = doc.path && rebase(doc.path, entry.path, to);
    if (!moved) continue;
    doc.path = moved;
    if (doc.path === to) doc.name = basename(to);
    doc.handle = desktopHandle(moved, basename(moved));
  }
  ({ name: app.cur.fileName, handle: app.cur.fileHandle } = app.active);
  // 左側圖示列上的檔案捷徑也換到新路徑。
  renameFileShortcuts(entry.path, to);
  refreshCometGuards();
  if (isRemote(entry.path) || local) app.fileListCache = null;
  app.persistSession();
  renderSaveState();
  app.renderTabs();
  if (isRemote(entry.path) || local) await app.fileTree?.refresh([parent]);
  if (local && (entry.isDir || /\.(md|markdown)$/i.test(entry.path))) await updateLinksAfterRename(entry.path, to, before, filesBefore);
}

/**
 * 在檔案樹把檔案或資料夾拖到另一個資料夾：移到那裡（名稱不變）。開著的分頁、左側圖示列的捷徑跟著換到新路徑，
 * 再問要不要更新其他文件裡連到它的連結（和改名一樣）。
 */
export async function moveEntry(entry: Entry, dir: string): Promise<void> {
  const d = desktop;
  if (!d || !app.workspaceRoot || isRemote(entry.path)) return;
  const comet = cometChangeWarning(entry.path, "move");
  if (comet) {
    const choice = await choose(t("要移動 COMET 的檔案嗎？"), comet, [
      { id: "move", label: t("仍要移動"), danger: true },
      { id: "cancel", label: t("取消"), primary: true },
    ]);
    if (choice !== "move") return;
  }
  const from = dirname(entry.path);
  const before = await indexedDocs().catch(() => []);
  app.fileListCache ??= await d.listFiles(app.workspaceRoot.path).catch(() => []);
  const filesBefore = markdownFiles(app.fileListCache ?? []);
  const to = await d.moveEntry(entry.path, dir);
  if (to === entry.path) return;
  app.stash();
  for (const doc of app.docs) {
    const moved = doc.path && rebase(doc.path, entry.path, to);
    if (!moved) continue;
    doc.path = moved;
    doc.handle = desktopHandle(moved, basename(moved));
  }
  ({ name: app.cur.fileName, handle: app.cur.fileHandle } = app.active);
  renameFileShortcuts(entry.path, to);
  refreshCometGuards();
  app.fileListCache = null;
  app.persistSession();
  renderSaveState();
  app.renderTabs();
  await app.fileTree?.refresh([from, dir]);
  if (entry.isDir || /\.(md|markdown)$/i.test(entry.path)) await updateLinksAfterRename(entry.path, to, before, filesBefore);
}

/**
 * 在分頁上改已經存成檔案的文件：和檔案面板一樣，只能改目前開啟的資料夾（本機或遠端）裡的檔案；
 * 不行時說明原因，回傳 false。
 */
/**
 * 存檔建立了新檔案（第一次存檔、另存新檔）：原生端的監看把自己存的檔案當成「內容沒變」而不通知，
 * 檔案樹和待辦、標籤的索引要在這裡自己更新。覆蓋原檔（路徑沒變）不用。
 */
export function fileSaved<H extends { path?: string | null } | null>(before: string | null | undefined, handle: H): H {
  const after = handle?.path;
  if (after && after !== before) {
    app.fileListCache = null;
    refreshIndexPanels(300);
    void app.fileTree?.refresh([dirname(after)]).catch(reportError);
  }
  return handle;
}

export function canRenameFile(path: string | null): boolean {
  // 桌面版：存成檔案的文件都可以改（目前開啟的資料夾裡的，或自己開過的其他檔案；原生端會再確認）。
  // 遠端資料夾的檔案只有在開著的那個遠端資料夾裡才能改。
  if (desktop && path && (!isRemote(path) || (app.workspaceRoot && isInside(path, app.workspaceRoot.path)))) return true;
  if (!desktop) toast(t("網頁版無法重新命名已經存成檔案的文件；可以用「另存新檔」存成新的名稱。"));
  else toast(t("「{name}」不在目前開啟的遠端資料夾裡，無法重新命名；可以用「另存新檔」存成新的名稱。", { name: basename(path ?? "") }));
  return false;
}

export async function treeAction(action: TreeAction, entry: Entry): Promise<void> {
  const d = desktop;
  if (!d || !app.fileTree) return;
  switch (action) {
    case "upload":
      pickAndUpload(entry.path);
      break;
    case "download": {
      const saved = await d.davDownload(entry.path);
      if (saved) toast(t("已下載到「{path}」", { path: saved }), { tone: "success" });
      break;
    }
    case "new-file":
    case "new-folder": {
      const isDir = action === "new-folder";
      // 新檔案要自己取名（預設不填「未命名.md」：照著按 Enter 會真的在磁碟上留下一個「未命名.md」）；空白就取消。
      let name = await app.fileTree.promptName(entry.path, isDir ? t("新資料夾") : "", isDir ? "folder" : "file", undefined, isDir ? "" : t("檔案名稱，例如 會議紀錄.md"));
      if (!name) return;
      if (!isDir && !name.includes(".")) name += ".md";
      const path = await d.createEntry(entry.path, name, isDir);
      app.fileListCache = null;
      await app.fileTree.refresh([entry.path]);
      if (!isDir) await openPath(path);
      break;
    }
    case "rename": {
      const name = await app.fileTree.promptName(dirname(entry.path), entry.name, "rename", entry.path);
      if (!name || name === entry.name) return;
      await renameEntry(entry, name);
      break;
    }
    case "trash": {
      app.stash();
      const affected = app.docs.filter((doc) => doc.path && isInside(doc.path, entry.path));
      const what = entry.isDir ? t("資料夾「{name}」和裡面所有的檔案", { name: entry.name }) : t("「{name}」", { name: entry.name });
      const note = affected.some((doc) => doc.dirty) ? t("已開啟的分頁會保留內容，但有尚未存檔的變更。") : "";
      // 遠端資料夾沒有資源回收筒：講清楚是永久刪除。
      const remote = isRemote(entry.path);
      // COMET 的檔案：說明會動到哪些，按鈕改成「仍要…」，預設是取消。
      const comet = cometChangeWarning(entry.path, "trash");
      const choice = remote
        ? await choose(t("永久刪除？"), t("要刪除{what}嗎？遠端資料夾沒有資源回收筒，刪除後無法復原。{note}", { what, note }), [
            { id: "trash", label: t("永久刪除"), danger: true },
            { id: "cancel", label: t("取消"), primary: true },
          ])
        : comet
          ? await choose(t("要刪除 COMET 的檔案嗎？"), comet + t("要把{what}移到資源回收筒嗎？之後可以從資源回收筒還原。{note}", { what, note }), [
              { id: "trash", label: t("仍要移到資源回收筒"), danger: true },
              { id: "cancel", label: t("取消"), primary: true },
            ])
          : await choose(t("移到資源回收筒？"), t("要把{what}移到資源回收筒嗎？之後可以從資源回收筒還原。{note}", { what, note }), [
              { id: "trash", label: t("移到資源回收筒"), danger: true },
              { id: "cancel", label: t("取消") },
            ]);
      if (choice !== "trash") return;
      await d.trashEntry(entry.path);
      for (const doc of affected) doc.missing = true;
      app.fileListCache = null;
      app.renderTabs();
      await app.fileTree.refresh([dirname(entry.path)]);
      announce(remote ? t("已刪除「{name}」", { name: entry.name }) : t("已把「{name}」移到資源回收筒", { name: entry.name }));
      break;
    }
    case "reveal":
      await d.revealEntry(entry.path);
      break;
    case "copy-path":
      await navigator.clipboard.writeText(entry.path);
      toast(t("已複製路徑"), { duration: 1500 });
      break;
    case "insert-link":
      // 相對於目前文件的 Markdown 連結（沒有文件時是完整路徑）；圖片用圖片語法。
      insertAtCursor((isImageName(entry.name) ? imageMarkdown : fileLink)(entry.path, app.cur.fileHandle?.path));
      announce(t("已插入「{name}」的連結", { name: entry.name }));
      break;
  }
}

function rootEntry(): Entry | null {
  return app.workspaceRoot && { path: app.workspaceRoot.path, name: app.workspaceRoot.name, isDir: true };
}

export function initWorkspaceUi(): void {
  // 檔案樹：拖到另一個資料夾就移動（本機的專案）。
  app.fileTree?.extend({ move: (entry, dir) => void moveEntry(entry, dir).catch(reportError) });
  window.addEventListener("focus", () => {
    if (Date.now() - indexScannedAt < 60_000) return;
    app.indexStale = true;
    refreshIndexPanels(200);
  });
  tasksPanel = new TasksPanel(app.$("#tasks-host"), {
    docs: indexedDocs,
    open: (doc, line) => openIndexed(doc, line),
    async toggle(item, done) {
      const tab = tabOfIndexed(item.doc);
      if (tab) {
        if (tab !== app.active) app.activate(tab);
        const doc = app.editor.view.state.doc;
        if (item.line > doc.lines) throw new Error(t("這一行已經不是待辦了，請重新整理"));
        const line = doc.line(item.line);
        const next = setTaskLine(line.text, done);
        if (next === null) throw new Error(t("這一行已經不是待辦了，請重新整理"));
        app.editor.view.dispatch({ changes: { from: line.from, to: line.to, insert: next }, userEvent: "input.task" });
        return;
      }
      const path = item.doc.path!;
      const text = await docIndex.text(item.doc);
      // 索引之後檔案可能被改過：那一行還是同一個待辦才勾選。
      const now = docInfo(text).tasks.find((x) => x.line === item.line);
      const next = now?.text === item.text ? setTaskDone(text, item.line, done) : null;
      if (next === null) throw new Error(t("這一行已經不是待辦了，請重新整理"));
      await desktop!.updateDoc(path, text, next);
      docIndex.remember(path, next);
    },
    emptyHint: () =>
      indexScope() === "folder"
        ? t("資料夾中沒有待辦事項。在文件中寫「- [ ] 要做的事」就會列在這裡，可以加上 @負責人 與截止日（例如 10/25）。")
        : desktop && !app.workspaceRoot
          ? t("開啟資料夾後，這裡會列出資料夾中所有文件的待辦；目前只看已開啟的分頁。")
          : t("這裡會列出已開啟分頁中的待辦。在文件中寫「- [ ] 要做的事」就會列在這裡，可以加上 @負責人 與截止日（例如 10/25）。"),
  });
  app.$("#tasks-refresh").addEventListener("click", () => {
    app.indexStale = true;
    void tasksPanel.refresh();
  });
  tagsPanel = new TagsPanel(app.$("#tags-host"), {
    docs: indexedDocs,
    open: (doc, line) => openIndexed(doc, line),
    text: (doc) => docIndex.text(doc),
    emptyHint: () =>
      indexScope() === "folder"
        ? t("資料夾中還沒有標籤。在文件中寫 #專案A、#KR2 這樣的標籤，就能在這裡依標籤找文件。")
        : t("這裡會列出已開啟分頁中的標籤；開啟資料夾後會列出資料夾中所有文件的標籤。"),
  });
  app.$("#tags-refresh").addEventListener("click", () => {
    app.indexStale = true;
    void tagsPanel.refresh();
  });
  for (const tab of app.sideTabs) {
    tab.title ||= tab.getAttribute("aria-label") ?? "";
    // 和 VS Code 一樣：再按一次目前的圖示會收起側邊欄。
    tab.addEventListener("click", () => {
      const panel = tab.dataset.panel as SidePanel;
      // Wiki 在右側欄：按一下就是「到 Wiki」：右側欄收著或 Wiki 那一區收合時打開，游標放進 Wiki 的搜尋框；
      // 不會收起整個右側欄（連大綱一起收掉）。要收右側欄用右側欄的按鈕或 Ctrl+Alt+B。
      if (panel === "wiki" && wikiPlacedRight()) showPanel(panel, true, true);
      else if (panel === app.sidePanel && app.outlineShown) app.setOutline(false);
      else showPanel(panel, true, true);
    });
  }
  app.$(".activity-tabs").addEventListener("keydown", (e) => {
    // 依畫面上的順序（使用者可以調整），略過隱藏的圖示。
    const tabs = [...app.$(".activity-tabs").querySelectorAll<HTMLButtonElement>("[role=tab]")].filter(
      // 畫面上看不到的也略過（Wiki 在右側欄、右側欄開著時，Wiki 的圖示不顯示）。
      (t) => !t.hidden && !t.classList.contains("user-hidden") && t.getClientRects().length > 0,
    );
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0 || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    const next = tabs[(i + (e.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length];
    next.focus();
    showPanel(next.dataset.panel as SidePanel);
  });
  app.$("#tree-new-file").addEventListener("click", () => {
    const root = rootEntry();
    if (root) void treeAction("new-file", root).catch(reportError);
  });
  app.$("#tree-new-folder").addEventListener("click", () => {
    const root = rootEntry();
    if (root) void treeAction("new-folder", root).catch(reportError);
  });
  app.$("#tree-refresh").addEventListener("click", () => {
    app.fileListCache = null;
    void app.fileTree?.refresh().catch(reportError);
  });
  if (!desktop) {
    const p = document.createElement("p");
    p.className = "side-empty";
    // 「{keys}」換成快速鍵的 <kbd>。
    const [before, after] = t("搜尋整個資料夾的內容需要桌面版。要在目前的文件中尋找，請按 {keys}。").split("{keys}");
    p.textContent = before;
    p.append(Object.assign(document.createElement("kbd"), { textContent: formatKeys("Mod-f") }), after ?? "");
    app.$("#search-host").append(p);
  }
}
