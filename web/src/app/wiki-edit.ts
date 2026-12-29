/**
 * Wiki 共同編輯：編輯中定期檢查有沒有人改過；載入最新版時保留自己的修改。也負責在主要區域顯示 Wiki 頁面與工作項目。
 */
import { desktop, type AdoWiki, type AdoWikiPage } from "../desktop.ts";
import { timeAgo } from "../history-label.ts";
import { t } from "../i18n.ts";
import { issueFileName } from "../issue-doc.ts";
import { highlightPlugin } from "../plugins/highlight.ts";
import { mathPlugin } from "../plugins/math.ts";
import { mermaidPlugin } from "../plugins/mermaid.ts";
import { tablesPlugin } from "../plugins/tables.ts";
import { Preview, bigCodeBlock } from "../preview.ts";
import { blockRemoteImages } from "../remote-images.ts";
import { saveDraft } from "../session.ts";
import * as storage from "../storage.ts";
import { choose } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import { IssueView } from "../ui/issue-view.ts";
import { announce, copied, toast } from "../ui/toast.ts";
import { type WikiPageInfo, myChanges } from "../wiki-coedit.ts";
import { isWikiShortcut } from "../wiki-shortcuts.ts";
import { pageName, wikiMarkdown, wikiPageLink } from "../wiki-text.ts";
import { codeBlock, isDataFileName } from "../repo-links.ts";
import { openDiagram, copyDiagram, openUrl } from "./activity-bar.ts";
import { createWikiPage, deleteWikiPage, editWikiPage, finishWikiEdit, openRepoFileLink, repoImagesPlugin, showIssue, wikiServerEtag } from "./ado-files.ts";
import { openRemoteLink, wikiPageTree } from "./ado-links.ts";
import { linkWorkItemRefs } from "./work-item-refs.ts";
import { markPageHero } from "../ui/page-hero.ts";
import { followWikiLink } from "./wiki-page-links.ts";
import { reportError } from "./git-actions.ts";
import { insertLinkIntoDoc } from "./insert-link.ts";
import { hideItem, itemOpened } from "./item-tabs.ts";
import { offlineRefs, issueOffline } from "./offline-copies.ts";
import { openWikiHistory } from "./wiki-history.ts";
import { openWikiBacklinks } from "./wiki-backlinks.ts";
import { downloadWikiPage } from "./wiki-download.ts";
import { moveWikiPage } from "./wiki-move.ts";
import { workItemOpened } from "./work-item-updates.ts";
import { barShortcuts, toggleWikiShortcut, wikiPanel, workItemsPanel, markBarShortcuts } from "./work-items-panel.ts";
import type { Doc } from "../main.ts";
import { viewedFile } from "../item-tabs.ts";
import { chatgptButton, chatgptIssueHooks, setChatgptServerCheck } from "./chatgpt.ts";
import { app } from "./context.ts";
import { finishAttachmentEdit } from "./attachment-edit.ts";
import { setIssueFacts } from "./status-view.ts";
import { commands } from "./commands.ts";
import { sizeImages } from "../plugins/doc-links.ts";
import { renderOutline } from "./outline-list.ts";
import { renderSaveState, updateActiveHeading } from "./outline.ts";
import { workItemChipsPlugin } from "./work-item-chips.ts";


// 在 init 時建立。
let wikiBar: HTMLElement;
// 在 init 時建立。
let wikiMine: HTMLElement;
/** 狀態列的「完成編輯」（編輯 Wiki 頁面時出現）：換回閱讀。 */
let wikiDone: HTMLButtonElement;
/** 編輯中多久檢查一次伺服器上的版本。 */
const WIKI_CHECK_MS = 90_000;
/** 切回視窗、切換分頁時，距離上次檢查至少多久才再檢查。 */
const WIKI_RECHECK_MS = 20_000;
/** 伺服器上比開始編輯（或上次存回）時新的版本；按「稍後」後，同一個版本不再提示。 */
export const wikiNewer = new Map<string, { info: WikiPageInfo; dismissed: boolean }>();
export const wikiCheckedAt = new Map<string, number>();
/** 「我的修改」面板收合起來的分頁。 */
const wikiMineCollapsed = new Set<string>();
let adoMeName: Promise<string | null> | null = null;

/** 目前連線的使用者名稱（判斷最後修改的是不是自己）。 */
export function adoMe(): Promise<string | null> {
  adoMeName ??= desktop!
    .adoAccount()
    .then((a) => a?.name ?? null)
    .catch(() => null);
  return adoMeName;
}

/** 檢查 Wiki 分頁對應的頁面有沒有被別人改過（網路錯誤時不提示，下次再查）。 */
export async function checkWikiNewer(doc: Doc, force = false): Promise<void> {
  const target = doc.wiki;
  if (!target || !desktop) return;
  const last = wikiCheckedAt.get(doc.id) ?? 0;
  if (!force && Date.now() - last < WIKI_RECHECK_MS) return;
  wikiCheckedAt.set(doc.id, Date.now());
  const [info, me] = await Promise.all([desktop.adoWikiPageInfo(target).catch(() => null), adoMe()]);
  // 檢查期間存回了或分頁關掉了：以目前的版本為準。
  if (!info?.etag || !app.docs.includes(doc) || !doc.wiki) return;
  const newer = info.etag !== doc.wiki.etag && !(info.author && me && sameUser(info.author, me));
  if (!newer) wikiNewer.delete(doc.id);
  else if (wikiNewer.get(doc.id)?.info.etag !== info.etag) wikiNewer.set(doc.id, { info, dismissed: false });
  if (doc === app.active) renderWikiBar();
}

function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** 編輯中的 Wiki 頁面有新版本時，上方的提示列。 */
export function renderWikiBar(): void {
  wikiDone.hidden = !app.active.wiki && !app.active.attachment;
  const newer = app.active.wiki ? wikiNewer.get(app.active.id) : undefined;
  wikiBar.hidden = !newer || newer.dismissed;
  if (!newer || newer.dismissed) return;
  const { author, date } = newer.info;
  const at = date ? Date.parse(date) : NaN;
  const msg = document.createElement("p");
  msg.append(
    icon("users"),
    Object.assign(document.createElement("strong"), { textContent: t("這一頁有新版本") }),
    Object.assign(document.createElement("span"), {
      textContent:
        author && Number.isFinite(at)
          ? t("{who} {ago}存了新的內容（在你開始編輯之後）。", { who: author, ago: timeAgo(at) })
          : t("有人在你開始編輯之後存了新的內容。"),
    }),
  );
  const actions = document.createElement("div");
  actions.className = "wiki-bar-actions";
  const button = (label: string, run: () => Promise<void> | void, primary = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn${primary ? " btn-primary" : ""}`;
    b.textContent = label;
    b.addEventListener("click", () => void Promise.resolve(run()).catch(reportError));
    return b;
  };
  const doc = app.active;
  const dirty = app.hash(app.editor.text) !== app.cur.baseline;
  if (dirty) {
    actions.append(
      button(t("比較差異"), () => compareWikiLatest(doc), true),
      button(t("載入最新版，保留我的修改"), () => loadWikiLatest(doc)),
    );
  } else {
    actions.append(button(t("載入最新版"), () => loadWikiLatest(doc), true));
  }
  actions.append(
    button(t("稍後"), () => {
      newer.dismissed = true;
      renderWikiBar();
    }),
  );
  wikiBar.replaceChildren(msg, actions);
}

/** 讀伺服器上最新的內容與版本。 */
async function fetchWikiLatest(doc: Doc): Promise<{ content: string; etag: string | null }> {
  const target = doc.wiki!;
  const wiki = { id: target.wikiId, projectId: target.projectId, code: false, version: null } as AdoWiki;
  const page = await desktop!.adoWikiPage(wiki, target.path);
  return { content: page.content.replace(/\r\n?/g, "\n"), etag: page.etag };
}

/** 和伺服器上的最新版逐段比較（和存檔時發生衝突一樣，全部處理完會存回）。 */
async function compareWikiLatest(doc: Doc): Promise<void> {
  if (doc !== app.active) return;
  const latest = await fetchWikiLatest(doc);
  // 讀取期間切到別的分頁：不比較（不然會拿別份文件的內容來比）；提示列還在，切回來再按一次。
  if (doc !== app.active || !doc.wiki || app.review.active) return;
  if (latest.etag) wikiServerEtag.set(doc.id, latest.etag);
  wikiNewer.delete(doc.id);
  renderWikiBar();
  const started = app.review.start(latest.content, {
    title: t("與 Wiki 上的版本比較"),
    hint: t("逐段選擇要採用哪個版本，全部處理完會自動存檔。"),
    acceptLabel: t("採用伺服器版本"),
    rejectLabel: t("保留我的版本"),
    other: true,
    onFinish: () => void app.save(false, true).catch(reportError),
  });
  if (!started) toast(t("你的內容和 Wiki 上的最新版相同。"));
}

/**
 * 換成伺服器上的最新版；自己還沒存回的修改另外保留在「我的修改」面板，可以一段一段複製、插入回去
 * （也可以按 Ctrl+Z 回到換之前的內容）。`latest` 是已經讀到的最新版（存檔衝突時）。
 */
export async function loadWikiLatest(doc: Doc, latest?: { content: string; etag: string | null }): Promise<void> {
  if (doc !== app.active) return;
  // 比較差異還沒處理完：結束比較會存檔，先讓使用者處理完。
  if (app.review.active) {
    toast(t("請先處理完目前的比較差異。"));
    return;
  }
  latest ??= await fetchWikiLatest(doc);
  // 讀取期間切到別的分頁：不換（不然換掉的是別份文件）；提示列還在，切回來再按一次。
  if (doc !== app.active || !doc.wiki || app.review.active) return;
  if (!latest.etag) throw new Error(t("伺服器沒有提供這一頁的版本，無法確認存回時有沒有蓋掉別人的修改，所以不能在這裡編輯。"));
  const mine = app.editor.text;
  const base = storage.load(`wiki-base:${doc.id}`);
  const kept = app.hash(mine) !== app.cur.baseline && mine !== latest.content;
  if (kept) {
    storage.save(`wiki-mine:${doc.id}`, JSON.stringify({ text: mine, base, at: Date.now() }));
    wikiMineCollapsed.delete(doc.id);
  }
  app.editor.replaceAll(latest.content, { userEvent: "input.reload", isolate: true });
  wikiServerEtag.delete(doc.id);
  wikiNewer.delete(doc.id);
  doc.wiki = { ...doc.wiki!, etag: latest.etag };
  storage.save(`wiki-base:${doc.id}`, latest.content);
  app.setBaseline(latest.content, true);
  renderSaveState();
  app.renderTabs();
  renderWikiBar();
  renderWikiMine();
  // 內容換成最新版就看得到：只有保留了你的修改時才說明在哪裡。
  if (kept)
    toast(t("已載入 Wiki 上的最新版。你的修改保留在上方的「我的修改」，可以複製或插入回去；按 Ctrl+Z 可以回到你原本的內容。"), {
      tone: "success",
      duration: 10000,
    });
  else announce(t("已載入 Wiki 上的最新版。"));
}

interface WikiMine {
  text: string;
  base: string | null;
  at: number;
}

function loadWikiMine(id: string): WikiMine | null {
  try {
    const v = JSON.parse(storage.load(`wiki-mine:${id}`) ?? "null") as WikiMine | null;
    return v && typeof v.text === "string" ? v : null;
  } catch {
    return null;
  }
}

/** 「我的修改」面板：載入最新版之前自己改的內容，一段一段可以複製、插入到游標處、找到原本的位置。 */
export function renderWikiMine(): void {
  const mine = app.active.wiki ? loadWikiMine(app.active.id) : null;
  wikiMine.hidden = !mine;
  if (!mine) {
    wikiMine.replaceChildren();
    return;
  }
  const doc = app.active;
  const changes = mine.base === null ? [{ before: "", after: mine.text }] : myChanges(mine.base, mine.text);
  const collapsed = wikiMineCollapsed.has(doc.id);
  wikiMine.classList.toggle("collapsed", collapsed);

  const btn = (label: string, iconName: string, run: () => void | Promise<void>, cls = "btn") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(iconName), Object.assign(document.createElement("span"), { textContent: label }));
    b.addEventListener("click", () => void Promise.resolve(run()).catch(reportError));
    return b;
  };
  const copy = async (text: string, item?: HTMLElement) => {
    await navigator.clipboard.writeText(text);
    item?.classList.add("used");
    copied();
  };

  const head = document.createElement("header");
  const title = document.createElement("p");
  title.append(
    icon("history"),
    Object.assign(document.createElement("strong"), { textContent: t("我的修改（{n} 段）", { n: changes.length }) }),
    Object.assign(document.createElement("span"), {
      textContent: t("{time}載入最新版前保留的。把需要的段落複製或插入回去，再按 Ctrl+S 存回。", { time: timeAgo(mine.at) }),
    }),
  );
  const tools = document.createElement("div");
  tools.className = "wiki-mine-tools";
  const gpt = chatgptButton(
    () => mine.text,
    (label, run) => btn(label, "message-square", run),
    true,
  );
  tools.append(
    btn(t("複製我的完整版本"), "copy", () => copy(mine.text)),
    ...(gpt ? [gpt] : []),
    btn(t("在新分頁開啟"), "file-plus", () => {
      const copyDoc = app.makeDoc({ name: t("{name}（我的版本）.md", { name: pageName(doc.wiki!.path) }), kind: "markdown", baseline: app.hash("") });
      saveDraft(copyDoc.id, mine.text);
      app.addTab(copyDoc);
    }),
    btn(collapsed ? t("展開") : t("收合"), collapsed ? "chevron-down" : "chevron-up", () => {
      if (collapsed) wikiMineCollapsed.delete(doc.id);
      else wikiMineCollapsed.add(doc.id);
      renderWikiMine();
    }),
    btn(t("關閉"), "x", async () => {
      const choice = await choose(t("關閉「我的修改」？"), t("關閉後就不再保留這份修改（還沒貼回去的內容會不見）。"), [
        { id: "close", label: t("關閉"), danger: true },
        { id: "cancel", label: t("取消"), primary: true },
      ]);
      if (choice !== "close") return;
      storage.remove(`wiki-mine:${doc.id}`);
      renderWikiMine();
    }),
  );
  head.append(title, tools);

  const list = document.createElement("ol");
  list.className = "wiki-mine-list";
  for (const change of changes) {
    const item = document.createElement("li");
    if (change.before) {
      const label = change.after ? t("原本") : t("你刪除了");
      item.append(
        Object.assign(document.createElement("div"), { className: "wiki-mine-label", textContent: label }),
        Object.assign(document.createElement("pre"), { className: "wiki-mine-before", textContent: change.before }),
      );
    }
    if (change.after) {
      item.append(
        Object.assign(document.createElement("div"), {
          className: "wiki-mine-label",
          textContent: change.before ? t("改成") : t("你新增了"),
        }),
        Object.assign(document.createElement("pre"), { className: "wiki-mine-after", textContent: change.after }),
      );
    }
    const actions = document.createElement("div");
    actions.className = "wiki-mine-actions";
    if (change.before && change.after) {
      actions.append(
        btn(t("取代原本這段"), "replace", () => {
          const view = app.editor.view;
          const at = view.state.doc.toString().indexOf(change.before);
          if (at < 0) {
            toast(t("最新版裡找不到原本這段（可能已經被別人改掉了），請改用「複製」或「插入到游標處」。"));
            return;
          }
          view.dispatch({
            changes: { from: at, to: at + change.before.length, insert: change.after },
            selection: { anchor: at + change.after.length },
            scrollIntoView: true,
            userEvent: "input.paste",
          });
          view.focus();
          item.classList.add("used");
        }, "btn btn-small"),
      );
    }
    if (change.after) {
      actions.append(
        btn(t("複製"), "copy", () => copy(change.after, item), "btn btn-small"),
        btn(t("插入到游標處"), "corner-down-left", () => {
          const view = app.editor.view;
          const sel = view.state.selection.main;
          const line = view.state.doc.lineAt(sel.from);
          // 游標在一段文字的結尾或開頭時，插入成獨立的一段。
          let text = change.after;
          if (sel.empty && line.text.trim()) {
            if (sel.from === line.to) text = `\n\n${text}`;
            else if (sel.from === line.from) text = `${text}\n\n`;
          }
          view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.paste" });
          view.focus();
          item.classList.add("used");
        }, "btn btn-small"),
      );
    }
    if (change.before) {
      actions.append(
        btn(t("找到原本的位置"), "search", () => {
          const view = app.editor.view;
          const at = view.state.doc.toString().indexOf(change.before);
          if (at < 0) {
            toast(t("最新版裡找不到原本這段（可能已經被別人改掉了）。"));
            return;
          }
          view.dispatch({ selection: { anchor: at, head: at + change.before.length }, scrollIntoView: true });
          view.focus();
        }, "btn btn-small"),
      );
    }
    item.append(actions);
    list.append(item);
  }
  wikiMine.replaceChildren(head, list);
}

/** 在主要區域開啟 Wiki 頁面；內容裡連到其他頁面的連結直接在這裡切換。 */
export function showWikiPage(wiki: AdoWiki, path: string): void {
  // 正在編輯這一頁：切換到編輯的分頁（同一頁只有一個分頁）。
  const editing = app.docs.find((d) => d.wiki?.wikiId === wiki.id && d.wiki.path === path);
  if (editing) {
    app.activate(editing);
    return;
  }
  let webUrl = wiki.webUrl ?? "";
  let etag: string | null = null;
  const title = pageName(path);
  offlineRefs.set(`wiki:${wiki.id}:${path}`, { type: "wiki", wiki, path });
  void showIssue({
    key: `wiki:${wiki.id}:${path}`,
    origin: { kind: "wiki", icon: "book-open-text", text: "Azure DevOps Wiki" },
    label: wiki.name,
    title,
    get webUrl() {
      return webUrl;
    },
    fileName: issueFileName(wiki.name, title),
    // 程式碼 Wiki 的內容在 Git 儲存庫裡，要用 Git 改；專案 Wiki 可以直接編輯、存回。
    edit: wiki.code ? undefined : () => void editWikiPage(wiki, path).catch(reportError),
    history: wiki.code
      ? undefined
      : () => openWikiHistory({ projectId: wiki.projectId, wikiId: wiki.id, repositoryId: wiki.repositoryId, path }, wiki),
    addChild: wiki.code ? undefined : () => void createWikiPage(wiki, path).catch(reportError),
    remove: wiki.code ? undefined : () => void deleteWikiPage(wiki, path).catch(reportError),
    backlinks: () => void openWikiBacklinks(wiki, path).catch(reportError),
    download: () => void downloadWikiPage(wiki, path).catch(reportError),
    move: wiki.code ? undefined : () => void moveWikiPage(wiki, path).catch(reportError),
    shortcut: {
      has: () => barShortcuts.some((s) => isWikiShortcut(s) && s.wiki === wiki.id && s.path === path),
      toggle: () => toggleWikiShortcut(wiki, path),
    },
    // 標頭顯示所在位置：Wiki 名稱 › 上層頁面…（點上層頁面切換過去）。
    crumbs: [
      { label: wiki.name },
      ...path
        .split("/")
        .filter(Boolean)
        .slice(0, -1)
        .map((name, i, parts) => {
          const parent = `/${parts.slice(0, i + 1).join("/")}`;
          return { label: name, open: () => showWikiPage(wiki, parent) };
        }),
    ],
    load: async () => {
      // 先設定：讀不到、改顯示離線副本時，圖片的相對路徑也以這一頁為準。
      app.wikiPage = { wiki, path };
      const page = await desktop!.adoWikiPage(wiki, path);
      webUrl = page.webUrl ?? webUrl;
      etag = page.etag;
      // 頁名是文字檔（`findings.json`、`設定.yaml`）：內容不是 Markdown，放進程式碼區塊照原本的格式顯示。
      return isDataFileName(title) ? codeBlock(title, page.content) : wikiMarkdown(page.content);
    },
    // 切換回來時只問版本（ETag，不讀內容）：沒被改過就不用再讀整頁、重畫。
    unchanged: async () => !!etag && (await desktop!.adoWikiPageEtag(wiki, path)) === etag,
    insertLink: () => {
      insertLinkIntoDoc(wikiPageLink(title, webUrl), title);
    },
    // 頁名當成內容最上面的大標題（往下捲時標頭帶出頁名）；內文裡的「#編號」換成工作項目連結。
    decorate: (body) => {
      // 沒有內容的頁面（常常只是用來放子頁面的上層）：列出底下的子頁面，不要整頁空白。
      // 先看有沒有圖、表格、程式碼（很快），再看文字：幾 MB 的資料檔不用為了這個把整份文字接起來。
      const empty = !body.querySelector("img, table, pre, hr") && !body.textContent?.trim();
      markPageHero(body, title);
      linkWorkItemRefs(body, { titles: true });
      if (empty) void listChildPages(body, wiki, path);
    },
    // 內文裡的相對連結（子頁面、其他頁面、儲存庫裡的檔案）都在 oMarker 裡開。
    link: (href) => followWikiLink(wiki, path, href),
  });
}

let issuePreview: Preview | null = null;
/** 主題或流程圖、數學式設定改變時，重畫開著的工作項目、Wiki 頁面。 */
export function rerenderIssue(): void {
  // 自己畫的畫面（Sprint 進度、今天總覽等）沒有 Markdown 可以重畫：不要清掉，否則換深淺色後整個變空白。
  issuePreview?.clear(issueView.drawsItself);
  issueView.rerender();
}
/** 工作項目、Wiki、Issue 和編輯區並排顯示（不蓋住正在寫的文件）；記住上次的選擇。 */
export let issueSide = storage.load("issue-side") === "1";

/** 切換並排顯示（文件在左、工作項目等在右）或佔滿整個區域。 */
export function toggleIssueSide(): void {
  issueSide = !issueSide;
  storage.save("issue-side", issueSide ? "1" : "");
  app.applyLayout();
  announce(issueSide ? t("已改成並排顯示：文件在左邊，工作項目等內容在右邊") : t("已改成佔滿整個區域：點分頁切換文件與工作項目"));
}

export // 在 init 時建立。
let issueView: IssueView;

export function initWikiEdit(): void {
  wikiBar = app.$("#wiki-bar");
  wikiDone = document.createElement("button");
  wikiDone.type = "button";
  wikiDone.className = "status-btn wiki-done";
  wikiDone.hidden = true;
  wikiDone.title = t("結束編輯，在同一個位置換回閱讀（還沒存回的修改會先問要不要存）");
  wikiDone.append(icon("book-open-text"), Object.assign(document.createElement("span"), { textContent: t("完成編輯") }));
  wikiDone.addEventListener("click", () => void (app.active.attachment ? finishAttachmentEdit() : finishWikiEdit()).catch(reportError));
  app.$("#status-save").before(wikiDone);
  wikiMine = app.$("#wiki-mine");
  wikiMine.setAttribute("aria-label", t("我的修改"));
  window.setInterval(() => {
    if (!document.hidden && app.active.wiki) void checkWikiNewer(app.active, true);
  }, WIKI_CHECK_MS);
  window.addEventListener("focus", () => {
    if (app.active.wiki) void checkWikiNewer(app.active);
  });
  // 檢視分頁顯示的是伺服器的內容（專案裡的檔案除外）：傳給 ChatGPT 前每次都問。
  setChatgptServerCheck(() => !!issueView.shownKey && !viewedFile(issueView.shownKey));
  issueView = new IssueView(app.$(".workspace"), {
    decorateFailed: (error) =>
      toast(t("畫面有一部分沒辦法顯示（{error}），內容照常顯示。可以用「{command}」回報。", { error, command: commands.title("copy-error-log") }), {
        tone: "error",
      }),
    render(markdown, into) {
      issuePreview ??= new Preview(into, [
        highlightPlugin(),
        workItemChipsPlugin,
        // Wiki 常用流程圖與數學式：和本機預覽一樣畫出來（依同樣的設定）。
        mathPlugin(() => app.settings.value.math),
        // 遠端圖片只看設定：在某份文件按過「載入遠端圖片」，不代表工作項目、Wiki 裡別人放的圖也可以連出去。
        mermaidPlugin(
          () => app.settings.value.mermaid,
          { open: (svg) => openDiagram(svg), copy: (svg, source) => void copyDiagram(svg, source) },
          () => app.settings.value.blockRemoteImages,
        ),
        tablesPlugin(),
        app.adoImagesPlugin,
        app.wikiImagesPlugin,
        repoImagesPlugin,
        // 工作項目的圖片在網頁上設定過寬度（`![說明|600](…)`，見 html-paste.ts）：照那個寬度。
        { name: "image-size", apply() {}, prepare: (content) => sizeImages(content) },
        {
          name: "remote-images",
          apply() {},
          prepare(content) {
            if (app.settings.value.blockRemoteImages) blockRemoteImages(content);
          },
        },
      ]);
      // 很大的資料檔（整份是一個程式碼區塊）直接顯示，不走 Markdown 的流程。
      const block = bigCodeBlock(markdown);
      const result = block ? issuePreview.updateCode(markdown, block) : issuePreview.update(markdown, "markdown");
      // 大綱改列這一頁的標題；捲動內容時標示目前讀到的段落。
      if (app.outlineView) {
        app.outlineView = { ...app.outlineView, headings: result.headings, body: into };
        renderOutline(result.headings);
        updateActiveHeading();
      }
      if (!into.dataset.outlineScroll) {
        into.dataset.outlineScroll = "1";
        into.parentElement?.addEventListener("scroll", () => app.outlineView && updateActiveHeading(), { passive: true });
        // 換了留言的排列順序（按鈕自己不讓點擊往外傳，所以在這裡先聽）：大綱跟著畫面的順序。
        into.addEventListener("click", (e) => (e.target as HTMLElement).closest?.(".ado-sort") && app.outlineView && updateActiveHeading(), true);
      }
      return result.headings;
    },
    // 切換分頁回來、直接換上之前畫好的畫面：大綱換成那一頁的標題。
    restored(into, headings) {
      if (!app.outlineView || !Array.isArray(headings)) return;
      app.outlineView = { ...app.outlineView, headings, body: into };
      renderOutline(headings);
      updateActiveHeading();
    },
    detached: () => issuePreview?.forget(),
    // 連到 Azure DevOps 工作項目、Wiki 頁面的網址在 oMarker 裡開（網址寫法和連線設定不同也認得），其他用瀏覽器。
    open: (url) =>
      void openRemoteLink(url)
        .then((opened) => (opened ? undefined : desktop?.openExternal(url)))
        .catch(reportError),
    browse: (url) => openUrl(url),
    follow: (href) => openRepoFileLink(href),
    chatgpt: chatgptIssueHooks,
    side: { on: () => issueSide, toggle: toggleIssueSide },
    copyAsDocument(name, markdown) {
      const doc = app.makeDoc({ name, kind: "markdown", baseline: app.hash("") });
      saveDraft(doc.id, markdown);
      app.addTab(doc);
      toast(t("已複製成新的 Markdown 分頁，修改不會回寫到伺服器"));
    },
    offline: issueOffline,
    width: {
      get: () => app.settings.value.itemWidth,
      set: (itemWidth) => app.settings.update({ itemWidth }),
    },
    facts: (list) => setIssueFacts(list),
    opened(source) {
      itemOpened(source);
      app.issueKey = source.key;
      app.outlineView = { key: source.key, headings: [], body: null };
      renderOutline([]);
      // Wiki 頁面、儲存庫檔案讀到內容時才設定（圖片的相對路徑以它為準）。
      app.wikiPage = null;
      app.repoFile = null;
      const [kind, id, ...rest] = source.key.split(":");
      if (kind === "ado") workItemOpened(Number(id));
      workItemsPanel?.select(kind === "ado" ? Number(id) : null);
      // Wiki 頁面：在樹上標出來（另一個 Wiki 或還沒讀到時，讀到後再標）。
      if (kind === "wiki") wikiPanel?.reveal(id, rest.join(":"));
      else wikiPanel?.select(null);
      markBarShortcuts();
      // 右側欄「歷史」開著：換成這一頁的（工作項目是狀態變化）。
      void import("./history-panel.ts").then((m) => m.refreshHistory());
    },
    // Esc 回到文件：游標放回編輯器。
    dismiss: () => {
      hideItem();
      app.editor.view.focus();
    },
    closed() {
      app.issueKey = null;
      markBarShortcuts();
      app.wikiPage = null;
      app.outlineView = null;
      renderOutline(app.docHeadings);
      updateActiveHeading();
      workItemsPanel?.select(null);
      wikiPanel?.select(null);
      void import("./history-panel.ts").then((m) => m.refreshHistory());
    },
  });
  registerItemCommands();
}

/** 指令面板裡的名稱：說清楚是對顯示中的工作項目或 Wiki 頁面做的。 */
const ITEM_TITLES: Record<string, () => string> = {
  "item-insert-link": () => t("插入顯示中的工作項目或 Wiki 頁面的連結"),
  "item-add-child": () => t("Wiki：新增子頁面"),
  "item-shortcut": () => t("顯示中的工作項目或 Wiki 頁面：放到左側圖示列"),
  "item-copy-markdown": () => t("顯示中的工作項目或 Wiki 頁面：複製成 Markdown 文件"),
  "item-side": () => t("顯示中的工作項目或 Wiki 頁面：在文件右邊並排顯示"),
  "item-download": () => t("Wiki：下載到電腦…"),
  "item-keep-offline": () => t("Wiki：保留離線"),
  "item-delete-page": () => t("Wiki：刪除這一頁…"),
  "item-delete": () => t("刪除顯示中的工作項目…"),
};

/** 標頭「更多」選單裡的動作也登記到指令面板（工作項目或 Wiki 頁面顯示中才列出）。 */
function registerItemCommands(): void {
  for (const item of issueView.items) {
    const title = item.id && ITEM_TITLES[item.id];
    if (!item.id || !title) continue;
    commands.register({
      id: item.id,
      title: title(),
      group: "Azure DevOps",
      icon: item.icon,
      when: () => issueView.isOpen && (item.when?.() ?? true),
      checked: item.checked,
      run: () => item.run(),
    });
  }
}

/** 沒有內容的頁面：在標題下面說明，並列出底下的子頁面（點了在 oMarker 裡打開）。 */
async function listChildPages(body: HTMLElement, wiki: AdoWiki, path: string): Promise<void> {
  const tree = await wikiPageTree(wiki).catch(() => []);
  const find = (list: AdoWikiPage[]): AdoWikiPage | null => {
    for (const p of list) {
      if (p.path === path) return p;
      const hit = path.startsWith(`${p.path}/`) ? find(p.children) : null;
      if (hit) return hit;
    }
    return null;
  };
  const children = find(tree)?.children ?? [];
  // 等的時候換了頁面、或已經列過：不加。
  if (!body.isConnected || app.wikiPage?.path !== path || body.querySelector(".wiki-children")) return;
  const box = document.createElement("section");
  box.className = "wiki-children";
  box.append(Object.assign(document.createElement("p"), { textContent: children.length ? t("這一頁沒有內容。底下有 {n} 個子頁面：", { n: children.length }) : t("這一頁沒有內容。") }));
  if (children.length) {
    const ul = document.createElement("ul");
    for (const child of children) {
      const b = Object.assign(document.createElement("a"), { href: "#", textContent: pageName(child.path) });
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        void showWikiPage(wiki, child.path);
      });
      const li = document.createElement("li");
      li.append(b);
      ul.append(li);
    }
    box.append(ul);
  }
  body.append(box);
}
