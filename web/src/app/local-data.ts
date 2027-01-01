/**
 * 這台電腦上存下的資料：「清除這台電腦上的資料…」的對話框、中斷 Azure DevOps 連線時一起清除、
 * 換了伺服器或帳號時自動清掉上一個連線留下的內容。
 *
 * 伺服器上的東西、使用者的檔案、設定、連線與權杖都不動。清完重新載入介面（開著的分頁和沒存的內容會保留），
 * 記憶體裡各處記住的清單才會一起消失。
 */
import { desktop } from "../desktop.ts";
import type { AdoAccount } from "../desktop.ts";
import { t } from "../i18n.ts";
import { forgetWikiTabs, savedWikiTabs } from "../session.ts";
import * as storage from "../storage.ts";
import { toast } from "../ui/toast.ts";
import { isFileShortcut, parseShortcuts } from "../wiki-shortcuts.ts";
import { app } from "./context.ts";

/** 從伺服器讀來、記在瀏覽器儲存空間裡的清單與同事資料（整個鍵，或以這些字開頭的鍵）。 */
const SERVER_KEYS = [
  "work-items-known",
  "today-last",
  "sprint-review-cache",
  "assign-favorites",
  "teams-mail",
  "notices",
  "notices-read",
  "due-items",
  "due-sent",
  "wi-notified",
  "ado-tags",
  "workitem-seen",
  "workitem-seen-mine",
  "focus-log",
  "focus",
  "due-dismissed",
  "wi-child-hidden",
  "workitem-folded",
  "teams-done-asked",
  "board-project",
  "board-team",
  "comet-project",
  "comet-team",
  "ado-wiki",
  "offline-kept",
  "ado-wikis",
  "workitem-filter",
  "item-tabs",
];
const SERVER_PREFIXES = ["known:", "ado-wiki-pages:", "scope:", "wi-create-", "wi-child-kind:", "wiki-template:", "sprint-review-areas:"];
const CHAT_KEYS = ["assistant-chats", "assistant-chat-archive"];
/** 上次連線的伺服器與帳號：換了就清掉上一個留下的內容。 */
const OWNER = "data-owner";

export function serverKeys(all: string[] = storage.keys()): string[] {
  return all.filter((k) => SERVER_KEYS.includes(k) || SERVER_PREFIXES.some((p) => k.startsWith(p)));
}

/** 這些鍵佔多少位元組（字串在記憶體裡一個字兩個位元組，當成估計值）。 */
function bytesOf(keys: string[]): number {
  return keys.reduce((n, k) => {
    const v = storage.load(k);
    return v === null ? n : n + (k.length + v.length) * 2;
  }, 0);
}

/** `1536000` → `1.5 MB`；不到 0.1 MB 的寫 KB，沒有東西時是空字串。 */
export function sizeLabel(bytes: number): string {
  if (bytes <= 0) return "";
  if (bytes >= 1024 * 1024 * 0.1) return `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

interface Sizes {
  pages: number;
  lists: number;
  attachments: number;
  chats: number;
  history: number;
}

async function sizes(): Promise<Sizes> {
  const native = (await desktop?.localDataSizes().catch(() => null)) ?? { offline: 0, attachments: 0, history: 0 };
  return { pages: native.offline, lists: bytesOf(serverKeys()), attachments: native.attachments, chats: bytesOf(CHAT_KEYS), history: native.history };
}

type Kind = keyof Sizes;

/** 清掉選的幾種。回傳刪不掉、還留著的位元組數（例如附件還被別的程式開著）。 */
async function clear(kinds: ReadonlySet<Kind>): Promise<number> {
  if (kinds.has("lists")) for (const k of serverKeys()) storage.remove(k);
  // 保留離線的清單跟著副本一起清（副本沒了，清單留著會說有其實沒有）。
  if (kinds.has("pages")) storage.remove("offline-kept");
  if (kinds.has("chats")) for (const k of CHAT_KEYS) storage.remove(k);
  if (kinds.has("pages") && kinds.has("lists")) storage.remove(OWNER);
  if (!desktop) return 0;
  const left = await desktop.localDataClear({ offline: kinds.has("pages"), attachments: kinds.has("attachments"), history: kinds.has("history") });
  return (left?.offline ?? 0) + (left?.attachments ?? 0) + (left?.history ?? 0);
}

/** 重新載入介面：記憶體裡記住的清單一起消失（開著的分頁和沒存的內容會保留）。 */
async function reload(): Promise<void> {
  await app.settings.saved();
  location.reload();
}

const SERVER_KINDS: ReadonlySet<Kind> = new Set<Kind>(["pages", "lists", "attachments"]);

/** 正在編輯的 Wiki 頁面與附件（還開著的分頁）。 */
const serverDocs = () => app.docs.filter((d) => d.wiki || d.attachment);

/** 關掉正在編輯的 Wiki 頁面與附件：有沒存的修改時逐一詢問。按了取消（還有分頁留著）時回傳 false。 */
export async function closeServerDocs(): Promise<boolean> {
  await app.closeTabs(serverDocs());
  return serverDocs().length === 0;
}

/**
 * 中斷連線時一起清除：從伺服器存下來的內容（看過的頁面、清單與同事資料、下載的附件）、編輯過的 Wiki 分頁、
 * 釘選的工作項目與 Wiki（本機檔案的捷徑留著）、設定裡的「我的成員」，`chats` 時連同助理的對話；然後重新載入介面。
 * 換帳號時的自動清除（`ownerChanged`）不動釘選、成員與對話：那是使用者自己整理的，而且沒有先問過。
 */
export async function clearServerData(chats: boolean): Promise<void> {
  forgetWikiTabs();
  const files = parseShortcuts(storage.load(SHORTCUTS)).filter(isFileShortcut);
  if (files.length) storage.save(SHORTCUTS, JSON.stringify(files));
  else storage.remove(SHORTCUTS);
  app.settings.update({ adoMembers: [], adoDefaultProject: "", adoDefaultTeam: "" });
  await clear(chats ? new Set<Kind>([...SERVER_KINDS, "chats"]) : SERVER_KINDS);
  await reload();
}

const SHORTCUTS = "wiki-shortcuts";

const ownerOf = (a: AdoAccount) => `${a.url}|${a.name}`.toLowerCase();

/**
 * 連線成功（或啟動時讀到帳號）之後呼叫：和上次不是同一台伺服器、同一個帳號時，清掉上一個連線存下的內容，
 * 不然換了伺服器之後，同一個編號的工作項目會先顯示成上一台伺服器的那一份。回傳 true 代表清過了（介面會重新載入）。
 */
export async function ownerChanged(account: AdoAccount): Promise<boolean> {
  const now = ownerOf(account);
  const before = storage.load(OWNER);
  if (before === now) return false;
  if (before === null) {
    // 第一次記下來（或剛清過）：沒有上一個連線的內容要清。
    storage.save(OWNER, now);
    return false;
  }
  await clear(SERVER_KINDS);
  storage.save(OWNER, now);
  toast(t("已清除上一個連線在這台電腦上存下的內容。"));
  await reload();
  return true;
}

function check(title: string, note: string, size: string, on: boolean): { row: HTMLLabelElement; box: HTMLInputElement } {
  const row = document.createElement("label");
  row.className = "clear-row";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = on;
  const text = document.createElement("span");
  text.append(Object.assign(document.createElement("b"), { textContent: title }), Object.assign(document.createElement("small"), { textContent: note }));
  row.append(box, text, Object.assign(document.createElement("span"), { className: "clear-size", textContent: size }));
  return { row, box };
}

function keptCount(): number {
  try {
    const v: unknown = JSON.parse(storage.load("offline-kept") ?? "[]");
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return 0;
  }
}

/** 「清除這台電腦上的資料…」：選要清哪幾種，清完重新載入介面。 */
export async function openClearData(): Promise<void> {
  const size = await sizes();
  const kept = keptCount();
  const dialog = document.createElement("dialog");
  dialog.className = "choice clear-data";
  dialog.setAttribute("aria-labelledby", "clear-data-title");
  const h = Object.assign(document.createElement("h2"), { id: "clear-data-title", textContent: t("清除這台電腦上的資料") });
  const lead = Object.assign(document.createElement("p"), { textContent: t("選擇要從這台電腦刪除的內容。伺服器上的工作項目、Wiki 和你的檔案都不會動。") });
  const list = document.createElement("div");
  list.className = "clear-list";
  const rows: { kind: Kind; box: HTMLInputElement }[] = [];
  const add = (kind: Kind, title: string, note: string, on: boolean) => {
    const { row, box } = check(title, note, sizeLabel(size[kind]), on);
    box.name = kind;
    rows.push({ kind, box });
    list.append(row);
  };
  add(
    "pages",
    t("看過的工作項目與 Wiki 頁面"),
    kept ? t("離線副本、圖片、修改紀錄，包含標成「保留離線」的 {n} 頁", { n: kept }) : t("離線副本、圖片、修改紀錄"),
    true,
  );
  add("lists", t("記住的清單與同事資料"), t("工作項目清單、Sprint 進度、今天、同事的姓名、帳號與信箱"), true);
  add("attachments", t("下載的附件"), t("打開附件時放在暫存資料夾的檔案"), true);
  add("chats", t("助理的對話"), t("所有專案裡問過的問題與回答"), true);
  const sep = document.createElement("div");
  sep.className = "clear-sep";
  list.append(sep);
  add("history", t("文件的歷史"), t("你存檔時留下的舊版本（清掉後不能還原成舊版）"), false);
  const foot = Object.assign(document.createElement("p"), {
    className: "clear-foot",
    textContent: t("不會刪除：你的檔案、設定、連線與權杖。清除後第一次打開各個頁面會重新從伺服器讀取。"),
  });
  const actions = document.createElement("div");
  actions.className = "choice-actions";
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: t("取消") });
  const go = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-danger" });
  actions.append(cancel, go);
  dialog.append(h, lead, list, foot, actions);

  const chosen = () => new Set(rows.filter((r) => r.box.checked).map((r) => r.kind));
  const update = () => {
    const picked = chosen();
    const total = sizeLabel([...picked].reduce((n, k) => n + size[k], 0));
    go.textContent = total ? t("清除 {size}", { size: total }) : t("清除");
    go.disabled = picked.size === 0;
  };
  list.addEventListener("change", update);
  update();
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  go.addEventListener("click", () => {
    const picked = chosen();
    go.disabled = cancel.disabled = true;
    go.textContent = t("清除中…");
    void clear(picked).then(async (left) => {
      dialog.close();
      // 重新載入後通知會消失：有刪不掉的先說，按了才重新載入。
      if (left > 0) {
        toast(t("還有 {size} 刪不掉（檔案還被別的程式開著），關掉那些程式後再清一次。", { size: sizeLabel(left) }), { tone: "error", duration: 8000 });
        await new Promise((r) => setTimeout(r, 4000));
      }
      await reload();
    });
  });
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

/**
 * 「中斷 Azure DevOps 連線」的確認：可以同時清掉這台電腦上存下的內容（預設勾選）。
 * 取消時回傳 null。
 */
export async function confirmDisconnect(): Promise<{ clear: boolean; chats: boolean } | null> {
  const size = await sizes();
  const total = sizeLabel(size.pages + size.lists + size.attachments);
  const dialog = document.createElement("dialog");
  dialog.className = "choice clear-data";
  dialog.setAttribute("aria-labelledby", "disconnect-title");
  const h = Object.assign(document.createElement("h2"), { id: "disconnect-title", textContent: t("中斷 Azure DevOps 連線") });
  const lead = Object.assign(document.createElement("p"), {
    textContent: t("會從這台電腦刪除個人存取權杖。之後要看工作項目、Wiki，或推送、拉取 Azure DevOps 的儲存庫，需要重新連線。"),
  });
  const label = document.createElement("label");
  label.className = "clear-also";
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: true, name: "clear" });
  const text = document.createElement("span");
  text.append(
    total ? t("同時清除這台電腦上存下的工作項目、Wiki 與同事資料（{size}）", { size: total }) : t("同時清除這台電腦上存下的工作項目、Wiki 與同事資料"),
    Object.assign(document.createElement("small"), { textContent: t("包含釘選的工作項目與 Wiki、我的成員。電腦要歸還、轉給別人，或和別人共用時請保留勾選。你的檔案和資料夾都會留著。") }),
  );
  label.append(box, text);
  // 其他專案裡還開著的 Wiki 編輯分頁也會關掉：先說，不要讓沒存回的修改不見。
  const open = new Set(app.docs.map((d) => d.id));
  const others = savedWikiTabs().filter((id) => !open.has(id)).length;
  if (others) text.append(Object.assign(document.createElement("small"), { textContent: t("其他專案裡還開著 {n} 個 Wiki 編輯分頁，會一起關掉；要留的修改請先存回 Wiki。", { n: others }) }));
  const chatLabel = document.createElement("label");
  chatLabel.className = "clear-also";
  const chatBox = Object.assign(document.createElement("input"), { type: "checkbox", checked: true, name: "chats" });
  const chatText = document.createElement("span");
  chatText.append(t("同時清除助理的對話"), Object.assign(document.createElement("small"), { textContent: t("所有專案裡問過的問題與回答，裡面可能引用了工作項目與 Wiki 的內容。") }));
  chatLabel.append(chatBox, chatText);
  chatLabel.hidden = !size.chats;
  // 不清工作項目時也不清對話：只是暫時中斷。
  box.addEventListener("change", () => {
    chatBox.disabled = !box.checked;
    chatBox.checked = box.checked;
  });
  const actions = document.createElement("div");
  actions.className = "choice-actions";
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: t("取消") });
  const go = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-danger", textContent: t("中斷連線") });
  actions.append(cancel, go);
  dialog.append(h, lead, label, chatLabel, actions);
  return new Promise((resolve) => {
    let result: { clear: boolean; chats: boolean } | null = null;
    cancel.addEventListener("click", () => dialog.close());
    go.addEventListener("click", () => {
      result = { clear: box.checked, chats: box.checked && chatBox.checked };
      dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
