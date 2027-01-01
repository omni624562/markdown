/**
 * 分頁的保存與還原：每個分頁的基本資料存在 `tabs`（各專案存在 `tabs@資料夾路徑`），
 * 內容草稿各自存在 `draft:<id>`。重新開啟時依此還原分頁，未存檔的內容也不會遺失。
 */
import { type DocKind, isKind } from "./kinds.ts";
import { t } from "./i18n.ts";
import * as storage from "./storage.ts";

export interface DocMeta {
  id: string;
  name: string;
  kind: DocKind;
  /** 桌面版：檔案在磁碟上的路徑。 */
  path: string | null;
  /** 最後一次開檔／存檔時內容的雜湊；目前內容與它不同就代表有未存檔的變更。 */
  baseline: string | null;
  /** 內容是否對應到一個實際存過或開啟過的檔案。 */
  fileBacked: boolean;
  /** 固定的分頁：排在最左邊，「關閉其他分頁」不會關掉它。 */
  pinned?: boolean;
  /** 編輯中的 Azure DevOps Wiki 頁面：存檔時寫回伺服器。 */
  wiki?: WikiTarget;
  /** 編輯中的工作項目附件（文字檔）：存檔時換掉伺服器上的附件（app/attachment-edit.ts）。 */
  attachment?: AttachmentTarget;
}

/** 分頁對應的工作項目附件：所在的工作項目、目前的網址（每存一次就換成新的）與檔名，以及原本的換行與 BOM。 */
export interface AttachmentTarget {
  workItem: number;
  project: string;
  url: string;
  name: string;
  crlf: boolean;
  bom: boolean;
}

/** 分頁對應的 Wiki 頁面，以及開始編輯時（或上次存回時）的版本。 */
export interface WikiTarget {
  projectId: string;
  wikiId: string;
  wikiName: string;
  path: string;
  etag: string;
  /** Wiki 所在的 Git 儲存庫（查最後修改的人用；舊的分頁沒有記）。 */
  repositoryId?: string;
}

export interface Session {
  docs: DocMeta[];
  activeId: string;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function validMeta(m: unknown): m is DocMeta {
  if (!m || typeof m !== "object") return false;
  const d = m as Record<string, unknown>;
  return typeof d.id === "string" && typeof d.name === "string" && isKind(d.kind);
}

/** 分頁存在哪個鍵：沒有開啟資料夾時的分頁存在 `tabs`，各專案存在 `tabs@資料夾路徑`。 */
export function sessionKey(scope: string | null): string {
  return scope ? `tabs@${scope}` : "tabs";
}

function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { docs?: unknown[]; activeId?: string };
    const docs = (parsed.docs ?? []).filter(validMeta).map((d) => ({
      ...d,
      path: typeof d.path === "string" ? d.path : null,
      baseline: typeof d.baseline === "string" && d.baseline ? d.baseline : null,
      fileBacked: d.fileBacked === true,
      pinned: d.pinned === true,
    }));
    if (!docs.length) return null;
    const activeId = docs.some((d) => d.id === parsed.activeId) ? parsed.activeId! : docs[0].id;
    return { docs, activeId };
  } catch {
    // 損毀時當作沒有保存的分頁。
    return null;
  }
}

/** 只讀取專案保存的分頁（不接手共用的分頁，也不改任何資料）。 */
export function peekSession(scope: string): Session | null {
  return parseSession(storage.load(sessionKey(scope)));
}

/**
 * 讀取保存的分頁；第一次使用新版時，把舊版「單一文件」的資料轉成一個分頁。
 * 專案還沒有自己的分頁時，接手 `tabs`（舊版所有分頁共用的清單，或開資料夾前開著的分頁）。
 */
export function loadSession(scope: string | null = null): Session | null {
  let raw = storage.load(sessionKey(scope));
  if (raw === null && scope) {
    raw = storage.load("tabs");
    if (raw !== null) {
      storage.save(sessionKey(scope), raw);
      storage.remove("tabs");
    }
  }
  const session = parseSession(raw);
  if (session) return session;
  if (scope) return null;
  const oldDoc = storage.load("doc");
  if (oldDoc === null) return null;
  const kind = storage.load("kind");
  const id = newId();
  saveDraft(id, oldDoc);
  return {
    activeId: id,
    docs: [
      {
        id,
        name: storage.load("name") ?? t("未命名.md"),
        kind: isKind(kind) ? kind : "markdown",
        path: null,
        baseline: storage.load("baseline") || null,
        fileBacked: storage.load("file-backed") === "1",
      },
    ],
  };
}

export function saveSession(session: Session, scope: string | null = null): void {
  storage.save(sessionKey(scope), JSON.stringify(session));
}

/** 專案的檔案樹展開到哪裡。 */
export interface ProjectView {
  expanded: string[];
}

/** 最多記住幾個展開的資料夾。 */
const MAX_EXPANDED = 300;

export function loadProjectView(scope: string): ProjectView {
  try {
    const v = JSON.parse(storage.load(`view@${scope}`) ?? "{}") as Partial<ProjectView>;
    return { expanded: Array.isArray(v.expanded) ? v.expanded.filter((x): x is string => typeof x === "string") : [] };
  } catch {
    return { expanded: [] };
  }
}

export function saveProjectView(scope: string, view: ProjectView): void {
  storage.save(`view@${scope}`, JSON.stringify({ expanded: view.expanded.slice(0, MAX_EXPANDED) }));
}

export function loadDraft(id: string): string | null {
  return storage.load(`draft:${id}`);
}

/** 每份草稿寫過幾次（這次開啟期間）：判斷草稿有沒有變，不必每次讀出來比對。 */
const draftVersions = new Map<string, number>();

export function draftVersion(id: string): number {
  return draftVersions.get(id) ?? 0;
}

export function saveDraft(id: string, text: string): boolean {
  draftVersions.set(id, draftVersion(id) + 1);
  return storage.save(`draft:${id}`, text);
}

/**
 * 沒有任何分頁清單（`tabs`、`tabs@…`）用到的草稿 id：分頁關掉、專案移除後留下的。
 * 有分頁清單讀不懂時一律不清（寧可留著，也不要誤刪別人的草稿）。
 */
export function orphanDraftIds(sessions: (string | null)[], draftIds: string[]): string[] {
  const used = new Set<string>();
  for (const raw of sessions) {
    if (!raw) continue;
    let parsed: { docs?: { id?: unknown }[] };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      return [];
    }
    if (!parsed || !Array.isArray(parsed.docs)) return [];
    for (const d of parsed.docs) if (typeof d?.id === "string") used.add(d.id);
  }
  return draftIds.filter((id) => !used.has(id));
}

/** 清掉沒有分頁用到的草稿，回傳清掉幾個。 */
export function dropOrphanDrafts(): number {
  const sessions = storage
    .keys("tabs")
    .filter((k) => k === "tabs" || k.startsWith("tabs@"))
    .map((k) => storage.load(k));
  const drafts = [
    ...new Set(
      ["draft:", ...WIKI_PREFIXES].flatMap((prefix) => storage.keys(prefix).map((k) => k.slice(prefix.length))),
    ),
  ];
  const orphans = orphanDraftIds(sessions, drafts);
  for (const id of orphans) dropDraft(id);
  return orphans.length;
}

/** 分頁附帶的資料：Wiki 開始編輯時的內容、載入最新版前保留的自己的修改。 */
const WIKI_PREFIXES = ["wiki-base:", "wiki-mine:"];

/** 路徑在 `from` 資料夾裡（或就是它）時換到 `to`；其他的原樣回傳。Windows 的路徑不分大小寫，兩種分隔字元都認。 */
export function movedPath(path: string, from: string, to: string): string {
  const norm = (s: string) => s.replace(/\//g, "\\").toLowerCase();
  const base = from.replace(/[\\/]+$/, "");
  if (norm(path) === norm(base)) return to;
  const head = path.slice(0, base.length + 1);
  return norm(head) === `${norm(base)}\\` ? to + path.slice(base.length) : path;
}

/**
 * 專案的資料夾改名後，把它記住的分頁與檔案樹展開狀態搬到新路徑（分頁裡的檔案路徑一起改），
 * 還沒存的草稿跟著分頁的 id，不用動。
 */
export function moveProjectSession(from: string, to: string): void {
  const session = peekSession(from);
  if (session) {
    saveSession({ ...session, docs: session.docs.map((d) => (d.path ? { ...d, path: movedPath(d.path, from, to) } : d)) }, to);
    storage.remove(sessionKey(from));
  }
  const view = storage.load(`view@${from}`);
  if (view !== null) {
    saveProjectView(to, { expanded: loadProjectView(from).expanded.map((p) => movedPath(p, from, to)) });
    storage.remove(`view@${from}`);
  }
}

/** 忘掉專案記住的分頁（含還沒存的草稿）與檔案樹展開狀態（專案的資料夾刪掉時）。 */
export function forgetProjectSession(scope: string): void {
  for (const d of peekSession(scope)?.docs ?? []) dropDraft(d.id);
  storage.remove(sessionKey(scope));
  storage.remove(`view@${scope}`);
}

/** 記住的分頁清單（各專案）裡，正在編輯的 Wiki 頁面：分頁的 id。 */
export function savedWikiTabs(): string[] {
  return tabKeys().flatMap((k) => (parseSession(storage.load(k))?.docs ?? []).filter((d) => d.wiki).map((d) => d.id));
}

/** 從各專案記住的分頁清單拿掉正在編輯的 Wiki 頁面，連同它們的內容（中斷 Azure DevOps 連線、一起清除時）。 */
export function forgetWikiTabs(): void {
  for (const k of tabKeys()) {
    const session = parseSession(storage.load(k));
    const wiki = session?.docs.filter((d) => d.wiki) ?? [];
    if (!session || !wiki.length) continue;
    for (const d of wiki) dropDraft(d.id);
    const docs = session.docs.filter((d) => !d.wiki);
    if (!docs.length) storage.remove(k);
    else storage.save(k, JSON.stringify({ docs, activeId: docs.some((d) => d.id === session.activeId) ? session.activeId : docs[0].id }));
  }
}

const tabKeys = (): string[] => storage.keys("tabs").filter((k) => k === "tabs" || k.startsWith("tabs@"));

export function dropDraft(id: string): void {
  draftVersions.set(id, draftVersion(id) + 1);
  storage.remove(`draft:${id}`);
  for (const prefix of WIKI_PREFIXES) storage.remove(prefix + id);
}
