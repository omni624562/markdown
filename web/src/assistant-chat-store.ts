/**
 * 助理的對話紀錄：每個專案留目前的對話（重開程式、切回這個專案時接著問），
 * 按「新對話」時原本的那一段收進「對話紀錄」（每個專案最多 30 段，可以再打開接著問、刪除）。
 * 存在這台電腦的瀏覽器儲存空間（和草稿一樣），不會送到別的地方。
 * 這裡只管存取與大小的上限；畫面在 app/assistant.ts。
 */
import type { ChatTurn, TranscriptItem } from "./assistant-text.ts";
import * as storage from "./storage.ts";

export interface SavedChat {
  /** 接著問時送回去的對話（只有文字）。 */
  history: ChatTurn[];
  /** 畫面上的一問一答。 */
  transcript: TranscriptItem[];
  /** 以前存的對話沒有記是問誰的（不知道有沒有問過地端模型）。 */
  untagged?: boolean;
}

const KEY = "assistant-chats";
/** 最多記幾個專案、每個專案留幾組問答、全部加起來最多幾個字（太大就丟掉最舊的）。 */
export const CHAT_LIMITS = { projects: 20, items: 30, chars: 400_000 } as const;

type Store = Record<string, SavedChat & { at: number }>;

const norm = (root: string) => root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

function read(): Store {
  try {
    const v: unknown = JSON.parse(storage.load(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {};
  }
}

const text = (v: unknown): v is string => typeof v === "string";

const turn = (m: ChatTurn): ChatTurn => ({ role: m.role, content: m.content, ...(m.local === true && { local: true }) });

/** 存進來的資料可能是舊版或壞掉的：只留格式對的部分。 */
function clean(chat: unknown): SavedChat | null {
  const c = chat as Partial<SavedChat> | null;
  if (!c || !Array.isArray(c.history) || !Array.isArray(c.transcript)) return null;
  const history = c.history.filter((m): m is ChatTurn => !!m && (m.role === "user" || m.role === "assistant") && text(m.content)).map(turn);
  const transcript = c.transcript.filter((i): i is TranscriptItem => !!i && text(i.question) && text(i.answer)).map((i) => ({ question: i.question, answer: i.answer }));
  // 接著問的對話要從使用者開始、一問一答；對不上就不接（畫面上的紀錄照樣顯示）。
  const paired = history.length % 2 === 0 && history.every((m, i) => m.role === (i % 2 ? "assistant" : "user"));
  return transcript.length ? { history: paired ? history : [], transcript, ...(c.untagged !== false && paired && history.length > 0 && { untagged: true }) } : null;
}

const size = (c: SavedChat) => c.transcript.reduce((n, i) => n + i.question.length + i.answer.length, 0) + c.history.reduce((n, m) => n + m.content.length, 0);

/** 這個專案上次的對話；沒有就是 null。 */
export function loadChat(root: string): SavedChat | null {
  return clean(read()[norm(root)]);
}

/** 記下這個專案的對話；空的對話等於清掉。太多、太大時丟掉最久沒用的專案。 */
export function saveChat(root: string, chat: SavedChat, now = Date.now()): void {
  const store = read();
  const key = norm(root);
  if (!chat.transcript.length) delete store[key];
  else store[key] = { history: chat.history.map(turn), transcript: chat.transcript.slice(-CHAT_LIMITS.items), untagged: false, at: now };
  const order = Object.keys(store).sort((a, b) => (store[b].at ?? 0) - (store[a].at ?? 0));
  let total = 0;
  for (const [i, k] of order.entries()) {
    total += size(store[k]);
    // 目前這個專案（最新的）一定留著；其他的超過數量或大小就丟。
    if (i > 0 && (i >= CHAT_LIMITS.projects || total > CHAT_LIMITS.chars)) delete store[k];
  }
  if (!storage.save(KEY, JSON.stringify(store)) && Object.keys(store).length > 1) {
    // 存不下（空間滿了）：只留目前這個專案再試一次。
    storage.save(KEY, JSON.stringify(key in store ? { [key]: store[key] } : {}));
  }
}

// ---- 對話紀錄：之前的對話 ----

const ARCHIVE_KEY = "assistant-chat-archive";
/** 每個專案最多留幾段之前的對話、全部專案加起來最多幾個字（超過就丟掉最舊的）。 */
export const ARCHIVE_LIMITS = { perProject: 30, chars: 800_000 } as const;

export interface ArchivedChat extends SavedChat {
  id: string;
  /** 最後一次問答的時間。 */
  at: number;
}

type Archive = Record<string, ArchivedChat[]>;

function readArchive(): Archive {
  try {
    const v: unknown = JSON.parse(storage.load(ARCHIVE_KEY) ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Archive = {};
    for (const [key, list] of Object.entries(v as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const chats = list.flatMap((c: unknown): ArchivedChat[] => {
        const saved = clean(c);
        const raw = c as Partial<ArchivedChat> | null;
        return saved && raw && text(raw.id) && typeof raw.at === "number" ? [{ ...saved, id: raw.id, at: raw.at }] : [];
      });
      if (chats.length) out[key] = chats;
    }
    return out;
  } catch {
    return {};
  }
}

function writeArchive(archive: Archive): void {
  const all = () => Object.entries(archive).flatMap(([key, list]) => list.map((chat) => ({ key, chat })));
  const drop = (key: string, chat: ArchivedChat) => {
    archive[key] = archive[key].filter((c) => c !== chat);
    if (!archive[key].length) delete archive[key];
  };
  for (const [key, list] of Object.entries(archive)) {
    archive[key] = [...list].sort((a, b) => b.at - a.at).slice(0, ARCHIVE_LIMITS.perProject);
  }
  // 全部加起來太大：從最舊的開始丟（最新的那一段一定留著）。
  const oldestFirst = all().sort((a, b) => a.chat.at - b.chat.at);
  let total = oldestFirst.reduce((n, e) => n + size(e.chat), 0);
  while (total > ARCHIVE_LIMITS.chars && oldestFirst.length > 1) {
    const e = oldestFirst.shift()!;
    total -= size(e.chat);
    drop(e.key, e.chat);
  }
  // 存不下（空間滿了）：再丟掉比較舊的一半，試到存得下或沒有東西為止。
  while (!storage.save(ARCHIVE_KEY, JSON.stringify(archive)) && oldestFirst.length > 0) {
    for (const e of oldestFirst.splice(0, Math.ceil(oldestFirst.length / 2))) drop(e.key, e.chat);
  }
}

/** 目前這段對話最後一次存下來的時間；沒有對話時是 null。 */
export function chatTime(root: string): number | null {
  const c = read()[norm(root)];
  return clean(c) ? (c.at ?? null) : null;
}

/** 這個專案之前的對話，新的在前。 */
export function listArchived(root: string): ArchivedChat[] {
  return [...(readArchive()[norm(root)] ?? [])].sort((a, b) => b.at - a.at);
}

/** 把一段對話收進對話紀錄；空的對話不收。回傳它的編號。 */
export function archiveChat(root: string, chat: SavedChat, at = Date.now(), id = `${at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`): string | null {
  if (!chat.transcript.length) return null;
  const archive = readArchive();
  const key = norm(root);
  const entry: ArchivedChat = { history: chat.history.map(turn), transcript: chat.transcript.slice(-CHAT_LIMITS.items), untagged: false, id, at };
  archive[key] = [entry, ...(archive[key] ?? []).filter((c) => c.id !== id)];
  writeArchive(archive);
  return id;
}

/** 從對話紀錄拿掉一段，回傳它（打開接著問、刪除都用這個）；找不到是 null。 */
export function takeArchived(root: string, id: string): ArchivedChat | null {
  const archive = readArchive();
  const key = norm(root);
  const found = archive[key]?.find((c) => c.id === id) ?? null;
  if (!found) return null;
  archive[key] = archive[key].filter((c) => c.id !== id);
  if (!archive[key].length) delete archive[key];
  writeArchive(archive);
  return found;
}

/** 對話在清單裡的標題：第一個問題的第一行。 */
export function chatTitle(chat: Pick<SavedChat, "transcript">): string {
  const first = chat.transcript[0]?.question ?? "";
  return first.trim().split(/\r?\n/)[0].replace(/\s+/g, " ").slice(0, 80);
}

/** 搜尋：每個字詞都要出現在問題或回答裡（不分大小寫）。 */
export function chatMatches(chat: Pick<SavedChat, "transcript">, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = chat.transcript.map((i) => `${i.question}\n${i.answer}`).join("\n").toLowerCase();
  return words.every((w) => hay.includes(w));
}
