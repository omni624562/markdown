/**
 * Claude API 助理側欄（桌面版，預設關閉，只在私人電腦使用）。
 *
 * 三層保護：設定的總開關（預設關閉，原生端開啟時再確認一次）、每個專案各自允許（新專案預設不允許）、
 * Azure DevOps／GitHub 的工作項目、Wiki 不送（原生端也會擋 Azure DevOps 的儲存庫）；
 * 只有地端模型、設定打開「可以讀 Azure DevOps 的內容」時，Azure DevOps 的工作項目（和附件）、Wiki 頁面、儲存庫可以送。
 * 每個專案第一次送出前先確認要送什麼、大約多少錢；修改文件一律變成建議卡片，由使用者按「套用」。
 * API 金鑰只存在原生端，這裡只知道有沒有設定。
 */
import { undo } from "@codemirror/commands";
import { renderMathIn } from "../plugins/math.ts";
import { claudeOn, currentProvider, localModelIcon, localModelLabel, localOn, providerChanged, providerIcon, providerIconChanged } from "./assistant-provider.ts";
import { type SavedChat, archiveChat, chatTime, loadChat, saveChat, takeArchived } from "../assistant-chat-store.ts";
import { chatListButton } from "./assistant-chats.ts";
import { initAssistantBatch, initBatchButton } from "./assistant-batch.ts";
import { initUsagePanel } from "./assistant-usage.ts";
import { type ComposerParts, type ComposerToggle, initComposer } from "./assistant-composer.ts";
import { initSlash } from "./assistant-slash.ts";
import { applyInline, discardInline, inlineShown, revealInline, showInline } from "./assistant-inline.ts";
import { slashQuery } from "../slash-complete.ts";
import { initPhoneSheet } from "./assistant-phone.ts";
import { pdfPages } from "../pdf-pages.ts";
import type { EditorView } from "@codemirror/view";
import { render as renderMarkdown } from "../../pkg/md_wasm.js";
import { mentionedItemIds } from "../assistant-items.ts";
import { workItemMarkdown } from "../issue-doc.ts";
import { blockRemoteImagesInHtml } from "../remote-images.ts";
import {
  type ActionMode,
  ASSISTANT_ACTIONS,
  type AssistantAction,
  MODEL_LABELS,
  briefingTasks,
  conversation,
  customActions,
  type NoteText,
  PROJECT_LIMITS,
  pickNotes,
  type ProjectIndex,
  projectIndex,
  noteName,
  type TranscriptItem,
  transcriptMarkdown,
  estimateUsd,
  formatUsd,
  listed,
  insertPadding,
  mermaidBlock,
  replacementText,
  unwrapMarkdown,
  systemPrompt,
  toggled,
  userContent,
  urlHosts,
  translateTo,
  LOCAL_HIDDEN_ACTIONS,
  FOLLOW_UPS,
  type FollowUp,
  type ChatTurn,
  sendableHistory,
} from "../assistant-text.ts";
import { type AssistantImage, type AssistantRunEvent, type AssistantUsage, desktop, isRemote, native } from "../desktop.ts";
import { isMobileApp } from "../platform.ts";
import { currentLang, t } from "../i18n.ts";
import { ASSISTANT_FONT_RANGE, CLAUDE_MODELS, type ClaudeModel, DEFAULTS as DEFAULT_SETTINGS } from "../settings.ts";
import { choose } from "../ui/choice.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { announce, copied, toast } from "../ui/toast.ts";
import { openUrl } from "./activity-bar.ts";
import { wikiTarget } from "../plugins/doc-links.ts";
import { openWiki } from "./wiki-links.ts";
import { drawerQuery, indexedDocs, indexedTexts, openPath, setRightOutline } from "./workspace-ui.ts";
import { availableRightTabs, selectRightTab } from "./right-tabs.ts";
import { app } from "./context.ts";
import { cometLocked, unlockComet } from "./comet-files.ts";
import { type Cite, appendMarks, citeMarks } from "../assistant-cites.ts";
import { citesMarkdown, linkCites, rememberNotes } from "./assistant-cites.ts";
import { docName as tabName } from "./doc-names.ts";
import { issueView } from "./wiki-edit.ts";
import { sprintPageText } from "./sprint-review.ts";
import { settingsDialog } from "./settings-ui.ts";
import { viewedFile } from "../item-tabs.ts";
import { isInside } from "../paths.ts";
import { adoOfficeText, isAdoOffice, officeText } from "./office-view.ts";
import { COMPARE_LIMIT, type CompareSide, compareAllowed, compareContent, comparePrompt } from "../assistant-compare.ts";
import { openCompare } from "./assistant-compare.ts";
import { initViewSelectionBar } from "./view-selection-bar.ts";
import { workItemDraftCard } from "./assistant-workitem.ts";
import { type FileDoc, inDir, localRoot, namedFiles, relatedFiles } from "./assistant-files.ts";
import { estimateTokens, fitToTokens } from "../assistant-files.ts";
import { putButton, trackAnswerDrag } from "./assistant-put.ts";


interface Pending {
  id: number;
  answer: HTMLElement;
  text: string;
  /** 動作的回答怎麼用（見 assistant-text.ts 的 ActionMode）。 */
  mode: ActionMode;
  /** 流程圖：插入時包成 ```mermaid 區塊。 */
  mermaid: boolean;
  /** 問地端模型的（之後換成 Claude 時不送過去）。 */
  local: boolean;
  /** 取代或插入的範圍：送出當下選取的範圍與文字（套用前確認沒被改過；插入的位置是範圍的結尾）。 */
  range: { from: number; to: number; original: string };
  question: string;
  /** 上網查資料時引用的網頁（網址 → 標題）。 */
  sources: Map<string, string>;
  /** 回答根據的原文（文件裡的段落、PDF 的頁碼），照編號排。 */
  cites: Cite[];
  /** 沒有出處標記的回答（接著問時送回去的是這個，免得模型學著自己編標記）。 */
  plain: string;
  /** 畫面上顯示的問題（動作名稱或使用者打的字），存成筆記時用。 */
  shown: string;
  /** 重新產生、編輯問題時用：這一題的動作（一般問題是 null）、問題的泡泡、附的圖片。 */
  action: AssistantAction | null;
  userBubble: HTMLElement;
  images: Attached[];
  /** 比較兩份文件的那一題（重新產生時再送同樣的兩份）。 */
  compare?: Compare;
}

/** 比較兩份文件：舊的與新的（見 app/assistant-compare.ts）。 */
export interface Compare {
  old: CompareSide;
  next: CompareSide;
}

let panel: HTMLElement | null = null;
let log!: HTMLElement;
let chips!: HTMLElement;
let input!: HTMLTextAreaElement;
let sendBtn!: HTMLButtonElement;
let usageEl!: HTMLElement;
/** 最下面的說明：內容送到哪裡（Claude API 或地端模型）。 */
let noteEl!: HTMLElement;
/** 正在估算 token 數（估算完才能再按）。 */
let counting = false;
let countEl!: HTMLElement;
/** 送出鈕旁邊的「約 US$0.02」：估計的費用，按一下算準確的 token 數（地端模型不計費，不顯示）。 */
let costEl!: HTMLButtonElement;
let modelBtn!: HTMLButtonElement;
let notice!: HTMLElement;
let history: ChatTurn[] = [];
/** 這次要附上的圖片（貼上或按迴紋針選的）；送出後清空。 */
interface Attached extends AssistantImage {
  name: string;
  url: string;
}
let attached: Attached[] = [];
/**
 * 附上的 PDF。和圖片不同，送出之後不拿掉：之後的問題也帶著它（接著問同一份文件），
 * 直到按 × 或開新對話。`pages` 是估計的頁數（估費用用）。
 */
interface AttachedPdf extends AssistantImage {
  name: string;
  bytes: number;
  pages: number;
}
let pdfs: AttachedPdf[] = [];
/** 剛附上、還沒送出過的 PDF 數（只附檔案、沒打字也能送出；之前送過的 PDF 會一直帶著，不算）。 */
let newPdfs = 0;
const PDF_TYPE = "application/pdf";
const MAX_PDFS = 2;
/** 所有 PDF 加起來的大小上限（Claude API 一個要求最多 32 MB，Base64 之後會變大三分之一）。 */
const MAX_PDF_BYTES = 20 * 1024 * 1024;
/** 估計費用時 PDF 一頁算多少字（文字加上頁面的影像，大約 2,500 token）。 */
const PDF_PAGE_CHARS = 2500;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** 估計費用時一張圖片算多少字（大約 1,600 token）。 */
const IMAGE_CHARS = 1600;
/** 估計費用時系統提示大約的字數。 */
const SYSTEM_CHARS = 1500;
/** 這次對話的一問一答（存成筆記用）。 */
let transcript: TranscriptItem[] = [];
let saveBtn!: HTMLButtonElement;
let pending: Pending | null = null;
let nextId = 1;
/**
 * 按掉不送的文件（名稱）。只對那一份有效：換到別的文件、工作項目時又會附上，
 * 免得忘了按掉過，之後問畫面上的東西時助理什麼都沒拿到。
 */
let leftOut: string | null = null;
const docIncluded = (): boolean => leftOut !== docName() && !outsideDoc();
function includeDocument(on: boolean): void {
  if (on) outsideOk = outsideDoc() ?? outsideOk;
  leftOut = on ? null : docName();
}
/** 專案外的檔案，使用者說可以送給 Claude 的那一個（換到別的專案外檔案要再說一次）。 */
let outsideOk: string | null = null;
/**
 * 目前的文件不在允許 AI 的專案資料夾裡、還沒說可以送給 Claude 時，是它的路徑；其他情況是 null。
 * 允許的是專案，不是電腦上任何一個剛好開著的檔案。地端模型的內容留在公司裡，不用另外問。
 */
function outsideDoc(): string | null {
  if (isMobileApp || currentProvider() !== "claude" || viewedDoc()) return null;
  const path = app.cur.fileHandle?.path;
  const root = app.workspaceRoot?.path;
  return path && root && path !== outsideOk && !isInside(path, root) ? path : null;
}
/** 問整個專案：送出前從專案裡挑出相關的筆記與檔案一起送，回答標出處。 */
let askProject = false;
/** 這段對話裡指名過的專案檔案：接著問時一起附上（對話紀錄只留文字，不附的話助理就看不到了）。開新對話時清掉。 */
let keptFiles: FileDoc[] = [];
/** 指名的檔案最多留幾個、Claude 一題最多附多少（大約的 token 數）；地端模型依它的上下文長度算。 */
const KEPT_FILES = 40;
const CLAUDE_FILE_TOKENS = 60_000;
/** 地端模型問整個專案：每個檔案最多送幾個字（總量再依上下文長度裁）。 */
const LOCAL_PROJECT_LIMITS = { total: 400_000, perNote: 6_000 } as const;
/** 這一題上網查資料（設定裡允許時才出現這個選項）。 */
let webSearch = false;
/** 深入思考：開著時每一題都想得比較仔細（比較慢、比較貴），按 × 關掉。 */
let deepThinking = false;
/** 這一題不要讀問題裡的網址（按了「讀網頁」標籤的 ×）；送出後恢復。 */
let skipFetch = false;
/** 這一題不讀問題裡提到的工作項目（按掉標籤時）。 */
let skipItems = false;
let usage: AssistantUsage | null = null;
/** Android 版記「已經確認過送出」用的名字（沒有專案資料夾）。 */
const MOBILE_SCOPE = "android";
/** 有沒有 API 金鑰；還沒問過原生端時是 null（不要先顯示「還沒有輸入金鑰」）。 */
let hasKey: boolean | null = null;

/** 設定裡開了 Claude API 助理或地端模型（桌面版與 Android 版才有；送出走原生端，見 `native`）。 */
export function assistantEnabled(): boolean {
  return currentProvider() !== null;
}

/** 助理現在看得到：是右側欄選的那一頁，而且右側欄開著（app/right-tabs.ts 管顯示）。 */
export function assistantOpen(): boolean {
  return !!panel && !panel.hidden && !app.$("aside#outline-right").hidden;
}

/** 目前不能送出的原因；可以送出時是 null。 */
function blocked(): { message: string; action?: { label: string; run: () => void } } | null {
  if (!assistantEnabled()) {
    return { message: t("助理還沒開啟。"), action: { label: t("打開設定"), run: () => settingsDialog.open(t("Claude API 助理")) } };
  }
  // 地端模型的 API 金鑰是選填的（多半不用）。
  if (currentProvider() === "claude" && hasKey === false) {
    return { message: t("還沒有輸入 Claude API 金鑰。"), action: { label: t("打開設定"), run: () => settingsDialog.open(t("Claude API 助理")) } };
  }
  // 正在看專案裡的 Office 文件、郵件：可以問（內容當成目前的文件送出）。其他檢視分頁的內容不送。
  if (issueView.shownKey && !viewedDoc()) {
    if (viewedFile(issueView.shownKey)) {
      return { message: t("這個檢視分頁的內容助理讀不到（只讀得到專案裡的 Word、Excel、PowerPoint 與郵件；PDF 請用附件）。") };
    }
    // 允許讀、只是內容還沒讀好：等一下就可以問，不要說成還沒允許。
    if (isAdoView(issueView.shownKey) && adoAllowed()) return { message: t("內容還在讀取，讀好就可以問。") };
    return isAdoView(issueView.shownKey) ? adoBlocked() : { message: t("這裡是 Azure DevOps／GitHub 的內容，不會送給 AI。") };
  }
  // 正在編輯 Wiki 頁面、工作項目的文字檔附件。
  if ((app.active.wiki || app.active.attachment) && !issueView.shownKey && !adoAllowed()) return adoBlocked();
  // Android 版沒有專案資料夾：不分專案，開了助理、有金鑰就能用。
  if (isMobileApp) return null;
  const root = app.workspaceRoot?.path;
  if (!root) return { message: t("請先開啟專案資料夾；助理只在允許 AI 的專案裡使用。") };
  if (!listed(app.settings.value.assistantProjects, root)) {
    return {
      message: t("「{name}」還沒允許使用 AI。", { name: app.workspaceRoot!.name }),
      action: {
        label: t("允許這個專案使用 AI"),
        run: () => app.settings.update({ assistantProjects: toggled(app.settings.value.assistantProjects, root, true) }),
      },
    };
  }
  return null;
}

/** Azure DevOps 的檢視分頁：工作項目、它的修改紀錄、Wiki 頁面、文字檔（附件與儲存庫裡的，`file:網址`，見 app/ado-files.ts）。 */
const ADO_VIEWS = /^(ado|ado-history|wiki|file):/;

/** 分頁 `key` 的內容來自 Azure DevOps（包括 Word、Excel、PowerPoint、郵件附件）。 */
/** 「Sprint 進度」那一頁：內容是自己畫的，給助理的是整理過的文字（見 `sprintPageText`）。 */
const SPRINT_VIEW = "sprint-review";
function isAdoView(key: string): boolean {
  return ADO_VIEWS.test(key) || isAdoOffice(key) || key === SPRINT_VIEW;
}

/** 可以把 Azure DevOps 的內容送給 AI：只有地端模型、設定打開「可以讀 Azure DevOps 的內容」時。 */
export function adoAllowed(): boolean {
  return currentProvider() === "local" && app.settings.value.localModelAdo;
}

/** 問題裡提到、要讀的工作項目編號（正在看的那張已經當成目前的文件送出，不重複）。 */
function typedItems(text: string): number[] {
  if (!desktop) return [];
  return mentionedItemIds(text).filter((id) => issueView.shownKey !== `ado:${id}`);
}

/** 讀問題裡提到的工作項目，轉成附上的文件；讀不到的列在提示裡（問題照樣送出）。 */
async function readItems(ids: number[]): Promise<{ name: string; text: string }[]> {
  const results = await Promise.all(ids.map((id) => desktop!.adoWorkItem(id).catch(() => null)));
  const missing = ids.filter((_, i) => !results[i]);
  if (missing.length) toast(t("讀不到工作項目 {ids}", { ids: missing.map((id) => `#${id}`).join(t("、")) }));
  return results.flatMap((d) => (d ? [{ name: `${d.kind} ${d.id}: ${d.title}`, text: workItemMarkdown(d) }] : []));
}

/** Azure DevOps 的內容不能送：用地端模型時說明可以在哪裡打開。 */
export function adoBlocked(): { message: string; action?: { label: string; run: () => void } } {
  if (currentProvider() !== "local") return { message: t("Azure DevOps 的內容不會送給 Claude API；地端模型可以在設定裡允許。") };
  return {
    message: t("地端模型還沒允許讀 Azure DevOps 的內容。"),
    action: { label: t("打開設定"), run: () => settingsDialog.open(t("地端模型")) },
  };
}

/**
 * 正在看的檢視分頁可以問的內容：專案資料夾裡的 Office 文件、郵件，
 * 或（地端模型允許時）Azure DevOps 的工作項目、附件、Wiki 頁面、儲存庫的檔案。不能問時是 null。
 */
function viewedDoc(): { name: string; text: string } | null {
  const key = issueView.shownKey;
  if (key && isAdoOffice(key)) return adoAllowed() ? adoOfficeText(key) : null;
  if (key === SPRINT_VIEW) return adoAllowed() ? sprintPageText() : null;
  if (key && ADO_VIEWS.test(key)) {
    const text = issueView.markdown;
    return adoAllowed() && text ? { name: issueView.shownTitle || key, text } : null;
  }
  const path = key ? viewedFile(key) : null;
  const root = app.workspaceRoot?.path;
  return path && root && isInside(path, root) ? officeText(key) : null;
}

/** 這個動作適合目前的模型嗎（地端模型不列出 `LOCAL_HIDDEN_ACTIONS`）。 */
export function localFits(a: Pick<AssistantAction, "id">): boolean {
  return currentProvider() !== "local" || !LOCAL_HIDDEN_ACTIONS.has(a.id);
}

/** 助理讀得到目前的檢視分頁（工作項目、Wiki 頁面、Office 文件）：選取文字時浮出「✦ 助理」（app/view-selection-bar.ts）。 */
export function assistantViewReady(): boolean {
  return assistantEnabled() && !!viewedDoc();
}

/** 在檢視分頁（工作項目、Wiki 頁面、Office 文件）裡選取的文字，和是在哪一張選的。 */
let viewSelection = { key: "", text: "" };

/**
 * 記下在檢視分頁裡選取的文字。按助理的選單時選取範圍可能被取消，所以只在檢視分頁裡面有變化時更新
 * （在裡面點一下取消選取時清掉）。
 */
function trackViewSelection(): void {
  const s = document.getSelection();
  const body = document.querySelector(".issue-pane:not(.history-pane) .issue-body");
  const key = issueView.shownKey;
  if (!s || !body || !key || !s.anchorNode || !body.contains(s.anchorNode)) return;
  viewSelection = { key, text: s.isCollapsed ? "" : s.toString() };
}

/** 會送出的選取文字（專案外的檔案，還沒說可以送時是空的）。 */
function selection(): { from: number; to: number; text: string } {
  const s = selected();
  return outsideDoc() ? { ...s, text: "" } : s;
}

function selected(): { from: number; to: number; text: string } {
  // 檢視分頁沒有編輯區：用在裡面選取的文字（只能問，不會改原文，所以不用記位置）。
  if (viewedDoc()) return { from: 0, to: 0, text: viewSelection.key === issueView.shownKey ? viewSelection.text : "" };
  const r = app.editor.view.state.selection.main;
  return { from: r.from, to: r.to, text: app.editor.view.state.sliceDoc(r.from, r.to) };
}

function docName(): string {
  return viewedDoc()?.name ?? tabName(app.active);
}

/** 這次會送出的內容（標籤，可以拿掉目前的文件）。 */
/** 今天的日期（YYYY-MM-DD 星期幾），給今日簡報用。 */
function todayLabel(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const week = d.toLocaleDateString(currentLang() === "en" ? "en" : "zh-TW", { weekday: "long" });
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${week}`;
}

/** 標籤列目前顯示的內容（判斷要不要重畫）。 */
let shownChips = "";
function chipsKey(): string {
  return JSON.stringify([
    docIncluded(),
    outsideDoc(),
    docName(),
    selection().text.length,
    askProject,
    webSearch,
    deepThinking,
    skipFetch,
    skipItems,
    input ? typedItems(input.value).join(" ") : "",
    adoAllowed(),
    input ? urlHosts(input.value).join(" ") : "",
    app.settings.value.claudeWebSearch,
    !!app.workspaceRoot,
    attached.length,
  ]);
}

function renderChips(): void {
  shownChips = chipsKey();
  renderCost();
  const items: HTMLElement[] = [];
  const chip = (text: string, iconName: string, remove?: () => void) => {
    const el = document.createElement("span");
    el.className = "assistant-chip";
    el.append(icon(iconName), text);
    if (remove) {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "assistant-chip-x";
      x.title = t("不要送出");
      x.setAttribute("aria-label", t("不要送出「{name}」", { name: text }));
      x.append(icon("x"));
      x.addEventListener("click", remove);
      el.append(x);
    }
    items.push(el);
  };
  // 沒打開的選項不佔位置：在「＋」選單裡打開（app/assistant-composer.ts）。
  if (docIncluded()) chip(docName(), "file-text", () => (includeDocument(false), renderChips()));
  else if (outsideDoc() && leftOut !== docName()) {
    // 專案外的檔案：預設不附上，按一下才送。
    const add = document.createElement("button");
    add.type = "button";
    add.className = "assistant-chip assistant-chip-add assistant-chip-outside";
    add.title = t("這份文件不在允許 AI 的專案資料夾裡，所以沒有附上；按一下才會送給 Claude");
    add.append(icon("plus"), t("附上專案外的「{name}」", { name: docName() }));
    add.addEventListener("click", () => (includeDocument(true), renderChips(), input.focus()));
    items.push(add);
  }
  // 上網查、讀網頁是 Claude 才有的：用地端模型時不顯示。
  const claude = currentProvider() !== "local";
  if (claude && webSearch && app.settings.value.claudeWebSearch) chip(t("上網查"), "globe", () => ((webSearch = false), renderChips()));
  // 問題裡有網址：Claude 會去讀那一頁（只讀問題裡那幾個網域）。設定沒開時提示可以去開。
  const typedHosts = input && claude ? urlHosts(input.value) : [];
  if (typedHosts.length && app.settings.value.claudeWebSearch && !skipFetch) {
    const label = typedHosts.length === 1 ? t("讀網頁：{host}", { host: typedHosts[0] }) : t("讀 {n} 個網站的網頁", { n: typedHosts.length });
    chip(label, "link", () => ((skipFetch = true), renderChips()));
    items.at(-1)!.title = t("Claude 會讀問題裡的網址（只讀這些網域）：{hosts}", { hosts: typedHosts.join(t("、")) });
  } else if (typedHosts.length && app.settings.value.claudeWebSearch) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "assistant-chip assistant-chip-add";
    add.append(icon("plus"), t("讀問題裡的網頁"));
    add.addEventListener("click", () => ((skipFetch = false), renderChips(), input.focus()));
    items.push(add);
  } else if (typedHosts.length) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "assistant-chip assistant-chip-add";
    add.title = t("在設定開啟「允許上網查資料」之後，Claude 才會讀問題裡的網址");
    add.append(icon("settings"), t("讀網頁要先在設定開啟…"));
    add.addEventListener("click", () => settingsDialog.open(t("Claude API 助理")));
    items.push(add);
  }
  // 問題裡提到工作項目編號：地端模型允許讀 Azure DevOps 時，送出前先讀那幾張一起送。
  const ids = input && currentProvider() === "local" ? typedItems(input.value) : [];
  if (ids.length && adoAllowed() && !skipItems) {
    chip(ids.length === 1 ? t("讀工作項目 #{id}", { id: ids[0] }) : t("讀 {n} 個工作項目", { n: ids.length }), "square-kanban", () => ((skipItems = true), renderChips()));
    items.at(-1)!.title = t("送出前先讀這些工作項目，和問題一起送給地端模型：{ids}", { ids: ids.map((id) => `#${id}`).join(t("、")) });
  } else if (ids.length && adoAllowed()) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "assistant-chip assistant-chip-add";
    add.append(icon("plus"), t("讀問題裡的工作項目"));
    add.addEventListener("click", () => ((skipItems = false), renderChips(), input.focus()));
    items.push(add);
  } else if (ids.length) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "assistant-chip assistant-chip-add";
    add.title = t("在地端模型的設定打開「可以讀 Azure DevOps 的內容」之後，助理才會讀問題裡的工作項目");
    add.append(icon("settings"), t("讀工作項目要先在設定允許…"));
    add.addEventListener("click", () => settingsDialog.open(t("地端模型")));
    items.push(add);
  }
  // 問整個專案、深入思考：地端模型沒有（內容太多、模型沒有思考模式），不顯示。
  if (askProject && app.workspaceRoot) chip(t("整個專案"), "folder-open", () => ((askProject = false), renderChips()));
  // 深入思考：難題時打開，想得比較仔細；平常關著（快、便宜）。
  if (deepThinking && claude) {
    chip(t("深入思考"), "brain", () => ((deepThinking = false), renderChips()));
    items.at(-1)!.title = t("想得比較仔細，回答比較慢，費用也比較高（思考用掉的部分照輸出計費）。按 × 關掉");
  }
  const sel = selection().text;
  if (sel.trim()) chip(t("選取 {n} 字", { n: sel.length }), "text-cursor");
  pdfs.forEach((pdf, i) => {
    const el = document.createElement("span");
    el.className = "assistant-chip assistant-chip-pdf";
    el.title = t("之後的問題也會帶著這份 PDF，直到按 × 或開新對話");
    const x = document.createElement("button");
    x.type = "button";
    x.className = "assistant-chip-x";
    x.title = t("不要送出");
    x.setAttribute("aria-label", t("不要送出「{name}」", { name: pdf.name }));
    x.append(icon("x"));
    x.addEventListener("click", () => {
      pdfs.splice(i, 1);
      newPdfs = Math.min(newPdfs, pdfs.length);
      renderChips();
    });
    const size = Object.assign(document.createElement("small"), { textContent: t("約 {n} 頁", { n: pdf.pages }) });
    el.append(icon("file-text"), pdf.name, size, x);
    items.push(el);
  });
  attached.forEach((img, i) => {
    const el = document.createElement("span");
    el.className = "assistant-chip assistant-chip-image";
    const thumb = document.createElement("img");
    thumb.src = img.url;
    thumb.alt = "";
    const x = document.createElement("button");
    x.type = "button";
    x.className = "assistant-chip-x";
    x.title = t("不要送出");
    x.setAttribute("aria-label", t("不要送出「{name}」", { name: img.name }));
    x.append(icon("x"));
    x.addEventListener("click", () => {
      URL.revokeObjectURL(img.url);
      attached.splice(i, 1);
      renderChips();
    });
    el.append(thumb, img.name, x);
    items.push(el);
  });
  chips.replaceChildren(...items);
}

/** 這台電腦現在的月份（`2026-11`），和原生端記用量用的一樣。 */
function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** 開著 app 跨月了：畫面上還是上個月的數字，重新讀一次（新的月份從 0 開始）。 */
function refreshUsageIfNewMonth(): void {
  if (panel && usage && usage.month !== thisMonth()) void refreshStatus();
}

function renderNote(): void {
  const local = currentProvider() === "local";
  noteEl.textContent = local ? t("送到地端模型・修改要按「套用」") : t("送到 Anthropic・修改要按「套用」");
  noteEl.title = local ? t("內容送到設定裡的地端模型伺服器，不會送到 Anthropic。修改都要你按「套用」。") : t("內容會送到 Anthropic（Claude API）。修改都要你按「套用」。");
}

/** 送出鈕旁邊的估計費用：有打問題、用 Claude 時才顯示。估計和第一次送出時的確認一樣（中文一個字約一個 token）。 */
function renderCost(): void {
  if (!costEl) return;
  const question = input.value.trim();
  // 正在打「/動作」（app/assistant-slash.ts）：還不是問題，不估。
  if (!question || currentProvider() === "local" || slashQuery(question) !== null) {
    costEl.hidden = true;
    return;
  }
  const doc = docIncluded() ? (viewedDoc()?.text ?? app.editor.text).length : 0;
  const before = sendableHistory(history, false).reduce((n, m) => n + m.content.length, 0);
  const files = attached.length * IMAGE_CHARS + pdfs.reduce((n, p) => n + p.pages * PDF_PAGE_CHARS, 0);
  const usd = estimateUsd(question.length + doc + selection().text.length + before + files + SYSTEM_CHARS, app.settings.value.claudeModel);
  costEl.hidden = false;
  costEl.textContent = usd < 0.01 ? formatUsd(usd) : t("約 {usd}", { usd: formatUsd(usd) });
}

function renderUsage(): void {
  renderNote();
  renderCost();
  // 地端模型不計費：不顯示 Claude 的費用。
  if (!usage || currentProvider() === "local") {
    usageEl.hidden = true;
    return;
  }
  usageEl.hidden = false;
  // 已經到上限：直接寫出來（再問會被擋下），不用等送出之後才知道。
  const spent = { used: formatUsd(usage.usd), limit: `US$${Math.round(usage.limit)}` };
  usageEl.textContent = usage.usd >= usage.limit ? t("本月 {used} / {limit}（已到上限）", spent) : t("本月 {used} / {limit}", spent);
  usageEl.classList.toggle("near", usage.usd >= usage.limit * 0.8);
  usageEl.title = t("這個月估計的費用與上限（在設定調整）；按一下看每天的用量");
}

async function refreshStatus(): Promise<void> {
  if (!native) return;
  [hasKey, usage] = await Promise.all([native.assistantKeyStatus().catch(() => false), native.assistantUsage().catch(() => null)]);
  renderUsage();
  renderNotice();
}

function renderNotice(): void {
  const b = blocked();
  notice.hidden = !b;
  input.disabled = !!b;
  for (const q of panel!.querySelectorAll<HTMLButtonElement>(".assistant-quick button, .assistant-row button, .assistant-followups button")) q.disabled = !!b || !!pending;
  // 回答進行中這顆是「停止」：一直可以按。它也在 .assistant-quick 裡，上面那一圈會把它一起停用
  //（選取一變、額度更新時這裡都會重畫），所以放在後面設定。
  sendBtn.disabled = !pending && !!b;
  if (!b) return notice.replaceChildren();
  const p = document.createElement("p");
  p.textContent = b.message;
  notice.replaceChildren(p);
  if (b.action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-small btn-primary";
    btn.textContent = b.action.label;
    btn.addEventListener("click", () => b.action!.run());
    notice.append(btn);
  }
}

function bubble(role: "user" | "assistant", text = ""): HTMLElement {
  const el = document.createElement("div");
  el.className = `assistant-msg assistant-${role}`;
  if (role === "user") el.textContent = text;
  log.append(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function showAnswer(el: HTMLElement, text: string, cites: readonly Cite[] = []): void {
  const body = document.createElement("div");
  body.className = "markdown-body assistant-answer";
  // sourcepos：回答裡的程式碼區塊、表格對回原文（見 blockActions）。
  // 回答裡的遠端圖片一律不載入（不看「封鎖遠端圖片」的設定）：送給助理的文件、筆記、搜尋結果裡可能藏著指示，
  // 要它輸出 `![](https://…?d=其他筆記的內容)`，圖片一載入資料就送出去了。放進畫面「之前」就拿掉網址。
  body.innerHTML = blockRemoteImagesInHtml(renderMarkdown(text, { kind: "markdown", sourcepos: true }).html);
  // 這裡沒有「按一下載入」，提示只留原本的網址。
  for (const img of body.querySelectorAll<HTMLImageElement>("img.remote-blocked")) img.title = img.dataset.blockedSrc ?? "";
  linkCites(body, cites);
  el.replaceChildren(body);
  // 公式（例如 `$\rightarrow$`）和預覽一樣顯示；設定關掉公式時照原樣。
  if (app.settings.value.math) void renderMathIn(body);
}

function cardButton(label: string, run: () => void, primary = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `btn btn-small${primary ? " btn-primary" : ""}`;
  b.textContent = label;
  b.addEventListener("click", run);
  return b;
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copied();
  } catch {
    toast(t("無法複製到剪貼簿"), { tone: "error" });
  }
}

function toolButton(label: string, iconName: string, run: () => void, text?: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = text ? "assistant-tool with-text" : "assistant-tool";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(icon(iconName));
  if (text) {
    const span = document.createElement("span");
    span.textContent = text;
    b.append(span);
  }
  b.addEventListener("click", run);
  return b;
}

/**
 * 可以把回答寫進目前的文件嗎：唯讀時（例如預設唯讀的 COMET 檔案）不寫，說明原因；COMET 檔案附「仍要編輯」。
 * 不先看的話，唯讀的文件會把修改擋掉，畫面卻說「已插入」。
 */
function writable(view: EditorView): boolean {
  if (!view.state.readOnly) return true;
  if (cometLocked(view))
    toast(t("這是 COMET 的檔案，在 oMarker 裡預設唯讀；按「仍要編輯」解除後再插入一次。"), {
      tone: "error",
      action: { label: t("仍要編輯"), run: () => unlockComet(view) },
    });
  else toast(t("這份文件現在是唯讀的，沒辦法插入。"), { tone: "error" });
  return false;
}

/**
 * 把回答（或其中一塊）寫進目前的文件：`at` 是插入的位置（游標或文件最後）。
 * 插在一行的中間或緊接著文字時前後空一行，插入的內容自成段落；插完游標移到內容後面並捲到看得到。
 */
function insertIntoDoc(text: string, where: "cursor" | "end"): boolean {
  const view = app.editor.view;
  if (!writable(view)) return false;
  const doc = view.state.doc;
  const at = where === "end" ? doc.length : view.state.selection.main.head;
  const { prefix, suffix } = insertPadding(at > 0 ? doc.sliceString(at - 1, at) : "", doc.sliceString(at, at + 1));
  const insert = prefix + text.trim() + suffix;
  view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: at + prefix.length + text.trim().length },
    scrollIntoView: true,
    userEvent: "input.ai",
  });
  announce(where === "end" ? t("已加到文件最後（可以按 Ctrl+Z 復原）") : t("已插入（可以按 Ctrl+Z 復原）"));
  // 看得到的確認（焦點還在助理裡，文件那邊的游標不明顯）：通知附「復原」。
  toast(where === "end" ? t("已加到文件最後") : t("已插入到文件的游標處"), { action: { label: t("復原"), run: () => void undo(view) } });
  return true;
}

/** 插入的按鈕：插好之後短暫換成「已插入」並停用，不會連按兩下插兩次。 */
function insertButton(label: string, iconName: string, text: string, where: "cursor" | "end", short: string): HTMLButtonElement {
  const b = toolButton(label, iconName, () => {
    if (b.classList.contains("done") || !insertIntoDoc(text, where)) return;
    const span = b.querySelector("span")!;
    b.classList.add("done");
    b.setAttribute("aria-disabled", "true");
    span.textContent = t("已插入");
    setTimeout(() => {
      b.classList.remove("done");
      b.removeAttribute("aria-disabled");
      span.textContent = short;
    }, 1500);
  }, short);
  return b;
}

/** 回答下面的按鈕（圖示加文字）：複製、插入到游標處、加到文件最後。 */
/** 最近一次問答（一般問答）：可以重新產生回答，或把問題拿回輸入框改了再送。 */
let last: Pending | null = null;

/** 把最近一次問答從畫面、對話紀錄拿掉（重新產生、編輯問題之前）。 */
function dropLast(): Pending | null {
  const p = last;
  if (!p || pending) return null;
  last = null;
  history = history.slice(0, -2);
  transcript = transcript.slice(0, -1);
  saveBtn.disabled = !transcript.length;
  persistChat();
  p.answer.remove();
  p.userBubble.remove();
  return p;
}

/** 接續追問（再短一點、更正式、改成條列、翻成英文）：照著改上一個回答（對話紀錄裡有它）。 */
function followUp(f: FollowUp): void {
  const action: AssistantAction = { id: `follow-${f.id}`, label: f.label, prompt: f.prompt, needsSelection: false, mode: "answer", group: "write" };
  void send(action.prompt(), action);
}

/** 最新的回答下面加「重新產生」與接續追問，問題旁邊加「編輯」（只有最新的那一組有）。 */
function offerRedo(p: Pending): void {
  for (const old of log.querySelectorAll(".assistant-redo, .assistant-edit, .assistant-followups, .assistant-retry")) old.remove();
  last = p;
  const redo = toolButton(t("重新產生這個回答（會再送出一次、再計費一次）"), "refresh-cw", () => {
    // 不能再送出時（例如換成 Claude 了）先說明原因，原來的回答留著。
    if (last?.compare && !compareOk(last.compare)) return;
    const q = dropLast();
    if (!q) return;
    attached = q.images;
    renderChips();
    void send(q.question, q.action, false, q.compare);
  }, t("重新產生"));
  redo.classList.add("assistant-redo");
  p.answer.querySelector(".assistant-tools")?.append(redo);
  // 接續追問：工作項目草稿、比較兩份文件的回答格式固定，不放。
  if (!p.action?.workItem && !p.compare && p.text.trim()) {
    const chips = document.createElement("div");
    chips.className = "assistant-followups";
    for (const f of FOLLOW_UPS) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = f.label();
      b.title = f.prompt();
      b.addEventListener("click", () => followUp(f));
      chips.append(b);
    }
    p.answer.append(chips);
  }
  // 動作（摘要、審稿…）的問題是固定的提示，沒有東西可以改。
  if (p.action) return;
  const edit = toolButton(t("編輯這個問題再送出"), "pencil", () => {
    const q = dropLast();
    if (!q) return;
    attached = q.images;
    renderChips();
    input.value = q.question;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  });
  edit.classList.add("assistant-edit");
  p.userBubble.append(edit);
}

function answerActions(el: HTMLElement, text: string, field?: string): void {
  const bar = document.createElement("div");
  bar.className = "assistant-tools";
  const insert = insertButton(t("插入到游標處"), "clipboard-paste", text, "cursor", t("插入"));
  const end = insertButton(t("加到文件最後"), "arrow-down-to-line", text, "end", t("加到最後"));
  // 中間開著工作項目時：「插入」「加到最後」換成「放進工作項目 ▾」（app/assistant-put.ts）。
  bar.append(toolButton(t("複製"), "copy", () => void copy(text), t("複製")), insert, end, putButton(() => text, [insert, end], false, field));
  el.append(bar);
  blockActions(el, text);
  trackAnswerDrag(el);
}

/** 語言標成 markdown／md 的程式碼區塊（開頭那一行）。 */
const MD_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(markdown|md)[ \t]*\n/i;

/**
 * 回答裡的程式碼區塊、表格、流程圖：右上角各有「複製」「插入」，只拿那一塊。
 * 用預覽的 `data-sourcepos` 對回原文：複製程式碼只複製內容，插入時連同 ``` 一起插入（保留 Markdown）；
 * 標成 markdown 的區塊插入裡面的內容。
 */
function blockActions(el: HTMLElement, text: string): void {
  const lines = text.split("\n");
  const body = el.querySelector(".assistant-answer");
  if (!body) return;
  for (const block of body.querySelectorAll<HTMLElement>(":scope > pre[data-sourcepos], :scope > table[data-sourcepos]")) {
    const m = /^(\d+):\d+-(\d+):\d+$/.exec(block.dataset.sourcepos ?? "");
    if (!m) continue;
    const source = lines.slice(Number(m[1]) - 1, Number(m[2])).join("\n");
    if (!source.trim()) continue;
    const isCode = block.tagName === "PRE";
    const content = isCode ? (block.querySelector("code")?.textContent ?? block.textContent ?? "").replace(/\n$/, "") : source;
    const wrap = document.createElement("div");
    wrap.className = "assistant-block";
    block.replaceWith(wrap);
    const tools = document.createElement("div");
    tools.className = "assistant-block-tools";
    // Markdown 的區塊（```markdown）插入的是裡面的內容：要的是那份筆記，不是一個程式碼區塊。
    const piece = isCode && MD_FENCE.test(source) ? content : source;
    const insert = insertButton(t("把這一塊插入到游標處"), "clipboard-paste", piece, "cursor", t("插入"));
    tools.append(toolButton(isCode ? t("複製程式碼") : t("複製表格"), "copy", () => void copy(content), t("複製")), insert, putButton(() => piece, [insert], true));
    wrap.append(tools, block);
  }
}

/** 套用取代或插入的建議：`from`、`to` 是要取代的範圍（插入時插在 `to` 後面，前後空一行，自成段落）。 */
function applySuggestion(view: EditorView, from: number, to: number, insert: boolean, next: string): void {
  if (insert) {
    const doc = view.state.doc;
    const { prefix, suffix } = insertPadding(to > 0 ? doc.sliceString(to - 1, to) : "", doc.sliceString(to, to + 1));
    view.dispatch({ changes: { from: to, insert: prefix + next + suffix }, userEvent: "input.ai" });
  } else view.dispatch({ changes: { from, to, insert: next }, userEvent: "input.ai" });
}

/**
 * 取代或插入的建議：文件還是送出時的樣子、可以修改時，差異直接標在文件裡（app/assistant-inline.ts），
 * 這裡的卡片只有「到建議的位置」與同樣的按鈕；文件改過、唯讀時是完整的差異卡片，看過再套用。
 */
function suggestionCard(el: HTMLElement, p: Pending, text: string): void {
  const r = p.range;
  const insert = p.mode === "insert";
  const next = p.mermaid ? mermaidBlock(text) : replacementText(text);
  const view = app.editor.view;
  const inline = !view.state.readOnly && r.to <= view.state.doc.length && view.state.sliceDoc(r.from, r.to) === r.original;
  const card = document.createElement("div");
  card.className = "assistant-card";
  const h = document.createElement("h4");
  h.textContent = insert
    ? r.from === r.to
      ? t("插入到游標處（建議）")
      : t("插入到選取的文字後面（建議）")
    : t("取代選取的文字（建議）");
  const bar = document.createElement("div");
  bar.className = "assistant-actions";
  const done = (message: string) => {
    bar.replaceChildren();
    const s = document.createElement("small");
    s.textContent = message;
    bar.append(s);
  };
  const applied = () => done(t("已套用（可以按 Ctrl+Z 復原）"));
  /** 完整的差異卡片（文件改過、唯讀，或標在文件裡的建議因為內容改了收起來）。 */
  const full = () => {
    const diff = document.createElement("div");
    diff.className = "assistant-diff";
    const line = (cls: string, s: string) => {
      const d = document.createElement("div");
      d.className = cls;
      d.textContent = s;
      return d;
    };
    diff.append(...(insert ? [] : r.original.split("\n").map((s) => line("del", `- ${s}`))), ...next.split("\n").map((s) => line("add", `+ ${s}`)));
    bar.replaceChildren(
      cardButton(t("放棄"), () => done(t("已放棄"))),
      cardButton(t("複製"), () => void copy(next)),
      cardButton(
        t("套用"),
        () => {
          const v = app.editor.view;
          if (!writable(v)) return;
          if (r.to > v.state.doc.length || v.state.sliceDoc(r.from, r.to) !== r.original) {
            toast(t("選取的那段文字已經改過了，請重新選取再試一次"), { tone: "error" });
            return;
          }
          applySuggestion(v, r.from, r.to, insert, next);
          applied();
        },
        true,
      ),
    );
    card.replaceChildren(h, diff, bar);
  };
  if (!inline) {
    full();
    el.append(card);
    return;
  }
  const id = nextId++;
  showInline(view, {
    id,
    from: r.from,
    to: r.to,
    insert,
    text: next,
    apply: (v, from, to) => applySuggestion(v, from, to, insert, next),
    ended: (how) => (how === "applied" ? applied() : how === "discarded" ? done(t("已放棄")) : full()),
  });
  const note = document.createElement("p");
  note.className = "assistant-card-note";
  note.textContent = insert ? t("建議插入的內容標在文件裡，看過再套用。") : t("要改的地方標在文件裡（刪除線是原本的文字），看過再套用。");
  // 建議在別的分頁（切走了）：切回那個分頁再按。
  const here = () => {
    if (inlineShown(app.editor.view, id)) return true;
    toast(t("建議標在送出時的那個分頁裡，請切回那個分頁。"));
    return false;
  };
  bar.append(
    cardButton(t("到建議的位置"), () => {
      if (!here()) return;
      revealInline(app.editor.view, id);
    }),
    cardButton(t("複製"), () => void copy(next)),
    cardButton(t("放棄"), () => here() && discardInline(app.editor.view, id)),
    cardButton(t("套用"), () => here() && writable(app.editor.view) && applyInline(app.editor.view, id), true),
  );
  card.append(h, note, bar);
  el.append(card);
}

/** 專案裡的檔案（`rel` 用 `/` 分隔）的完整路徑；沒有本機的專案時是 null。 */
function projectPath(rel: string): string | null {
  const root = localRoot();
  if (!root) return null;
  const sep = root.includes("\\") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + rel.replaceAll("/", sep);
}

/** 拿掉來自 Azure DevOps 的檔案（專案底下的另一份儲存庫、下載的 Wiki）；地端模型允許讀時全部留著。 */
async function withoutAdo<T>(list: T[], path: (x: T) => string | null | undefined): Promise<T[]> {
  if (!desktop || !list.length || adoAllowed()) return list;
  const paths = list.map(path).filter((p): p is string => !!p && !isRemote(p));
  const ado = new Set((await desktop.assistantAdoFiles(paths).catch(() => null)) ?? []);
  return ado.size ? list.filter((x) => !ado.has(path(x) ?? "")) : list;
}

/** 專案裡可以送給助理的筆記。 */
const sendableDocs = async () => withoutAdo(await indexedDocs().catch(() => []), (d) => d.path);

/** 第一次在這個專案送出：說明要送什麼、大約多少錢。 */
async function confirmFirst(chars: number, model: ClaudeModel, withDoc = docIncluded(), sent?: string): Promise<boolean> {
  // Android 版沒有專案資料夾：第一次送出問過一次就好。
  const root = app.workspaceRoot?.path ?? MOBILE_SCOPE;
  if (listed(app.settings.value.assistantConfirmed, root)) return true;
  const what = sent ?? [withDoc ? docName() : null, selection().text.trim() ? t("選取的文字") : null, t("你的問題")].filter(Boolean).join(t("、"));
  const choice = await choose(
    t("要把內容送到 Anthropic 嗎？"),
    t("這次會送出：{what}（約 {n} 字），估計費用約 {usd}。這個專案之後送出不會再問。", {
      what,
      n: chars.toLocaleString(),
      usd: formatUsd(estimateUsd(chars, model)),
    }),
    [
      { id: "cancel", label: t("取消") },
      { id: "send", label: t("送出"), primary: true },
    ],
  );
  if (choice !== "send") return false;
  app.settings.update({ assistantConfirmed: toggled(app.settings.value.assistantConfirmed, root, true) });
  return true;
}

/**
 * 送出問題。`countOnly`：不送出，只問 Claude API 這一題準確的輸入 token 數與費用（內容一樣會送到 Anthropic，
 * 所以前面的檢查與第一次的確認都照舊）。`compare`：比較兩份文件，送出的是那兩份（不帶目前的文件、選取的文字、
 * 專案的筆記、附件、之前的對話，也不上網），其他的檢查、確認、回答的顯示都和一般問答一樣。
 */
async function send(question: string, action: AssistantAction | null = null, countOnly = false, compare?: Compare): Promise<void> {
  if (!native || pending) return;
  // 這個自訂動作固定用某一個模型：先把助理換過去（標題列跟著換），之後的檢查與送出都照那一個。
  if (action?.provider && action.provider !== currentProvider()) {
    const on = action.provider === "local" ? localOn() : claudeOn();
    if (!on) {
      const which = action.provider === "local" ? t("地端模型") : t("Claude API 助理");
      return void toast(t("「{name}」指定用{which}，但它還沒開啟。", { name: action.label(), which }), {
        tone: "error",
        action: { label: t("打開設定"), run: () => settingsDialog.open(which) },
      });
    }
    app.settings.update({ assistantProvider: action.provider });
  }
  // 還沒問過有沒有金鑰（面板剛建立）：先問清楚再決定能不能送。
  if (hasKey === null) await refreshStatus();
  if (pending || blocked()) return;
  // 比較的兩份文字是存下來的：「重新產生」「重試」時可能已經換成別的模型，每次送出都要再檢查一次。
  if (compare && !compareOk(compare)) return;
  question = question.trim();
  // 只附了圖片或 PDF、沒打字：照樣送出，請 Claude 看附上的檔案。
  if (!question && !action && (attached.length || newPdfs)) question = t("請看附上的檔案。");
  if (!question) return;
  // 專案外的檔案：動作（翻譯、摘要…）就是要處理它，先問一次；一般的問題不附上它，照樣送出。
  // 接續追問（再短一點…）只用上一個回答，不用問。
  const outside = action && !action.needsTasks && !compare && !action.id.startsWith("follow-") ? outsideDoc() : null;
  if (outside) {
    const choice = await choose(
      t("要把專案外的文件送給 Claude 嗎？"),
      t("「{name}」不在允許 AI 的專案資料夾裡。「{action}」會把它的內容送到 Anthropic。", { name: docName(), action: action!.label() }),
      [
        { id: "cancel", label: t("取消") },
        { id: "send", label: t("送出"), primary: true },
      ],
    );
    if (choice !== "send" || pending || blocked()) return;
    outsideOk = outside;
    renderChips();
  }
  const sel = selection();
  if (action?.needsSelection && !sel.text.trim()) {
    toast(t("請先選取要「{name}」的文字", { name: action.label() }));
    return;
  }
  let index: ProjectIndex | undefined;
  if (action?.needsIndex) {
    const docs = await sendableDocs();
    index = projectIndex(
      docs.map((d) => ({ rel: d.rel, tags: d.info.tags })),
      docs.find((d) => d.path && d.path === app.cur.fileHandle?.path)?.rel ?? null,
    );
  }
  const viewed = viewedDoc();
  // 唯讀的檢視分頁（工作項目、Wiki 頁面等）：會改文件的動作（翻譯、改寫、續寫…）改成把結果顯示在助理裡，
  // 要用時再複製；不會去改原文。
  const mode = viewed ? "answer" : (action?.mode ?? "answer");
  // 問整個專案（一般問答才用）：挑出和問題相關的筆記。
  let notes: NoteText[] | undefined;
  // 工作項目草稿：只送選取的文字（沒選取時送目前的文件），不接續對話、不附筆記與附件、不上網查。
  const draft = !!action?.workItem;
  // 比較兩份文件也一樣只送那兩份。
  const solo = draft || !!compare;
  // 地端模型：不計費、不上網，內容留在公司裡（不用問要不要送到 Anthropic）。
  const local = currentProvider() === "local";
  const project = askProject && mode === "answer" && !solo;
  const curPath = app.cur.fileHandle?.path ?? null;
  // 問題裡指名的專案檔案與資料夾（一般問答才讀）；這段對話裡指名過的接著附上。
  const plain = mode === "answer" && !solo;
  const named = plain ? await namedFiles(question, curPath, (local ? LOCAL_PROJECT_LIMITS : PROJECT_LIMITS).perNote).catch(() => null) : null;
  // 問整個專案時指名了資料夾：只在那幾個資料夾裡找。
  const within = (rel: string): boolean => !named?.dirs.length || named.dirs.some((d) => inDir(rel, d));
  if (project) {
    const docs = (await sendableDocs()).filter((d) => d.path !== curPath && within(d.rel));
    const texts = await indexedTexts(docs).catch(() => []);
    // 筆記以外的檔案（程式碼、設定檔）：用問題裡的詞在專案裡搜尋。
    const known = new Set(docs.flatMap((d) => (d.path ? [d.path] : [])));
    if (curPath) known.add(curPath);
    const related = (await relatedFiles(question, known)).filter((f) => within(f.rel));
    const code = await withoutAdo(related, (f) => projectPath(f.rel));
    notes = pickNotes(
      [...docs.map((d, i) => ({ rel: d.rel, text: texts[i] ?? "" })).filter((n) => n.text.trim()), ...code],
      question,
      local ? LOCAL_PROJECT_LIMITS : undefined,
    );
    if (!notes.length && !named?.docs.length) {
      toast(t("專案裡沒有可以讀的檔案"));
      return;
    }
  }
  let fileDocs: FileDoc[] = plain ? [...(named?.docs ?? []), ...keptFiles.filter((k) => !named?.docs.some((d) => d.name === k.name))] : [];
  fileDocs = fileDocs.filter((d) => !notes?.some((n) => n.rel === d.name));
  let filesCut = false;
  let filesDropped = false;
  if (!local) ({ notes: fileDocs, cut: filesCut } = fitToTokens(fileDocs, CLAUDE_FILE_TOKENS));
  // 今日簡報：整個專案還沒完成的待辦（不送目前的文件）。
  let tasks: { today: string; list: string } | undefined;
  if (action?.needsTasks) {
    const docs = await sendableDocs();
    tasks = { today: todayLabel(new Date()), list: briefingTasks(docs.map((d) => ({ rel: d.rel, tasks: d.info.tasks }))) };
  }
  // 上面等專案的筆記時可能切到別的分頁（例如編輯中的 Wiki 頁面）：送出前再確認一次現在這一頁能不能送。
  if (blocked()) return;
  const draftDoc = draft && !sel.text.trim();
  if (draft && !sel.text.trim() && !(docIncluded() && (viewed?.text ?? app.editor.text).trim())) {
    toast(t("請先選取要轉成工作項目的文字"));
    return;
  }
  const ctx = {
    doc: (draft ? draftDoc : docIncluded() && !action?.needsTasks && !compare) ? { name: docName(), text: viewed?.text ?? app.editor.text } : null,
    selection: action?.needsTasks || compare ? "" : sel.text,
    index,
    notes,
    tasks,
  };
  // 一般問答：目前的文件送成可以標出處的區塊（回答會指出根據的是哪一段）；會改文件的動作照舊放在訊息裡。
  const citeDoc = mode === "answer" && !draft && ctx.doc?.text.trim() ? ctx.doc : null;
  // 問整個專案：筆記也送成可以標出處的區塊（一篇一個），按出處就能打開那篇、跳到那一段。
  const content = compare ? compareContent(compare.old, compare.next, question) : userContent(question, { ...ctx, doc: citeDoc ? null : ctx.doc, notes: undefined });
  const system = systemPrompt(mode, project, plain && !!localRoot());
  const model = app.settings.value.claudeModel;
  if (local && countOnly) {
    toast(t("地端模型不計費，不用估算。"));
    return;
  }
  // 工作項目草稿、比較兩份文件不帶附件：附上的圖片、PDF 留著，下一題再送。
  const sendImages = solo ? [] : attached;
  const sendPdfs = solo ? [] : pdfs;
  const images = sendImages.map(({ mediaType, data }) => ({ mediaType, data }));
  const documents = sendPdfs.map(({ mediaType, data }) => ({ mediaType, data }));
  const pdfChars = sendPdfs.reduce((n, p) => n + p.pages * PDF_PAGE_CHARS, 0);
  const noteChars = (notes?.reduce((n, x) => n + x.text.length, 0) ?? 0) + fileDocs.reduce((n, x) => n + x.text.length, 0);
  const sent = compare ? t("「{old}」和「{new}」兩份文件", { old: compare.old.name, new: compare.next.name }) : undefined;
  if (!local && !(await confirmFirst(content.length + (citeDoc?.text.length ?? 0) + noteChars + system.length + images.length * IMAGE_CHARS + pdfChars, model, draft ? draftDoc : docIncluded(), sent))) return;
  // 會改文件的動作、工作項目草稿、比較兩份文件不接續之前的對話（只看這一次的內容）。
  const messages = conversation(mode === "answer" && !solo ? sendableHistory(history, local) : [], content);
  if (images.length) messages[messages.length - 1] = { ...messages[messages.length - 1], images };
  if (citeDoc) messages[messages.length - 1] = { ...messages[messages.length - 1], doc: citeDoc };
  // PDF 附在這次對話的第一則訊息：之後接著問時前面的內容一樣，可以從快取讀取（比較便宜）。
  // 地端模型：問題裡提到的工作項目先讀出來，和問題一起送。
  const itemIds = local && adoAllowed() && mode === "answer" && !solo && !skipItems ? typedItems(question) : [];
  const itemDocs = itemIds.length ? await readItems(itemIds) : [];
  // 指名的檔案在前、專案裡找到的在後；地端模型一次讀不了太多，裁到它的上下文放得下（放不下的只附前面一段）。
  let attachedDocs = [...fileDocs.map(({ name, text }) => ({ name, text })), ...(notes ?? []).map((n) => ({ name: n.rel, text: n.text }))];
  if (local && attachedDocs.length) {
    const s = app.settings.value;
    const fixed = [system, s.localModelInstructions, ...messages.map((m) => m.content), citeDoc?.text ?? "", ...itemDocs.flatMap((d) => [d.name, d.text])];
    const used = fixed.reduce((n, x) => n + estimateTokens(x), 0);
    const fit = fitToTokens(attachedDocs, s.localModelContext - s.localModelMaxTokens - used - 400);
    attachedDocs = fit.notes;
    filesCut = fit.cut;
    // 一個都放不下：問題照樣送出（目前的文件、選取的文字還在），只是不附專案的檔案，並且在問題下面說明。
    filesDropped = !attachedDocs.length;
  }
  if (attachedDocs.length || itemDocs.length) {
    messages[messages.length - 1] = { ...messages[messages.length - 1], notes: [...attachedDocs, ...itemDocs] };
    rememberNotes(attachedDocs.map((n) => n.name));
  }
  const sentProject = notes?.filter((n) => attachedDocs.some((d) => d.name === n.rel)) ?? [];
  if (documents.length) messages[0] = { ...messages[0], images: [...documents, ...(messages[0].images ?? [])] };
  // 上網查只用在一般問答，而且設定裡要允許。
  const web = !local && webSearch && mode === "answer" && !solo && app.settings.value.claudeWebSearch;
  // 讀問題裡的網址：只看使用者打的問題（不是文件內容），也只用在一般問答。
  const webFetch = !local && mode === "answer" && !solo && !skipFetch && app.settings.value.claudeWebSearch ? urlHosts(question) : [];
  // 內容取自哪些檔案：原生端逐一檢查是不是來自 Azure DevOps（專案底下的另一份儲存庫、下載的 Wiki）。
  const sources = [
    ...(ctx.doc || ctx.selection.trim() ? [viewed ? viewedFile(issueView.shownKey ?? "") : curPath] : []),
    ...(compare ? [compare.old.path, compare.next.path] : []),
    ...attachedDocs.filter((d) => !fileDocs.some((f) => f.list && f.name === d.name)).map((d) => projectPath(d.name)),
  ].filter((p): p is string => !!p && !isRemote(p));
  const request = { model, system, messages, webSearch: web, webFetch, deep: deepThinking, sources };
  if (countOnly) {
    await showCount(request);
    return;
  }
  countEl.hidden = true;
  if (!solo) newPdfs = 0;
  const shown = action ? action.label() : question;
  const userBubble = bubble("user", shown);
  if (draft) {
    // 這個動作送出的範圍和平常不一樣，寫清楚。
    const s = document.createElement("small");
    s.className = "assistant-scope";
    s.textContent = draftDoc ? t("只送出「{name}」的內容", { name: docName() }) : t("只送出選取的 {n} 個字", { n: sel.text.length });
    userBubble.append(s);
  }
  for (const pdf of sendPdfs) {
    const s = document.createElement("small");
    s.className = "assistant-scope";
    s.textContent = t("附上 {name}", { name: pdf.name });
    userBubble.append(s);
  }
  for (const img of sendImages) {
    const thumb = document.createElement("img");
    thumb.className = "assistant-thumb";
    thumb.src = img.url;
    thumb.alt = img.name;
    userBubble.append(thumb);
  }
  // 之前問地端模型的那幾輪不送給 Claude：說清楚，免得以為它記得。
  if (!local && mode === "answer" && !solo && history.some((m) => m.local)) {
    const s = document.createElement("small");
    s.className = "assistant-scope";
    s.textContent = t("之前問地端模型的內容不會送給 Claude");
    userBubble.append(s);
  }
  const sentImages = sendImages;
  if (!solo) attached = [];
  renderChips();
  const scope = (text: string, title = ""): void => {
    const s = document.createElement("small");
    s.className = "assistant-scope";
    s.textContent = text;
    if (title) s.title = title;
    userBubble.append(s);
  };
  if (plain) {
    // 這段對話指名過的檔案留著，接著問時一起附上。
    keptFiles = fileDocs.slice(0, KEPT_FILES);
    const sentFiles = fileDocs.filter((f) => attachedDocs.some((d) => d.name === f.name));
    const lists = sentFiles.filter((d) => d.list);
    const contents = sentFiles.filter((d) => !d.list);
    if (contents.length) scope(t("附上專案裡 {n} 個檔案的內容", { n: contents.length }), contents.map((d) => d.name).join("\n"));
    if (lists.length) scope(t("附上 {n} 個資料夾的檔案清單", { n: lists.length }), lists.map((d) => d.name).join("\n"));
    if (named?.more) scope(t("資料夾裡還有 {n} 個檔案沒有讀（可以寫出檔名指定）", { n: named.more }));
    if (named?.outside) scope(t("專案以外的路徑不會讀取"));
  }
  if (notes?.length) {
    const onlyNotes = sentProject.every((n) => /\.(md|markdown)$/i.test(n.rel));
    scope(onlyNotes ? t("根據專案裡 {n} 篇筆記", { n: sentProject.length }) : t("根據專案裡 {n} 個檔案", { n: sentProject.length }), sentProject.map((n) => n.name).join("\n"));
  }
  if (filesDropped) scope(t("內容太長，沒有附上專案裡的檔案"), t("目前的文件和對話已經佔滿地端模型的上下文。可以開新的對話、拿掉目前的文件，或在設定調高上下文長度"));
  else if (filesCut) scope(t("內容太長，只附上一部分"));
  const answer = bubble("assistant");
  answer.classList.add("loading");
  answer.textContent = t("思考中…");
  const id = nextId++;
  pending = { id, answer, text: "", question, shown, sources: new Map(), cites: [], plain: "", action, userBubble, images: sentImages, compare, mode, mermaid: !!action?.mermaid, local, range: { from: sel.from, to: sel.to, original: sel.text } };
  // 比較是從對話框送出的：輸入框裡打到一半的問題留著。
  if (!compare) input.value = "";
  setRunning(true);
  try {
    skipFetch = false;
    skipItems = false;
    if (local) await native.localModelSend(id, { system, messages, deep: false, sources });
    else await native.assistantSend(id, request);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

function setRunning(on: boolean): void {
  sendBtn.replaceChildren(icon(on ? "circle-stop" : "corner-down-left"));
  sendBtn.title = on ? t("停止") : t("送出（Enter）");
  sendBtn.setAttribute("aria-label", sendBtn.title);
  renderNotice();
}

function fail(message: string): void {
  const p = pending;
  if (!p) return;
  p.answer.classList.remove("loading");
  p.answer.classList.add("error");
  p.answer.textContent = message;
  pending = null;
  setRunning(false);
  offerRetry(p);
}

/**
 * 沒有回答（錯誤、被拒絕）：下面放「重試」，一般的問題再放「編輯問題」把問題拿回輸入框，不用重打。
 * 這一題沒有進對話紀錄，拿掉泡泡就好。只有最新的那一題有。
 */
function offerRetry(p: Pending): void {
  for (const old of log.querySelectorAll(".assistant-retry")) old.remove();
  const bar = document.createElement("div");
  bar.className = "assistant-tools assistant-retry";
  const take = (): boolean => {
    if (pending || (p.compare && !compareOk(p.compare))) return false;
    p.answer.remove();
    p.userBubble.remove();
    attached = p.images;
    renderChips();
    return true;
  };
  bar.append(toolButton(t("再送出一次"), "refresh-cw", () => take() && void send(p.question, p.action, false, p.compare), t("重試")));
  if (!p.action && !p.compare)
    bar.append(
      toolButton(t("編輯這個問題再送出"), "pencil", () => {
        if (!take()) return;
        input.value = p.question;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      }, t("編輯問題")),
    );
  p.answer.append(bar);
}

function onRun(e: AssistantRunEvent): void {
  const p = pending;
  if (!p || e.id !== p.id) return;
  if (e.kind === "delta") {
    p.text += e.text;
    p.plain += e.text;
    p.answer.classList.remove("loading");
    showAnswer(p.answer, unwrapMarkdown(p.text), p.cites);
    log.scrollTop = log.scrollHeight;
    return;
  }
  if (e.kind === "error") return fail(e.message);
  if (e.kind === "source") {
    p.sources.set(e.url, e.title);
    return;
  }
  if (e.kind === "cite") {
    // 剛剛那一段的出處：標記接在那一段後面。
    p.text = appendMarks(p.text, citeMarks(p.cites, e.cites));
    if (p.text.trim()) showAnswer(p.answer, unwrapMarkdown(p.text), p.cites);
    return;
  }
  pending = null;
  // 整份回答包在 ```markdown 裡：拿掉外框，照一般的 Markdown 顯示、複製、插入（見 unwrapMarkdown）。
  if (p.mode === "answer") p.text = unwrapMarkdown(p.text);
  // 引用的網頁列在回答最後（也會跟著存成筆記、插入文件）。
  if (p.sources.size && p.text.trim()) {
    const list = [...p.sources].map(([url, title]) => `- [${title.replace(/[[\]]/g, "")}](${url})`);
    const heading = "**" + t("來源") + "**";
    p.text = [p.text.trimEnd(), heading, list.join("\n")].join("\n\n");
  }
  // 根據的原文也列在最後；畫面上的編號按了會跳到那一段。
  if (p.cites.length && p.text.trim()) p.text = [p.text.trimEnd(), citesMarkdown(p.cites)].join("\n\n");
  p.answer.classList.remove("loading");
  if (e.stop === "refusal" && !p.text.trim()) {
    p.answer.classList.add("error");
    p.answer.textContent = t("Claude 沒有回答這個要求。");
    offerRetry(p);
  } else {
    showAnswer(p.answer, p.text || t("（沒有回答）"), p.cites);
    if (e.stop === "max_tokens" || e.stop === "pause_turn") {
      const s = document.createElement("small");
      s.className = "assistant-cut";
      s.textContent = e.stop === "max_tokens" ? t("回答太長，後面被截斷了。") : t("搜尋還沒做完，回答可能不完整；可以再問一次。");
      p.answer.append(s);
    }
    if (p.text.trim()) transcript.push({ question: p.shown, answer: p.text });
    saveBtn.disabled = !transcript.length;
    if (p.mode !== "answer" && p.text.trim()) suggestionCard(p.answer, p, p.text);
    else if (p.mode === "answer" && p.text.trim()) {
      answerActions(p.answer, p.text, p.action?.fillField);
      offerRedo(p);
      if (p.action?.workItem) {
        workItemDraftCard(p.answer, p.text);
        // 卡片加在回答後面：捲到看得到「建立工作項目…」。
        log.scrollTop = log.scrollHeight;
      }
      const from = p.local ? { local: true } : {};
      history = [...history, { role: "user" as const, content: p.question, ...from }, { role: "assistant" as const, content: p.cites.length ? p.plain : p.text, ...from }].slice(-12);
    }
  }
  persistChat();
  if (usage && !e.local) usage = { ...usage, usd: e.monthUsd };
  renderUsage();
  setRunning(false);
}

/** 問 Claude API 這一題的輸入 token 數，顯示在輸入框上方；內容變了（打字、換附件）就收起來。 */
async function showCount(request: Parameters<NonNullable<typeof native>["assistantCount"]>[0]): Promise<void> {
  if (!native) return;
  countEl.hidden = false;
  countEl.classList.remove("error");
  countEl.textContent = t("計算中…");
  counting = true;
  try {
    const { tokens, usd } = await native.assistantCount(request);
    countEl.textContent = t("這一題的輸入是 {n} 個 token，約 {usd}（回答的費用另計）", { n: tokens.toLocaleString(), usd: formatUsd(usd) });
  } catch (e) {
    countEl.classList.add("error");
    countEl.textContent = e instanceof Error ? e.message : String(e);
  } finally {
    counting = false;
  }
}

/** 檔案轉成 Base64（一次轉太長的陣列會超出引數上限，分段）。 */
function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** 讀進要附上的 PDF：數量、大小不對時提示。回傳有沒有處理（是不是 PDF）。 */
async function attachPdf(f: File): Promise<boolean> {
  if (f.type !== PDF_TYPE && !/\.pdf$/i.test(f.name)) return false;
  const name = f.name || t("文件.pdf");
  if (pdfs.length >= MAX_PDFS) {
    toast(t("一次最多附 {n} 份 PDF", { n: MAX_PDFS }));
    return true;
  }
  if (pdfs.reduce((n, p) => n + p.bytes, 0) + f.size > MAX_PDF_BYTES) {
    toast(t("「{name}」太大了：PDF 加起來最多 20 MB", { name }), { tone: "error" });
    return true;
  }
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") {
    toast(t("「{name}」不是 PDF 檔", { name }), { tone: "error" });
    return true;
  }
  const first = pdfs.length === 0;
  pdfs.push({ mediaType: PDF_TYPE, data: base64(bytes), name, bytes: f.size, pages: pdfPages(bytes) });
  newPdfs++;
  // 第一次附 PDF 時說明一次：會一直帶著、依頁數計費。
  if (first) toast(t("PDF 依頁數計費（每頁約 2,500 token），不需要時按 × 拿掉。"), { duration: 8000 });
  return true;
}

/** 讀進要附上的圖片或 PDF：格式、大小、張數不對時提示，不送出。 */
async function attachFiles(files: File[]): Promise<void> {
  for (const f of files) {
    // 地端模型：PDF 讀不了，圖片要設定成能看圖（拖進來、貼上時也擋下來，不要送出去才失敗）。
    if (currentProvider() === "local") {
      const pdf = f.type === PDF_TYPE || /\.pdf$/i.test(f.name);
      if (pdf || !app.settings.value.localModelVision) {
        toast(pdf ? t("地端模型讀不了 PDF：請改用 Claude，或把要問的內容貼成文字") : t("這個地端模型沒有設定成可以看圖片（設定 → 地端模型 → 可以看圖片）"), { tone: "error" });
        continue;
      }
    }
    if (await attachPdf(f)) continue;
    if (attached.length >= MAX_IMAGES) {
      toast(t("一次最多附 {n} 張圖片", { n: MAX_IMAGES }));
      break;
    }
    if (!(IMAGE_TYPES as readonly string[]).includes(f.type)) {
      toast(t("「{name}」不是 PDF，也不是 PNG、JPEG、GIF 或 WebP 圖片", { name: f.name || t("圖片") }), { tone: "error" });
      continue;
    }
    if (f.size > MAX_IMAGE_BYTES) {
      toast(t("「{name}」超過 5 MB", { name: f.name || t("圖片") }), { tone: "error" });
      continue;
    }
    attached.push({
      mediaType: f.type as AssistantImage["mediaType"],
      data: base64(new Uint8Array(await f.arrayBuffer())),
      name: f.name || t("貼上的圖片"),
      url: URL.createObjectURL(f),
    });
  }
  renderChips();
  input.focus();
}

/** 把這次對話存成專案裡的一份筆記，並打開它。 */
async function saveNote(): Promise<void> {
  const root = app.workspaceRoot;
  if (!desktop || !root || !transcript.length) return;
  const now = new Date();
  const text = transcriptMarkdown(transcript, now, docIncluded() ? docName() : null);
  try {
    const path = await desktop.createEntry(root.path, noteName(now), false);
    app.fileListCache = null;
    app.indexStale = true;
    await app.fileTree?.refresh([root.path]);
    await openPath(path);
    if (app.cur.fileHandle?.path !== path || app.editor.text) return;
    app.editor.replaceAll(text, { isolate: true });
    await app.save(false);
    announce(t("已存成筆記「{name}」", { name: noteName(now) }));
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), { tone: "error" });
  }
}

function stop(): void {
  if (!pending) return;
  void native?.assistantCancel(pending.id);
  const p = pending;
  pending = null;
  p.answer.classList.remove("loading");
  if (p.text) showAnswer(p.answer, p.text, p.cites);
  else p.answer.textContent = t("已停止");
  setRunning(false);
  void refreshStatus();
}

/** 目前這份對話是哪個專案的（對話跟著專案：切換專案時換成那個專案上次的對話）。 */
let chatRoot: string | null = null;

/** 記下這個專案的對話（重開程式、切回來時接著問）。 */
function persistChat(): void {
  if (chatRoot) saveChat(chatRoot, { history, transcript });
}

/** 專案換了（或面板剛建立）：換成這個專案上次的對話。 */
function syncChat(): void {
  const root = app.workspaceRoot?.path ?? null;
  if (root === chatRoot || pending) return;
  chatRoot = root;
  history = [];
  keptFiles = [];
  transcript = [];
  last = null;
  pdfs = [];
  newPdfs = 0;
  log.replaceChildren();
  const saved = root ? loadChat(root) : null;
  if (saved) showSaved(saved, t("上次在這個專案的對話（按「新對話」重新開始）"));
  saveBtn.disabled = !transcript.length;
  renderChips();
}

/** 把存下來的一段對話放回畫面（重開之後、從對話紀錄打開），可以接著問。 */
function showSaved(saved: SavedChat, label: string): void {
  // 以前存的對話沒有記是問誰的：設定過地端模型就當成問地端模型的，不送給 Claude。
  const local = saved.untagged && !!app.settings.value.localModelUrl;
  history = local ? saved.history.map((m) => ({ ...m, local: true })) : saved.history;
  transcript = saved.transcript;
  const note = document.createElement("small");
  note.className = "assistant-restored";
  note.textContent = label;
  log.replaceChildren(note);
  for (const item of transcript) {
    bubble("user", item.question);
    const answer = bubble("assistant");
    // 以前存的對話也一樣拿掉整份回答的外框。
    const text = unwrapMarkdown(item.answer);
    showAnswer(answer, text);
    answerActions(answer, text);
  }
  log.scrollTop = log.scrollHeight;
}

/** 目前的對話收進對話紀錄（按「新對話」、打開之前的對話時）。 */
function archiveCurrent(): void {
  if (chatRoot && transcript.length) archiveChat(chatRoot, { history, transcript }, chatTime(chatRoot) ?? Date.now());
}

/** 從對話紀錄打開一段之前的對話：目前的那一段收進紀錄，換成它接著問。 */
function openArchived(id: string): void {
  if (pending) return void toast(t("助理還在回答，等它答完（或按停止）再換對話。"));
  if (!chatRoot) return;
  const chosen = takeArchived(chatRoot, id);
  if (!chosen) return;
  archiveCurrent();
  keptFiles = [];
  last = null;
  pdfs = [];
  newPdfs = 0;
  showSaved(chosen, t("之前的對話，可以接著問"));
  persistChat();
  saveBtn.disabled = false;
  renderChips();
  input.focus();
}

function newChat(): void {
  if (pending) stop();
  // 原本的對話收進「對話紀錄」，之後可以再打開接著問。
  const kept = !!chatRoot && transcript.length > 0;
  archiveCurrent();
  // 沒有開專案時對話不會留下來：按錯了可以從通知的「復原」拿回來（還沒開始問新的之前）。
  const old = { history, transcript, last, pdfs, newPdfs, nodes: [...log.childNodes] };
  history = [];
  keptFiles = [];
  transcript = [];
  persistChat();
  last = null;
  pdfs = [];
  newPdfs = 0;
  renderChips();
  saveBtn.disabled = true;
  log.replaceChildren();
  input.focus();
  if (kept || !old.transcript.length) return;
  toast(t("已開始新對話"), {
    duration: 8000,
    action: {
      label: t("復原"),
      run: () => {
        if (pending || transcript.length || log.childElementCount) return void toast(t("已經開始新的對話，原本的對話拿不回來了。"));
        ({ history, transcript, last, pdfs, newPdfs } = old);
        log.replaceChildren(...old.nodes);
        renderChips();
        saveBtn.disabled = false;
        log.scrollTop = log.scrollHeight;
      },
    },
  });
}

/** 模型的短名稱（標題列放不下完整的說明）。 */
function shortModel(m: ClaudeModel): string {
  return m.replace(/^claude-(\w+)-(\d+)-(\d+)$/, (_, n: string, a, b) => `${n[0].toUpperCase()}${n.slice(1)} ${a}.${b}`);
}

function renderModel(): void {
  const m = app.settings.value.claudeModel;
  const local = currentProvider() === "local";
  const name = document.createElement("span");
  name.textContent = local ? localModelLabel() : shortModel(m);
  // 模型的圖示放在名稱前面（和標題列的助理按鈕一樣）。
  const provider = currentProvider();
  modelBtn.replaceChildren(...(provider ? [providerIcon(provider, 14)] : []), name, icon("chevron-down"));
  modelBtn.title = t("模型：{name}（按一下換）", { name: local ? localModelLabel() : MODEL_LABELS[m]() });
  modelBtn.setAttribute("aria-label", modelBtn.title);
}

/** 模型選單：開著的 Claude 模型和地端模型（只開一個時就只列那一個）。 */
function modelMenu(): MenuEntry[] {
  const both = claudeOn() && localOn();
  const entries: MenuEntry[] = [];
  if (claudeOn()) {
    if (both) entries.push({ heading: "Claude API" });
    for (const m of CLAUDE_MODELS)
      entries.push({
        label: MODEL_LABELS[m](),
        iconEl: () => providerIcon("claude", 16),
        checked: () => currentProvider() === "claude" && app.settings.value.claudeModel === m,
        run: () => app.settings.update({ claudeModel: m, assistantProvider: "claude" }),
      });
  }
  if (localOn()) {
    if (both) entries.push({ heading: t("地端模型") });
    entries.push({
      label: localModelLabel(),
      iconEl: () => localModelIcon(16),
      checked: () => currentProvider() === "local",
      run: () => app.settings.update({ assistantProvider: "local" }),
    });
  }
  return entries;
}

function headButton(label: string, iconName: string, run: () => void, extra = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `btn icon-only ${extra}`.trim();
  b.title = label;
  b.setAttribute("aria-label", label);
  b.append(icon(iconName));
  b.addEventListener("click", run);
  return b;
}


/** 助理的字級（和編輯區分開）：套用到側欄的 `--assistant-font`。 */
function applyFont(): void {
  panel?.style.setProperty("--assistant-font", `${app.settings.value.assistantFontSize}px`);
}

/** 放大（1）、縮小（-1）助理的字，0 是恢復預設；到上下限時說明。 */
export function changeAssistantFont(delta: number): void {
  const now = app.settings.value.assistantFontSize;
  const size = delta === 0 ? DEFAULT_SETTINGS.assistantFontSize : Math.min(ASSISTANT_FONT_RANGE.max, Math.max(ASSISTANT_FONT_RANGE.min, now + delta));
  if (size === now) {
    if (delta) announce(delta > 0 ? t("已經是最大的字級（{size}px）", { size }) : t("已經是最小的字級（{size}px）", { size }));
    return;
  }
  app.settings.update({ assistantFontSize: size });
}

/** 「＋」選單裡的開關：和輸入框上方的標籤是同一組狀態。 */
function composerToggles(): ComposerToggle[] {
  const toggle = (label: string, hint: string, iconName: string, on: boolean, set: (v: boolean) => void): ComposerToggle => ({
    label,
    hint,
    icon: iconName,
    on,
    set: (v) => (set(v), renderChips()),
  });
  const list = [toggle(t("目前的文件"), docName(), "file-text", docIncluded(), includeDocument)];
  const web = toggle(t("上網查"), t("讓 Claude 上網搜尋（每次搜尋約 US$0.01）"), "globe", webSearch, (v) => (webSearch = v));
  // 設定沒開：一樣列出來（不然會以為沒有這個功能），按了說明要到設定開啟。
  if (!app.settings.value.claudeWebSearch) {
    web.hint = t("要先在設定開啟「允許上網查資料」");
    web.blocked = () =>
      toast(t("上網查資料要先在設定開啟「允許上網查資料」（每次搜尋約 US$0.01）。"), {
        action: { label: t("打開設定"), run: () => settingsDialog.open(t("Claude API 助理")) },
      });
  }
  // 上網查是 Claude 才有的：用地端模型時不列出（內容不出公司）。
  if (currentProvider() !== "local") list.push(web);
  const local = currentProvider() === "local";
  if (app.workspaceRoot)
    list.push(toggle(t("問整個專案"), local ? t("從專案裡找相關的檔案一起送出") : t("從專案裡找相關的筆記與檔案一起送出，回答會標出處"), "folder-open", askProject, (v) => (askProject = v)));
  // 深入思考：地端模型不列出（模型沒有思考模式）。
  if (local) return list;
  list.push(toggle(t("深入思考"), t("想得比較仔細，回答比較慢，費用也比較高"), "brain", deepThinking, (v) => (deepThinking = v)));
  return list;
}

function build(): HTMLElement {
  const aside = document.createElement("aside");
  aside.className = "assistant-panel";
  aside.id = "assistant-panel";
  aside.setAttribute("aria-label", t("助理"));
  aside.hidden = true;

  // 標題列：助理、模型（oMarker 的選單）、新對話、關閉。
  const head = document.createElement("div");
  head.className = "assistant-head";
  const title = document.createElement("h2");
  const titleText = document.createElement("span");
  titleText.className = "assistant-title-text";
  titleText.textContent = t("助理");
  // 不另外放圖示：右邊的模型按鈕已經有模型的圖示（右側欄裡「助理」兩個字也收起來，只剩圖示會重複）。
  title.append(titleText);
  modelBtn = document.createElement("button");
  modelBtn.type = "button";
  modelBtn.id = "assistant-model";
  modelBtn.className = "assistant-model";
  setupMenu(modelBtn, null, modelMenu);
  renderModel();
  const spacer = document.createElement("span");
  spacer.className = "assistant-spacer";
  saveBtn = headButton(t("存成筆記"), "file-down", () => void saveNote());
  saveBtn.disabled = true;
  // 沒有自己的關閉鈕：助理是右側欄的一頁，切到別頁或收起右側欄就好。
  head.append(
    title,
    modelBtn,
    spacer,
    headButton(t("縮小助理的字（Ctrl+-）"), "a-arrow-down", () => changeAssistantFont(-1), "assistant-font"),
    headButton(t("放大助理的字（Ctrl+=）"), "a-arrow-up", () => changeAssistantFont(1), "assistant-font"),
    saveBtn,
    chatListButton({
      root: () => chatRoot,
      current: () => ({ transcript, at: chatRoot ? chatTime(chatRoot) : null }),
      open: openArchived,
    }),
    headButton(t("新對話"), "message-square-plus", newChat),
  );

  notice = document.createElement("div");
  notice.className = "assistant-notice";
  log = document.createElement("div");
  log.className = "assistant-log";
  log.setAttribute("aria-live", "polite");
  // 回答裡的連結用系統的瀏覽器開啟，不在編輯器裡換頁。
  log.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    // 出處 [[筆記名稱]]：在編輯器打開那份筆記。
    if (a.hasAttribute("data-wikilink")) return void openWiki(wikiTarget(a)).catch(() => toast(t("找不到這份筆記"), { tone: "error" }));
    if (/^https?:\/\//.test(a.href)) openUrl(a.href);
  });

  // 輸入框：上面是這次會送出的內容（打開的選項），下緣是「＋」與送出。
  const box = document.createElement("div");
  box.className = "assistant-input";
  chips = document.createElement("div");
  chips.className = "assistant-chips";
  chips.setAttribute("aria-label", t("這次會送給 Claude 的內容"));
  input = document.createElement("textarea");
  input.rows = 2;
  // 手機、平板的螢幕鍵盤：Enter 是換行，用右下角的按鈕送出（不提快速鍵）。
  input.placeholder = isMobileApp ? t("問助理…（/ 選動作）") : t("問助理…（Enter 送出、Shift+Enter 換行、/ 選動作）");
  input.setAttribute("aria-label", t("問助理"));
  input.addEventListener("keydown", (e) => {
    // 注音、倉頡選字時的 Enter 不是送出。
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !isMobileApp) {
      e.preventDefault();
      void send(input.value);
    }
  });
  acceptTextDrops(box);
  // 下緣只有「＋」（附加、開關、寫作動作）、估計的費用與送出；常用動作在對話區還是空的時候排在上方（app/assistant-composer.ts）。
  const bar = document.createElement("div");
  bar.className = "assistant-quick";
  sendBtn = document.createElement("button");
  sendBtn.type = "button";
  sendBtn.className = "btn icon-only btn-primary assistant-send";
  sendBtn.addEventListener("click", () => (pending ? stop() : void send(input.value)));
  // 附圖片：按迴紋針選檔案，或直接在輸入框貼上。
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = [...IMAGE_TYPES, PDF_TYPE, ".pdf"].join(",");
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.addEventListener("change", () => {
    void attachFiles([...(fileInput.files ?? [])]);
    fileInput.value = "";
  });
  input.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/") || f.type === PDF_TYPE);
    if (!files.length) return;
    e.preventDefault();
    void attachFiles(files);
  });
  // 估算：送出前先看這一題準確的 token 數與費用（「＋」選單；估算中不能再按）。
  const count = () => {
    if (counting) return;
    if (!input.value.trim()) return void toast(t("先輸入問題，再估算"));
    void send(input.value, null, true);
  };
  countEl = document.createElement("p");
  countEl.className = "assistant-count";
  countEl.setAttribute("role", "status");
  countEl.hidden = true;
  // 問題改了：剛才算的數字不準了，收起來。
  input.addEventListener("input", () => {
    countEl.hidden = true;
    renderCost();
  });
  costEl = document.createElement("button");
  costEl.type = "button";
  costEl.className = "assistant-cost";
  costEl.hidden = true;
  costEl.title = t("估計的費用（按一下算準確的 token 數）");
  costEl.addEventListener("click", count);
  bar.append(fileInput, costEl, sendBtn);
  box.append(chips, countEl, input, bar);
  box.addEventListener("click", (e) => {
    if (e.target === box) input.focus();
  });

  // 最下面一行小字：說明與本月費用。
  const foot = document.createElement("div");
  foot.className = "assistant-foot";
  const note = document.createElement("span");
  note.className = "assistant-note";
  noteEl = note;
  renderNote();
  // 按一下看今天、最近 7 天、上個月和每天的用量（app/assistant-usage.ts）。
  const usageButton = document.createElement("button");
  usageButton.type = "button";
  usageButton.className = "assistant-usage";
  initUsagePanel(usageButton);
  usageEl = usageButton;
  // 送出過批次才顯示：進度與結果（app/assistant-batch.ts）。
  const batchButton = document.createElement("button");
  batchButton.type = "button";
  batchButton.className = "assistant-batches";
  initBatchButton(batchButton);
  foot.append(note, batchButton, usageEl);

  aside.append(head, notice, log, box, foot);
  const parts: ComposerParts = {
    log,
    bar,
    actions: () => ({
      main: ASSISTANT_ACTIONS.filter((x) => x.group === "main"),
      more: [...ASSISTANT_ACTIONS.filter((x) => x.group === "write"), ...customActions(app.settings.value.assistantActions)],
    }),
    run: (a) => void send(a.prompt(), a),
    // 「建議連結和標籤」是給專案裡的筆記用的：正在看工作項目等檢視分頁時不列出來。地端模型不列出不適合的動作。
    available: (a) => !(a.needsIndex && viewedDoc()) && localFits(a),
    // 地端模型讀不了 PDF；圖片要在設定打開「能看圖」。都不行時不列出。
    attachLabel: () => (currentProvider() !== "local" ? t("圖片或 PDF…") : app.settings.value.localModelVision ? t("圖片…") : null),
    hasSelection: () => !!selected().text.trim(),
    toggles: composerToggles,
    attach: () => {
      fileInput.accept = (currentProvider() === "local" ? [...IMAGE_TYPES] : [...IMAGE_TYPES, PDF_TYPE, ".pdf"]).join(",");
      fileInput.click();
    },
    // 比較兩份文件要有專案資料夾（Android 版沒有）。
    compare: isMobileApp ? undefined : () => openCompare(),
    manageActions: () => settingsDialog.open(t("Claude API 助理")),
    pinned: () => app.settings.value.assistantPinned,
    setPinned: (keys) => app.settings.update({ assistantPinned: keys }),
  };
  const { plus, more, renderRow } = initComposer(parts);
  // 輸入框開頭打「/」：列出動作（app/assistant-slash.ts）。
  initSlash(input, box, parts);
  // 釘選、自訂動作、翻譯的語言改了：動作列跟著換。
  app.settings.subscribe((_s, changed) => {
    if (changed.includes("assistantPinned") || changed.includes("assistantActions") || changed.includes("assistantTranslateTo") || providerChanged(changed)) renderRow();
  });
  // 手機版面：「＋」與「更多…」改成從下面拉起來的選單（app/assistant-phone.ts）。
  if (isMobileApp) initPhoneSheet({ ...parts, usage: () => usageEl.textContent ?? "" }, plus, more);
  // 滑鼠移進來時更新選取的字數；內容沒變不重畫（重畫會讓剛好按下去的標籤按鈕失效）。
  aside.addEventListener("pointerenter", () => {
    if (chipsKey() !== shownChips) renderChips();
  });
  // 切到工作項目、Wiki 等檢視分頁（不會觸發 selectionchange），或它的內容讀好了：更新「目前的文件」與能不能送出。
  // 以前要把滑鼠移進助理才會更新，看起來像是要把分頁拖進來才附得上。
  let viewTimer = 0;
  const viewChanged = () => {
    if (!assistantOpen()) return;
    clearTimeout(viewTimer);
    viewTimer = window.setTimeout(() => {
      if (chipsKey() !== shownChips) renderChips();
      renderNotice();
      renderRow();
    }, 100);
  };
  const views = new MutationObserver(viewChanged);
  views.observe(app.workspace, { attributes: true, attributeFilter: ["class"] });
  const pane = document.querySelector(".issue-pane:not(.history-pane)");
  if (pane) views.observe(pane, { attributes: true, attributeFilter: ["data-source", "data-source-name"], childList: true, subtree: true });
  // 打字時問題裡出現或拿掉網址：更新「讀網頁」的標籤。
  input.addEventListener("input", () => {
    if (chipsKey() !== shownChips) renderChips();
  });
  // 焦點在助理裡時，Ctrl+= / Ctrl+- / Ctrl+0 調整助理的字，不動編輯區的字級。
  aside.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const delta = e.key === "=" || e.key === "+" ? 1 : e.key === "-" ? -1 : e.key === "0" ? 0 : null;
    if (delta === null) return;
    e.preventDefault();
    e.stopPropagation();
    changeAssistantFont(delta);
  });
  // 視窗不夠寬時右側欄是蓋在文件上的抽屜：Esc 收起。
  aside.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && drawerQuery.matches) {
      e.preventDefault();
      toggleAssistant(false);
    }
  });
  return aside;
}

/**
 * 助理的面板（右側欄的一頁，app/right-tabs.ts 放進右側欄並控制顯示）。`create` 為 false 時只回傳已經建好的，
 * 還沒建就是 null：第一次要顯示時才建立。
 */
export function assistantPanel(create: true): HTMLElement;
export function assistantPanel(create: boolean): HTMLElement | null;
export function assistantPanel(create: boolean): HTMLElement | null {
  if (!panel && create && native) {
    panel = build();
    applyFont();
    setRunning(false);
    // 面板不一定是「切到助理」時才建立（啟動時右側欄還停在助理、用 ◨ 打開右側欄），建好就問金鑰與用量。
    void refreshStatus();
  }
  return panel;
}

/** 助理這一頁顯示出來了（切到這頁、打開右側欄）：更新內容，游標放進輸入框。 */
export function assistantShown(): void {
  if (!panel) return;
  syncChat();
  renderModel();
  renderChips();
  renderNotice();
  void refreshStatus();
  input.focus();
}

/**
 * 把選取的文字（從預覽、編輯區、其他程式）拖到輸入區：放在游標的位置（還沒點過時接在最後），
 * 整個輸入區都可以放，不用剛好對準輸入框；拖到上面時輸入區框起來。拖進來的是檔案（圖片、PDF）時附到問題上。
 */
function acceptTextDrops(box: HTMLElement): void {
  const isText = (e: DragEvent) => !!e.dataTransfer && !e.dataTransfer.types.includes("Files") && e.dataTransfer.types.includes("text/plain");
  box.addEventListener("dragover", (e) => {
    if (!isText(e) || input.disabled) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "copy";
    box.classList.add("drop-target");
  });
  box.addEventListener("dragleave", (e) => {
    if (!box.contains(e.relatedTarget as Node | null)) box.classList.remove("drop-target");
  });
  document.addEventListener("dragend", () => box.classList.remove("drop-target"));
  // 拖進來的是檔案（圖片、PDF）：附到問題上，不交給「拖曳開檔」。
  const isFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  box.addEventListener("dragover", (e) => {
    if (!isFiles(e) || input.disabled) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "copy";
    box.classList.add("drop-target");
  });
  box.addEventListener("drop", (e) => {
    box.classList.remove("drop-target");
    if (isFiles(e) && !input.disabled) {
      e.preventDefault();
      e.stopPropagation();
      void attachFiles([...(e.dataTransfer?.files ?? [])]);
      return;
    }
    if (!isText(e) || input.disabled) return;
    const text = e.dataTransfer!.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    e.stopPropagation();
    const focused = document.activeElement === input;
    const from = focused ? input.selectionStart : input.value.length;
    const to = focused ? input.selectionEnd : input.value.length;
    // 前面已經有字時隔一個空白，免得黏在一起。
    const gap = from > 0 && !/\s$/.test(input.value.slice(0, from)) ? " " : "";
    input.setRangeText(gap + text, from, to, "end");
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** 專案換了（例如剛打開專案）：助理開著時更新「這次會送出的內容」與能不能送出，不會停在「請先開啟專案資料夾」。 */
export function assistantContextChanged(): void {
  if (!assistantOpen()) return;
  syncChat();
  renderChips();
  renderNotice();
}

/** 打開（右側欄切到「助理」，收著就打開）或關閉（切到右側欄的別頁；沒有別頁就收起右側欄）。 */
export function toggleAssistant(open = !assistantOpen()): void {
  if (!native || !assistantEnabled()) return;
  if (open) {
    if (!app.rightOutlineShown) setRightOutline(true);
    selectRightTab("assistant");
    return;
  }
  const other = availableRightTabs().find((tab) => tab !== "assistant" && tab !== "history");
  if (other && !drawerQuery.matches) selectRightTab(other);
  else setRightOutline(false);
  app.editor.view.focus();
}

/** 從快速開啟（標題列的搜尋框）問助理：打開助理、把問題放進輸入框後送出（還不能送出時留在輸入框，提示寫在助理裡）。 */
export function askAssistant(question: string): void {
  if (!assistantEnabled() || !question.trim()) return;
  toggleAssistant(true);
  if (!panel) return;
  input.value = question.trim();
  // 第一次打開時要先知道有沒有金鑰，否則會被當成還沒設定而不送出。
  void refreshStatus().then(() => send(input.value));
}

/** 目前不能送出的原因（比較兩份文件的對話框用）；可以送出時是 null。還沒問過有沒有金鑰時先問。 */
export async function assistantBlocked(): Promise<ReturnType<typeof blocked>> {
  // 面板還沒建立時（從指令面板、選單開始比較）只問金鑰，不畫面板。
  if (native && hasKey === null) {
    if (panel) await refreshStatus();
    else hasKey = await native.assistantKeyStatus().catch(() => false);
  }
  return blocked();
}

/** 目前的文件（編輯區裡的，或正在看的專案 Office 文件）：名稱、文字、檔案的路徑，和是不是 Azure DevOps 的內容。 */
export function assistantDoc(): { name: string; text: string; path: string | null; ado: boolean } {
  const viewed = viewedDoc();
  if (viewed) return { ...viewed, path: viewedFile(issueView.shownKey!), ado: isAdoView(issueView.shownKey!) };
  return { name: tabName(app.active), text: app.editor.text, path: app.cur.fileHandle?.path ?? null, ado: !!(app.active.wiki || app.active.attachment) };
}

/** 比較的兩份文件現在可以送給目前選的模型嗎；不行時說明原因。 */
function compareOk(compare: Compare): boolean {
  const refused = [compare.old, compare.next].find((side) => !compareAllowed(side, app.workspaceRoot?.path ?? null, adoAllowed()));
  if (!refused) return true;
  if (refused.ado) {
    const why = adoBlocked();
    toast(why.message, { tone: "error", action: why.action });
  } else {
    toast(t("「{name}」不是允許 AI 的專案資料夾裡的檔案，不會送給 AI。", { name: refused.name }), { tone: "error" });
  }
  return false;
}

/**
 * 比較兩份文件（對話框按「比較」之後）：打開助理，走和一般問答同一條送出的路。
 * 送出前再檢查一次：兩份都要是目前的文件或允許 AI 的專案資料夾裡的檔案、加起來不超過上限；
 * 助理的總開關、專案允許、Azure DevOps／GitHub 的內容照 `send` 原本的檢查。不能送時說明原因，回傳 false。
 */
export async function sendCompare(compare: Compare): Promise<boolean> {
  const b = await assistantBlocked();
  if (b) {
    toast(b.message, { tone: "error", action: b.action });
    return false;
  }
  if (!compareOk(compare)) return false;
  const chars = compare.old.text.length + compare.next.text.length;
  if (chars > COMPARE_LIMIT) {
    toast(t("兩份文件加起來約 {n} 字，超過一次能比較的上限（{max} 字），沒有送出。", { n: chars.toLocaleString(), max: COMPARE_LIMIT.toLocaleString() }), { tone: "error" });
    return false;
  }
  if (pending) {
    toast(t("助理還在回答上一題，等它答完（或按停止）再比較。"));
    return false;
  }
  toggleAssistant(true);
  if (!panel) return false;
  const names = { old: compare.old.name, new: compare.next.name };
  const action: AssistantAction = {
    id: "compare",
    label: () => t("比較「{old}」（舊的）和「{new}」（新的）", names),
    prompt: comparePrompt,
    needsSelection: false,
    mode: "answer",
    group: "write",
  };
  await send(action.prompt(), action, false, compare);
  return true;
}

/** 常用動作（指令面板用）：打開側欄並執行。 */
export function runAssistantAction(id: AssistantAction["id"]): void {
  const action = [...ASSISTANT_ACTIONS, ...customActions(app.settings.value.assistantActions)].find((a) => a.id === id);
  if (!action) return;
  toggleAssistant(true);
  // 第一次打開時要先知道有沒有金鑰，否則會被當成還沒設定而不送出。
  void refreshStatus().then(() => send(action.prompt(), action));
}

export function initAssistant(): void {
  initViewSelectionBar();
  // 翻譯要翻成的語言（app/assistant-translate.ts）：動作的名稱和提示跟著它。
  translateTo.lang = app.settings.value.assistantTranslateTo;
  app.settings.subscribe((_s, changed) => {
    if (changed.includes("assistantTranslateTo")) translateTo.lang = app.settings.value.assistantTranslateTo;
  });
  // 上次送出的批次：還在處理的問一次狀態，做完的領結果（面板沒打開也領）。
  void initAssistantBatch();
  if (!native) return;
  void native.onAssistantRun(onRun);
  // 視窗回到前面、回到這個分頁時檢查是不是換月了。
  window.addEventListener("focus", refreshUsageIfNewMonth);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refreshUsageIfNewMonth());
  // 切換分頁、選取文字時更新「這次會送出的內容」。
  let timer = 0;
  document.addEventListener("selectionchange", () => {
    trackViewSelection();
    if (!assistantOpen()) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => (renderChips(), renderNotice()), 200);
  });
  app.settings.subscribe((_s, changed) => {
    if (!panel) return;
    if (changed.includes("claudeModel") || providerIconChanged(changed)) renderModel();
    if (changed.includes("claudeModel") || providerChanged(changed)) renderCost();
    if (changed.includes("assistantFontSize")) applyFont();
    if (providerChanged(changed) || changed.some((k) => k === "assistantProjects" || k === "claudeMonthlyLimit")) void refreshStatus();
    // 開關改了：右側欄的分頁跟著出現或消失（關掉時正在看助理的話，右側欄會換到別頁或收起）。
    if (changed.includes("claudeApiEnabled") || changed.includes("localModelEnabled")) app.applyLayout();
  });
}

/** 指令面板的「助理：自訂動作…」：打開助理和「更多」選單。 */
export function openAssistantMore(): void {
  toggleAssistant(true);
  panel?.querySelector<HTMLButtonElement>("#assistant-write")?.click();
}

/** 設定改了金鑰之後（設定頁呼叫）。 */
export function assistantKeyChanged(): void {
  if (panel) void refreshStatus();
}

/** 滑鼠（拖著檔案）在助理的輸入區上：放開是附到問題上，不是開檔（拖曳開檔的提示文字用）。 */
export function overAssistantInput(target: EventTarget | null): boolean {
  return !!panel && target instanceof Element && !!target.closest("#assistant-panel .assistant-input");
}
