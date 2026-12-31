import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { ARCHIVE_LIMITS, CHAT_LIMITS, archiveChat, chatMatches, chatTime, chatTitle, listArchived, loadChat, saveChat, takeArchived } from "./assistant-chat-store.ts";
import { sendableHistory } from "./assistant-text.ts";

const data = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
  key: (i: number) => [...data.keys()][i] ?? null,
  get length() {
    return data.size;
  },
};
beforeEach(() => data.clear());

const ROOT = "C:\\Users\\me\\Documents\\旅遊";
const chat = (q: string, a: string) => ({
  history: [
    { role: "user" as const, content: q },
    { role: "assistant" as const, content: a },
  ],
  transcript: [{ question: q, answer: a }],
});

test("每個專案各記一份；路徑的大小寫、分隔線、結尾的斜線不影響", () => {
  saveChat(ROOT, chat("第一天怎麼去？", "搭地鐵。"));
  saveChat("C:\\Users\\me\\Documents\\工作", chat("週報呢？", "還沒寫。"));
  assert.deepEqual(loadChat("c:/users/me/documents/旅遊/"), chat("第一天怎麼去？", "搭地鐵。"));
  assert.equal(loadChat("C:\\Users\\me\\Documents\\工作")?.transcript[0].question, "週報呢？");
  assert.equal(loadChat("C:\\Users\\me\\Documents\\別的"), null);
});

test("空的對話等於清掉（新對話）", () => {
  saveChat(ROOT, chat("問題", "回答"));
  saveChat(ROOT, { history: [], transcript: [] });
  assert.equal(loadChat(ROOT), null);
});

test("壞掉的資料不會讓程式出錯；對話對不上一問一答時只顯示、不接著問", () => {
  data.set("md-editor:assistant-chats", "不是 JSON");
  assert.equal(loadChat(ROOT), null);
  data.set("md-editor:assistant-chats", JSON.stringify({ "c:/users/me/documents/旅遊": { history: [{ role: "assistant", content: "只有回答" }], transcript: [{ question: "問題", answer: "回答" }, { question: 3 }] } }));
  assert.deepEqual(loadChat(ROOT), { history: [], transcript: [{ question: "問題", answer: "回答" }] });
});

test("太多、太大時丟掉最久沒用的專案，目前這個一定留著；每個專案只留最近幾組", () => {
  for (let i = 0; i < CHAT_LIMITS.projects + 3; i++) saveChat(`C:\\p\\${i}`, chat(`問題 ${i}`, "回答"), 1000 + i);
  assert.equal(loadChat("C:\\p\\0"), null);
  assert.equal(loadChat("C:\\p\\2"), null);
  assert.ok(loadChat("C:\\p\\3"));
  // 一份很大的對話：把舊的擠掉，自己留著。
  saveChat("C:\\p\\big", chat("大", "字".repeat(CHAT_LIMITS.chars)), 5000);
  assert.ok(loadChat("C:\\p\\big"));
  assert.equal(loadChat(`C:\\p\\${CHAT_LIMITS.projects + 2}`), null);
  const many = { history: [], transcript: Array.from({ length: CHAT_LIMITS.items + 5 }, (_, i) => ({ question: `q${i}`, answer: "a" })) };
  saveChat(ROOT, many, 6000);
  assert.equal(loadChat(ROOT)?.transcript.length, CHAT_LIMITS.items);
  assert.equal(loadChat(ROOT)?.transcript[0].question, "q5");
});

test("問地端模型的那幾輪記得住，送到 Claude 時不帶；以前存的對話標成不知道是問誰的", () => {
  const history = [
    { role: "user" as const, content: "工作項目在做什麼？", local: true },
    { role: "assistant" as const, content: "工作項目的內容", local: true },
    { role: "user" as const, content: "公開的問題" },
    { role: "assistant" as const, content: "公開的回答" },
  ];
  saveChat(ROOT, { history, transcript: [{ question: "公開的問題", answer: "公開的回答" }] });
  const saved = loadChat(ROOT)!;
  assert.deepEqual(saved.history, history);
  assert.equal(saved.untagged, undefined);
  assert.deepEqual(sendableHistory(saved.history, false).map((m) => m.content), ["公開的問題", "公開的回答"]);
  assert.deepEqual(sendableHistory(saved.history, true)[0], { role: "user", content: "工作項目在做什麼？" });
  const old = JSON.parse(data.get([...data.keys()][0])!);
  for (const chat of Object.values(old) as { untagged?: boolean }[]) delete chat.untagged;
  data.set([...data.keys()][0], JSON.stringify(old));
  assert.equal(loadChat(ROOT)?.untagged, true);
});

test("對話紀錄：收進去、依時間列出、拿出來；每個專案各自分開", () => {
  const a = archiveChat(ROOT, chat("第一天怎麼去？", "搭地鐵。"), 1000)!;
  const b = archiveChat(ROOT, chat("第二天呢？", "走路。"), 2000)!;
  archiveChat("C:\\Users\\me\\Documents\\工作", chat("週報呢？", "還沒寫。"), 3000);
  assert.deepEqual(listArchived("c:/users/me/documents/旅遊/").map((c) => c.id), [b, a]);
  assert.equal(archiveChat(ROOT, { history: [], transcript: [] }), null);
  const taken = takeArchived(ROOT, a)!;
  assert.deepEqual(taken.transcript, [{ question: "第一天怎麼去？", answer: "搭地鐵。" }]);
  assert.deepEqual(listArchived(ROOT).map((c) => c.id), [b]);
  assert.equal(takeArchived(ROOT, a), null);
  assert.equal(listArchived("C:\\Users\\me\\Documents\\工作").length, 1);
});

test("對話紀錄：每個專案最多留 30 段，太大時丟掉最舊的", () => {
  for (let i = 0; i < ARCHIVE_LIMITS.perProject + 5; i++) archiveChat(ROOT, chat(`問題 ${i}`, "答"), 1000 + i);
  const list = listArchived(ROOT);
  assert.equal(list.length, ARCHIVE_LIMITS.perProject);
  assert.equal(list[0].transcript[0].question, `問題 ${ARCHIVE_LIMITS.perProject + 4}`);
  assert.equal(list.at(-1)!.transcript[0].question, "問題 5");
  const big = "字".repeat(ARCHIVE_LIMITS.chars / 4);
  for (let i = 0; i < 4; i++) archiveChat("C:\\Users\\me\\大", chat(`大 ${i}`, big), 9000 + i);
  // 舊的那 30 段被擠掉了，最新的一定留著。
  assert.equal(listArchived("C:\\Users\\me\\大")[0].transcript[0].question, "大 3");
  assert.ok(listArchived(ROOT).length < ARCHIVE_LIMITS.perProject);
});

test("對話紀錄：壞掉的資料不會讓清單出錯；標題與搜尋", () => {
  data.set("md-editor:assistant-chat-archive", "{壞掉");
  assert.deepEqual(listArchived(ROOT), []);
  assert.equal(chatTitle(chat("  整理訂單流程\n第二行  ", "好")), "整理訂單流程");
  assert.equal(chatMatches(chat("整理訂單流程", "分成三段：建立、付款、出貨"), "訂單 出貨"), true);
  assert.equal(chatMatches(chat("整理訂單流程", "分成三段"), "退貨"), false);
  assert.equal(chatMatches(chat("Order Flow", "ok"), "order"), true);
  saveChat(ROOT, chat("現在的", "好"), 4321);
  assert.equal(chatTime(ROOT), 4321);
  assert.equal(chatTime("C:\\Users\\me\\沒有"), null);
});
