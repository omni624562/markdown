/**
 * 助理的「比較兩份文件」（畫面）：選兩份文件（例如兩個版本的規格、合約），請助理列出實質的差異
 * （改了哪些規定、數字、期限、責任歸屬；新增與刪掉的段落），不是逐字的差異。
 *
 * - 入口：助理面板（還沒開始對話時的「比較兩份文件…」、「＋」與「更多…」選單）、指令面板的「助理：比較兩份文件…」、
 *   文件分頁的右鍵選單與檔案面板檔案的選單「助理：和另一份文件比較…」。每個入口開的是同一個對話框，送出走同一條路。
 * - 對話框：上面是「舊的版本」、下面是「新的版本」，中間的按鈕對調；按其中一份換成別的文件（有搜尋框的清單：
 *   目前的文件、已開啟的分頁、專案裡的文件）。讀到內容後顯示兩份共幾個字、估計的費用；太長、內容一樣、空的都說明原因，不能送。
 * - 可以比的：目前編輯區裡的文件，以及允許 AI 的專案資料夾裡的 Markdown、純文字檔與 Word（.docx：正在看的、
 *   已經開成分頁的，或從檔案面板的選單選的；清單裡不列還沒開過的 Word 檔）。Azure DevOps／GitHub 的工作項目、
 *   Wiki、專案外面的檔案都不行。
 *
 * 規則（哪些檔案、送出的內容、上限）在 assistant-compare.ts；送出與三層保護在 app/assistant.ts 的 `sendCompare`、`send`。
 */
import { COMPARE_LIMIT, type CompareSide, compareAllowed, compareKind, comparePrompt, compareStatus } from "../assistant-compare.ts";
import { estimateUsd, formatUsd, systemPrompt } from "../assistant-text.ts";
import { fuzzyScore } from "../commands.ts";
import { desktop, isRemote } from "../desktop.ts";
import { t } from "../i18n.ts";
import { viewedFile } from "../item-tabs.ts";
import type { Doc } from "../main.ts";
import { basename, folderLabel } from "../paths.ts";
import { loadDraft } from "../session.ts";
import { icon } from "../ui/icons.ts";
import { Picker } from "../ui/picker.ts";
import { toast } from "../ui/toast.ts";
import { currentProvider } from "./assistant-provider.ts";
import { adoAllowed, adoBlocked, assistantBlocked, assistantDoc, assistantEnabled, sendCompare } from "./assistant.ts";
import { app } from "./context.ts";
import { docName } from "./doc-names.ts";
import { itemTabs } from "./item-tabs.ts";
import { officeText, wordText } from "./office-view.ts";
import { indexedDocs, indexedTexts } from "./workspace-ui.ts";

/** 可以選來比較的一份文件。 */
interface Source {
  /** 目前的文件是 `current`，其他的是檔案的路徑。 */
  key: string;
  name: string;
  /** 所在的資料夾（清單與對話框裡的說明）。 */
  where: string;
  group: "current" | "open" | "project";
  path: string | null;
  /** Azure DevOps 的內容（開著的 Wiki 頁面、附件分頁）。 */
  ado?: boolean;
  load(): Promise<string>;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const unreadable = (path: string) => new Error(t("無法讀取「{name}」", { name: basename(path) }));

/** 允許 AI 的專案資料夾（本機）；沒有時是 null。 */
function projectRoot(): string | null {
  const root = app.workspaceRoot?.path;
  return root && !isRemote(root) ? root : null;
}

/** 目前的文件（編輯區裡的，或正在看的專案 Office 文件）。 */
function currentSource(): Source {
  const doc = assistantDoc();
  return {
    key: "current",
    name: doc.name,
    where: t("目前的文件"),
    group: "current",
    path: doc.path,
    ado: doc.ado,
    load: async () => assistantDoc().text,
  };
}

/** 專案裡一個檔案的文字：開著的分頁用編輯中的內容（還沒存檔的修改也算），否則讀檔。 */
async function loadPath(path: string): Promise<string> {
  if (compareKind(path) === "word") return wordText(path);
  const tab = app.docs.find((d) => (d === app.active ? app.cur.fileHandle?.path : d.path) === path);
  if (tab === app.active) return app.editor.text;
  if (tab) return tab.state?.doc.toString() ?? loadDraft(tab.id) ?? "";
  const indexed = (await indexedDocs().catch(() => [])).find((d) => d.path === path);
  if (indexed) return (await indexedTexts([indexed]))[0];
  const [text] = (await desktop?.readDocs([path])) ?? [];
  if (text == null) throw unreadable(path);
  return text;
}

/** 專案資料夾裡的一個檔案（呼叫前已經確認在專案裡、是可以比的類型）。 */
function fileSource(path: string, group: Source["group"]): Source {
  return { key: path, name: basename(path), where: folderLabel(path, app.workspaceRoot), group, path, load: () => loadPath(path) };
}

/**
 * 可以選的文件：目前的文件、已開啟的分頁（專案裡的檔案；Word 要已經讀好）、專案裡的 Markdown 與純文字檔。
 * 只列允許 AI 的專案資料夾裡的檔案；工作項目、Wiki 頁面的分頁不是檔案，不會出現在這裡。
 */
async function listSources(): Promise<Source[]> {
  const root = projectRoot();
  const current = currentSource();
  const out = new Map<string, Source>([[current.key, current]]);
  if (!root) return [...out.values()];
  const inProject = (path: string | null | undefined): path is string => !!path && path !== current.path && compareAllowed({ path, current: false }, root);
  const add = (path: string | null | undefined, group: Source["group"]) => {
    if (inProject(path) && compareKind(path) && !out.has(path)) out.set(path, fileSource(path, group));
  };
  // 已開啟的文件分頁（編輯中的 Wiki 頁面沒有檔案路徑，不會列出來）。
  for (const d of app.docs) if (!d.wiki && !d.attachment) add(d === app.active ? app.cur.fileHandle?.path : d.path, "open");
  // 已經開成分頁、讀好了的 Word 檔。
  for (const tab of itemTabs) {
    const path = viewedFile(tab.key);
    if (path && officeText(tab.key)) add(path, "open");
  }
  const indexed = await indexedDocs().catch(() => []);
  for (const d of indexed) add(d.path, "project");
  // 索引只有 .md／.markdown：其他的純文字檔從檔案清單補上。
  if (desktop) {
    app.fileListCache ??= await desktop.listFiles(root).catch(() => []);
    for (const f of app.fileListCache) add(f.path, "project");
  }
  return [...out.values()];
}

// ---- 選文件的清單（和 Ctrl+P 一樣的清單） ----

let picker: Picker<Source> | null = null;
/** 這次打開清單：可以選的文件、不列出來的那一份（另一邊已經選的）、選了之後做什麼。 */
let picking: { sources: Promise<Source[]>; skip: string | null; done(source: Source): void } | null = null;

function pickSource(sources: Promise<Source[]>, skip: string | null, done: (source: Source) => void): void {
  picking = { sources, skip, done };
  const groups: Record<Source["group"], () => string> = {
    current: () => t("目前的文件"),
    open: () => t("已開啟"),
    project: () => app.workspaceRoot?.name ?? t("專案裡的文件"),
  };
  picker ??= new Picker<Source>({
    label: t("選擇要比較的文件"),
    placeholder: t("輸入檔名找文件…"),
    empty: () => t("找不到可以比較的文件（專案資料夾裡的 Markdown、純文字檔，或已經開啟的 Word 檔）。"),
    detailColumn: true,
    query: async (text) => {
      const list = (await picking!.sources).filter((s) => s.key !== picking!.skip);
      if (!text.trim()) return list.slice(0, 300);
      return list
        .map((s) => ({ s, score: Math.max(fuzzyScore(text, s.name) * 2, fuzzyScore(text, `${s.where}/${s.name}`)) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 300)
        .map((x) => x.s);
    },
    render: (s) => ({
      title: s.name,
      detail: s.group === "current" ? "" : s.where,
      icon: "file-text",
      section: groups[s.group](),
    }),
    pick: (s) => picking?.done(s),
  });
  picker.open();
}

// ---- 對話框 ----

/** 檔名太長時一定留著的結尾字數。 */
const NAME_TAIL = 12;
type Slot = "old" | "next";
interface Side {
  source: Source | null;
  /** 讀到的文字；還在讀是 undefined，讀不到是錯誤。 */
  text?: string;
  error?: string;
}

/**
 * 開「比較兩份文件」的對話框。`preset`：從分頁或檔案的選單開的那一份（放在「舊的版本」，目前的文件放「新的版本」；
 * 就是目前的文件時和沒有指定一樣）。不能用助理、那一份不能送時說明原因，不開對話框。
 */
export async function openCompare(preset?: { path?: string; tab?: Doc }): Promise<void> {
  if (!assistantEnabled()) return void toast(t("助理還沒開啟。"), { tone: "error" });
  const b = await assistantBlocked();
  if (b) return void toast(b.message, { tone: "error", action: b.action });
  const root = projectRoot();
  if (!root) return void toast(t("請先開啟專案資料夾；助理只在允許 AI 的專案裡使用。"), { tone: "error" });
  if (document.querySelector("dialog.compare-dialog[open]")) return;

  const current = currentSource();
  let other: Source | null = null;
  const tab = preset?.tab;
  const path = tab ? (tab === app.active ? null : tab.path) : (preset?.path ?? null);
  if (tab && tab !== app.active && (tab.wiki || tab.attachment)) {
    // 編輯中的 Wiki 頁面、附件：和助理面板同一個規則，只有地端模型允許讀 Azure DevOps 時可以比。
    if (!adoAllowed()) {
      const why = adoBlocked();
      return void toast(why.message, { tone: "error", action: why.action });
    }
    other = { key: `tab:${tab.id}`, name: docName(tab), where: "Azure DevOps", group: "open", path: null, ado: true, load: async () => tab.state?.doc.toString() ?? loadDraft(tab.id) ?? "" };
  } else if ((tab && tab !== app.active) || preset?.path) {
    const name = tab ? docName(tab) : basename(path!);
    if (!compareAllowed({ path, current: false }, root)) {
      return void toast(t("「{name}」不是允許 AI 的專案資料夾裡的檔案，不會送給 AI。", { name }), { tone: "error" });
    }
    if (path !== current.path) {
      if (!compareKind(path!)) return void toast(t("「{name}」不是可以比較的文件（Markdown、純文字檔或 Word）。", { name }), { tone: "error" });
      other = fileSource(path!, "open");
    }
  }

  const sides: Record<Slot, Side> = { old: { source: other }, next: { source: current } };
  const sources = listSources();
  const model = app.settings.value.claudeModel;

  const dialog = el("dialog", "choice compare-dialog");
  dialog.setAttribute("aria-labelledby", "compare-title");
  const title = el("h2", "", t("比較兩份文件"));
  title.id = "compare-title";
  const intro = el("p", "", t("請助理列出實質的差異：改了哪些規定、數字、期限、責任歸屬，新增與刪掉的段落（不是逐字比對）。"));
  const form = el("form", "compare-form");
  form.method = "dialog";

  const labels: Record<Slot, string> = { old: t("舊的版本"), next: t("新的版本") };
  const buttons = {} as Record<Slot, HTMLButtonElement>;
  const row = (slot: Slot) => {
    const box = el("div", "compare-side");
    const label = el("span", "compare-label", labels[slot]);
    label.id = `compare-label-${slot}`;
    const b = el("button", "compare-doc");
    b.type = "button";
    b.dataset.side = slot;
    b.addEventListener("click", () => {
      const skip = sides[slot === "old" ? "next" : "old"].source?.key ?? null;
      pickSource(sources, skip, (s) => choose(slot, s));
    });
    buttons[slot] = b;
    box.append(label, b);
    return box;
  };
  const swap = el("button", "btn btn-small compare-swap");
  swap.type = "button";
  swap.append(icon("arrow-down-up"), t("新舊對調"));
  swap.title = t("把舊的版本和新的版本對調");
  const status = el("p", "compare-status");
  status.setAttribute("role", "status");
  // 地端模型：內容留在公司裡、不計費，不要寫成送到 Anthropic。
  const local = currentProvider() === "local";
  const note = el(
    "p",
    "pdf-hint",
    local ? t("兩份文件的內容會送到地端模型。回答顯示在助理面板，可以複製、插入文件。") : t("兩份文件的內容會送到 Anthropic（Claude API）。回答顯示在助理面板，可以複製、插入文件。"),
  );
  const actions = el("div", "choice-actions");
  const cancel = el("button", "btn", t("取消"));
  cancel.type = "button";
  const send = el("button", "btn btn-primary", t("比較"));
  send.disabled = true;
  actions.append(cancel, send);
  form.append(row("old"), swap, row("next"), status, note, actions);
  dialog.append(title, intro, form);

  const render = () => {
    for (const slot of ["old", "next"] as const) {
      const s = sides[slot].source;
      const b = buttons[slot];
      // 檔名太長時截掉中間，留著結尾（兩個版本的檔名常常只差最後幾個字：「…v1.md」「…v2.md」）。
      const name = el("span", "compare-name");
      name.classList.toggle("split", !!s && s.name.length > NAME_TAIL * 2);
      if (s && s.name.length > NAME_TAIL * 2) name.append(el("span", "compare-name-head", s.name.slice(0, -NAME_TAIL)), el("span", "compare-name-tail", s.name.slice(-NAME_TAIL)));
      else name.textContent = s ? s.name : t("選擇文件…");
      const where = el("small", "compare-where", s ? s.where : "");
      b.replaceChildren(icon(s ? "file-text" : "file-plus"), name, where, icon("chevron-down"));
      b.classList.toggle("empty", !s);
      b.title = s ? [s.path ?? s.name, t("按一下換成別的文件")].join("\n") : t("選擇要比較的文件");
      b.setAttribute("aria-label", t("{side}：{name}", { side: labels[slot], name: s ? s.name : t("選擇文件…") }));
    }
    swap.disabled = !sides.old.source && !sides.next.source;
    status.classList.remove("error");
    send.disabled = true;
    const failed = (["old", "next"] as const).find((slot) => sides[slot].error);
    if (failed) {
      status.classList.add("error");
      status.textContent = sides[failed].error!;
      return;
    }
    if (!sides.old.source || !sides.next.source) {
      status.textContent = t("選好兩份文件就可以比較。");
      return;
    }
    if (sides.old.text === undefined || sides.next.text === undefined) {
      status.textContent = t("讀取中…");
      return;
    }
    const st = compareStatus(sides.old.text, sides.next.text);
    const n = st.chars.toLocaleString();
    if (st.ok) {
      const chars = st.chars + systemPrompt("answer").length + comparePrompt().length;
      status.textContent = local ? t("兩份共約 {n} 字（地端模型不計費）。", { n }) : t("兩份共約 {n} 字，估計費用約 {usd}（{model}）。", { n, usd: formatUsd(estimateUsd(chars, model)), model });
      send.disabled = false;
      return;
    }
    status.classList.add("error");
    if (st.reason === "too-long") {
      status.textContent = t("兩份共約 {n} 字，超過一次能比較的上限（{max} 字），不會送出。請先把要比的章節各自存成比較短的檔案再比。", { n, max: COMPARE_LIMIT.toLocaleString() });
    } else if (st.reason === "same") status.textContent = t("這兩份文件的內容一模一樣，沒有差異可以比。");
    else status.textContent = t("「{name}」是空的，沒有內容可以比。", { name: sides[st.reason === "empty-old" ? "old" : "next"].source!.name });
  };

  /** 把 `source` 放到 `slot`，讀它的文字。 */
  const choose = (slot: Slot, source: Source) => {
    const side: Side = { source };
    sides[slot] = side;
    render();
    void source.load().then(
      (text) => (side.text = text),
      (e) => (side.error = message(e)),
    ).then(() => {
      if (sides[slot] === side && dialog.open) render();
    });
  };

  swap.addEventListener("click", () => {
    [sides.old, sides.next] = [sides.next, sides.old];
    render();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const { old, next } = sides;
    if (send.disabled || !old.source || !next.source || old.text === undefined || next.text === undefined) return;
    const side = (s: Side): CompareSide => ({ name: s.source!.name, text: s.text!, path: s.source!.path, current: s.source!.key === "current", ...(s.source!.ado && { ado: true }) });
    dialog.close();
    void sendCompare({ old: side(old), next: side(next) });
  });

  document.body.append(dialog);
  dialog.showModal();
  render();
  for (const slot of ["old", "next"] as const) if (sides[slot].source) choose(slot, sides[slot].source!);
  // 游標放在「舊的版本」上：還沒選時按 Enter 就開清單。
  buttons.old.focus();
}

/** 指令面板、選單的項目要不要列出來（助理沒開就不列）。 */
export function compareReady(): boolean {
  return !!desktop && assistantEnabled();
}

/** 檔案的選單（檔案面板、原始碼控制）：這個檔案可以拿來比嗎。 */
export function comparableFile(path: string): boolean {
  return compareReady() && !!compareKind(path);
}
