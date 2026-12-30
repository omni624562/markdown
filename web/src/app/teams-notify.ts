/**
 * 在 Teams 通知對方：打開 Teams 跟對方的對話，訊息（哪一張、目前的狀態、連結）已經寫好，自己按送出。入口有三個：
 * - 工作項目完成（或已解決）時，標題下面一條提示列「要在 Teams 告訴對方嗎？」，按了或按「不用」之後這一張不再出現
 *   （之後重新打開、又完成時再出現）。
 * - 人名上：「指派給」的選單裡、「建立者」旁邊的小圖示。
 * - 分頁右上角的「Teams」按鈕：列出建立者與指派的人、留言與修改紀錄裡的人，還有「其他人…」（用名字或帳號找任何人）。
 * 對方的信箱用伺服器的身分搜尋找（同名又有兩個信箱時不猜）；找不到時把訊息複製起來、打開 Teams，自己選人貼上。
 * 裝了 Teams 時直接用 `msteams:` 開 App，沒裝時開網頁版。Teams 常常不理連結帶的訊息，所以先把訊息複製起來，
 * Windows 上由原生端等 Teams 的視窗到最前面、對話出現後自動按 Ctrl+V 貼進輸入框（不按送出，看過再自己送）。
 * 沒貼成（Teams 沒到最前面、網頁版）時提示自己按 Ctrl+V，提示上也可以再複製一次。訊息寫成一行（換行可能整段被丟掉）。
 */
import { type AdoWorkItemDetail, desktop, type TeamsOpened } from "../desktop.ts";
import { t } from "../i18n.ts";
import { involvedPeople, mailOf, teamsAppUrl, teamsChatUrl, teamsPeople } from "../teams-link.ts";
import { favoritePeople } from "../assign-favorites.ts";
import { findPerson } from "./work-item-assign.ts";
import { busy, toast } from "../ui/toast.ts";
import { icon } from "../ui/icons.ts";
import * as storage from "../storage.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { teamsIcon } from "../teams-icon.ts";
import { stateTone } from "../work-item-state.ts";

/**
 * 訊息第一行：圖示＋強調的變化。有「原因」（例如 Approved、Fixed）時原因放最前面：「👌【Approved】狀態改為 Deploying」，
 * 沒有原因時：「🚀【狀態改為 Deploying】」「✅【已完成】」。圖示見 teams-icon.ts。
 */
function headLine(d: AdoWorkItemDetail): string {
  const reason = d.reason?.trim();
  const tone = stateTone(d.state);
  const icon = teamsIcon(d.state, d.reason);
  const text =
    reason && reason.toLowerCase() !== d.state.trim().toLowerCase()
      ? t("【{reason}】狀態改為 {state}", { reason, state: d.state })
      : t("【{head}】", { head: tone === "closed" ? t("已完成") : t("狀態改為 {state}", { state: d.state }) });
  return `${icon} ${text}`;
}

const workItemLine = (d: AdoWorkItemDetail) => t("{kind} {id}「{title}」", { kind: d.kind, id: d.id, title: d.title });

/** 帶給對方的訊息（一行，變化放最前面：「👌【Approved】狀態改為 Deploying Bug 123「標題」 連結」）。 */
export function teamsMessage(d: AdoWorkItemDetail): string {
  return `${headLine(d)} ${workItemLine(d)} ${d.webUrl}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`);

/**
 * 同一則訊息貼進 Teams 的樣子（剪貼簿的 HTML，Teams 會保留粗體、換行與連結）：
 * 第一行粗體的圖示與變化、第二行 📋 類型、編號與標題、第三行 🔗「打開工作項目」連結。
 */
export function teamsMessageHtml(d: AdoWorkItemDetail): string {
  const link = esc(t("打開工作項目"));
  return `<p><b>${esc(headLine(d))}</b><br>📋 ${esc(workItemLine(d))}<br>🔗 <a href="${esc(d.webUrl)}">${link}</a></p>`;
}

/** 複製訊息：能帶格式時連 HTML 一起（Teams 貼上時狀態是粗體），不行就只複製文字。 */
async function writeMessage(text: string, html: string): Promise<void> {
  const clip = navigator.clipboard;
  if (typeof ClipboardItem !== "undefined" && typeof clip.write === "function") {
    try {
      await clip.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch {
      // 不讓寫 HTML 時退回只複製文字。
    }
  }
  await clip.writeText(text);
}

/** 查過的信箱記多久（換了信箱的人很少；記錯時對話開錯人，所以不要記太久）。 */
const MAIL_DAYS = 30;
const MAIL_KEY = "teams-mail";
const pendingMail = new Map<string, Promise<string | null>>();

function mailCache(): Record<string, { mail: string; at: number }> {
  try {
    const v = JSON.parse(storage.load(MAIL_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, { mail: string; at: number }>) : {};
  } catch {
    return {};
  }
}

/** 過期的拿掉：不再用到的同事信箱不會一直留在電腦上。 */
function pruneMail(): void {
  const all = Object.entries(mailCache());
  const fresh = all.filter(([, v]) => typeof v?.at === "number" && Date.now() - v.at < MAIL_DAYS * 86_400_000);
  if (fresh.length === all.length) return;
  if (fresh.length) storage.save(MAIL_KEY, JSON.stringify(Object.fromEntries(fresh)));
  else storage.remove(MAIL_KEY);
}

/** 找 `name` 的信箱：查過的直接用（不用等伺服器），同一個人同時只查一次；找不到的不記。 */
function personMail(name: string): Promise<string | null> {
  const hit = mailCache()[name];
  if (hit && typeof hit.mail === "string" && Date.now() - hit.at < MAIL_DAYS * 86_400_000) return Promise.resolve(hit.mail);
  const running = pendingMail.get(name);
  if (running) return running;
  const p = desktop!
    .adoPersonMail(name)
    .catch(() => null)
    .then((mail) => {
      if (mail) storage.save(MAIL_KEY, JSON.stringify({ ...mailCache(), [name]: { mail, at: Date.now() } }));
      return mail;
    })
    .finally(() => pendingMail.delete(name));
  pendingMail.set(name, p);
  return p;
}

/** 先在背景查好信箱（打開「Teams」選單、出現「要在 Teams 告訴對方嗎？」時），按下去就不用等。 */
export function prefetchMail(names: string[]): void {
  if (!desktop) return;
  pruneMail();
  for (const n of names) void personMail(n);
}

/** 再複製一次訊息（例如剪貼簿被別的東西蓋掉了）。 */
async function copyMessage(message: string, html: string): Promise<void> {
  try {
    await writeMessage(message, html);
    toast(t("訊息已經複製，在 Teams 的輸入框按 Ctrl+V 貼上。"), { tone: "success" });
  } catch {
    toast(t("無法複製訊息。"), { tone: "error" });
  }
}

/** 打開 Teams 跟 `name` 的對話，訊息先寫好。`mail`：已經知道信箱（找人時帳號就是信箱）就不用再查。 */
export async function notifyInTeams(
  name: string,
  d: AdoWorkItemDetail,
  mail0: string | null = null,
): Promise<void> {
  const message = teamsMessage(d);
  const html = teamsMessageHtml(d);
  // 先複製（按下去的當下，還沒等伺服器）：Teams 沒把訊息帶進輸入框時按 Ctrl+V 貼上。
  // 沒有剪貼簿可以用（例如沒有權限）時當成沒複製到。
  const copying = Promise.resolve()
    .then(() => writeMessage(message, html))
    .then(
      () => true,
      () => false,
    );
  // 查過或先查好的信箱馬上有；還要等伺服器時才顯示「正在找…」。
  const looking = mail0 ? Promise.resolve(mail0) : personMail(name);
  const finding = busy(t("正在找{name}的 Teams 帳號…", { name }), { delay: 300, duration: 60_000 });
  const mail = await looking;
  finding.dismiss();
  const copied = await copying;
  if (mail) {
    const nonce = Date.now().toString(36);
    // 複製好了：開 App 的連結不帶訊息，由原生端等 Teams 到最前面後自動貼上（Teams 有時也會帶入，帶了又貼就重複）。
    const appUrl = copied ? teamsAppUrl(mail, "", nonce) : teamsAppUrl(mail, message, nonce);
    const opening = copied ? busy(t("正在打開 Teams，對話出現後會自動貼上訊息…"), { duration: 20_000 }) : null;
    let opened: TeamsOpened;
    try {
      opened = await desktop!.adoOpenTeamsChat(appUrl, teamsChatUrl(mail, message, nonce), copied, name);
    } catch (e) {
      toast(t("無法打開 Teams：{error}", { error: e instanceof Error ? e.message : String(e) }), { tone: "error", duration: 8000 });
      return;
    } finally {
      opening?.dismiss();
    }
    const { how, pasted } = opened;
    if (pasted)
      console.info(
        `teams paste: ${pasted.ms} ms after front (${pasted.by}, focus ${pasted.focus ?? "?"}; title ${pasted.title_ms ?? "-"} ms, cursor ${pasted.focus_ms ?? "-"} ms, front after ${pasted.front_ms ?? "?"} ms)`,
      );
    const again = { label: copied ? t("再複製一次") : t("複製訊息"), run: () => void copyMessage(message, html) };
    // 貼上了：提醒看過再按送出（oMarker 不會替你送出）。沒貼上：說清楚怎麼補。
    toast(
      how === "pasted"
        ? t("已貼上訊息，看過後在 Teams 按送出。")
        : !copied
          ? t("已打開跟{name}的對話。輸入框是空的話，按「複製訊息」再貼上。", { name })
          : how === "app"
            ? t("已打開跟{name}的對話。訊息已經複製：在 Teams 的輸入框按 Ctrl+V 貼上。", { name })
            : t("已打開跟{name}的對話。訊息已經複製：輸入框是空的就按 Ctrl+V 貼上。", { name }),
      { duration: 15000, action: again },
    );
    return;
  }
  toast(
    copied
      ? t("找不到{name}的信箱：訊息已經複製，在 Teams 找到對方後貼上。", {
          name,
        })
      : t("找不到{name}的信箱。", { name }),
    {
      duration: 8000,
      action: {
        label: t("打開 Teams"),
        run: () => void desktop!.openExternal("https://teams.microsoft.com/"),
      },
    },
  );
}

const roleText = (roles: ("created" | "assigned")[]) =>
  roles.map((r) => (r === "created" ? t("建立者") : t("指派給"))).join(t("、"));


/** 修改紀錄裡改過這一張的人（新的在前）：同一個修訂版本讀過就不重讀；讀不到時是空的（下次打開再試）。 */
const changers = new Map<number, { rev: number | null; names: string[] | null }>();
const loadingChangers = new Set<number>();

/** 讀修改紀錄裡的人（只在滑鼠移到「Teams」或打開選單時讀），讀到之後呼叫 `then`（開著的選單換成完整的項目）。 */
function loadChangers(d: AdoWorkItemDetail, then: () => void): boolean {
  const known = changers.get(d.id);
  if (known?.names && known.rev === d.rev) return false;
  if (!desktop) return false;
  if (loadingChangers.has(d.id)) return true;
  loadingChangers.add(d.id);
  void desktop
    .adoWorkItemHistory(d.id)
    .then(
      (revs) => changers.set(d.id, { rev: d.rev, names: [...new Set((revs ?? []).map((r) => (r.author ?? "").trim()).filter(Boolean))] }),
      () => changers.set(d.id, { rev: null, names: [] }),
    )
    .finally(() => {
      loadingChangers.delete(d.id);
      then();
    });
  return true;
}

const involvedText = (roles: ("commented" | "changed")[]) =>
  roles.map((r) => (r === "commented" ? t("留言") : t("改過"))).join(t("、"));

/**
 * 「Teams」選單的項目：建立者與指派的人、留言與修改紀錄裡的人（自己不列），最後是「其他人…」（找任何人）。
 * 修改紀錄打開選單時才讀：先列已經知道的，小標題標「讀取中…」，讀到之後 `refresh` 讓開著的選單換成完整的。
 */
export function teamsEntries(
  d: AdoWorkItemDetail | null,
  me: string,
  server = "",
  refresh: () => void = () => {},
): MenuEntry[] {
  if (!d) return [];
  const people = teamsPeople(d, me);
  prefetchMail(people.map((p) => p.name));
  const out: MenuEntry[] = people.map((p) => ({
    label: t("{name}（{roles}）", { name: p.name, roles: roleText(p.roles) }),
    icon: "message-square",
    run: () => void notifyInTeams(p.name, d),
  }));
  const loading = loadChangers(d, refresh);
  const known = changers.get(d.id);
  const involved = involvedPeople(
    d,
    known?.names ?? [],
    me,
    people.map((p) => p.name),
  );
  if (involved.length || loading) {
    out.push(
      { heading: loading ? t("留言與修改紀錄裡的人（讀取中…）") : t("留言與修改紀錄裡的人") },
      ...involved.map((p) => ({
        label: t("{name}（{roles}）", { name: p.name, roles: involvedText(p.roles) }),
        icon: "message-square",
        run: () => void notifyInTeams(p.name, d),
      })),
    );
  }
  if (out.length) out.push("-");
  // 常用的人（指派過的）列在輸入框下面，點了直接開對話。
  const favorites = favoritePeople(server).filter((p) => p.name !== me);
  out.push({
    label: t("其他人…"),
    icon: "search",
    run: () => void findPerson(t("在 Teams 通知"), (m) => void notifyInTeams(m.name, d, mailOf(m.unique)), favorites),
  });
  return out;
}

/** 完成時的提示列已經處理過（通知了或按了「不用」）的工作項目；重新打開（不再是完成）時拿掉。 */
const ASKED_KEY = "teams-done-asked";
const ASKED_MAX = 300;
function asked(): number[] {
  try {
    const v = JSON.parse(storage.load(ASKED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : [];
  } catch {
    return [];
  }
}
function saveAsked(ids: number[]): void {
  storage.save(ASKED_KEY, JSON.stringify(ids.slice(-ASKED_MAX)));
}

/**
 * 完成（或已解決）時標題下面的提示列：「已完成。要在 Teams 告訴對方嗎？」，每個可以通知的人一個按鈕，另有「不用」。
 * 不是完成、沒有人可以通知、已經處理過時回傳 null。
 */
export function teamsDoneBanner(d: AdoWorkItemDetail, me: string): HTMLElement | null {
  const tone = stateTone(d.state);
  const ids = asked();
  if (tone !== "closed" && tone !== "resolved") {
    if (ids.includes(d.id)) saveAsked(ids.filter((n) => n !== d.id));
    return null;
  }
  const people = teamsPeople(d, me);
  if (!people.length || ids.includes(d.id)) return null;
  prefetchMail(people.map((p) => p.name));
  const bar = document.createElement("div");
  bar.className = "wi-teams-banner";
  bar.setAttribute("role", "status");
  const done = () => {
    if (!asked().includes(d.id)) saveAsked([...asked(), d.id]);
    bar.remove();
  };
  const msg = document.createElement("span");
  msg.className = "wi-teams-banner-text";
  msg.textContent = tone === "closed" ? t("已完成。要在 Teams 告訴對方嗎？") : t("已解決。要在 Teams 告訴對方嗎？");
  bar.append(msg);
  for (const p of people) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-small wi-teams-notify";
    b.append(icon("message-square"), t("通知 {name}（{roles}）", { name: p.name, roles: roleText(p.roles) }));
    b.addEventListener("click", () => {
      done();
      void notifyInTeams(p.name, d);
    });
    bar.append(b);
  }
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "btn btn-small";
  skip.textContent = t("不用");
  skip.addEventListener("click", done);
  bar.append(skip);
  return bar;
}
