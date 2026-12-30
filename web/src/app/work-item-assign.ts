/**
 * 工作項目的「指派給」選單：指派給我、常用（自動記下指派過的人，☆ 固定、✕ 拿掉，見 assign-favorites.ts）、
 * 專案預設團隊的成員（目前指派的人打勾）、用伺服器的身分搜尋找團隊以外的人（常用的人列在輸入框下面，點了直接指派）、取消指派。
 */
import { type AdoTeamMember, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { favoritePeople, forgetPerson, isPinned, recordAssigned, setPinned } from "../assign-favorites.ts";
import { askText, choose } from "../ui/choice.ts";
import { toast } from "../ui/toast.ts";
import { projectMembers } from "./work-item-mentions.ts";

/** 指派要用的：顯示名稱與帳號。 */
type Person = Pick<AdoTeamMember, "name" | "unique">;

/** 找人時最多列幾個結果。 */
const MAX_FOUND = 6;

/** 團隊成員超過這麼多時，「找其他人…」「取消指派」放在成員前面（不用捲到最下面才找得到）。 */
const LONG_TEAM = 12;

export interface AssignHooks {
  /** 目前指派給誰（顯示名稱；沒指派是空字串）。 */
  current(): string;
  /** 登入的帳號名稱。 */
  me(): string;
  project: string;
  /** 連線的伺服器（常用名單依伺服器分開記）。 */
  server: string;
  /** 指派給這個帳號（空字串是取消指派）；`me` 時用「指派給我」。成功時回傳 true。 */
  assign(change: { assignedTo: string } | { assignToMe: true }, done: string): Promise<boolean>;
  /** 常用名單改了（固定、拿掉）：重新產生開著的選單。 */
  refresh(): void;
}

/** 讀到的成員（選單打開時直接用；還沒讀到時是 null）。 */
const loaded = new Map<string, AdoTeamMember[]>();

/** 先讀成員（滑鼠移到標籤上時），讀到之後呼叫 `then`（讓開著的選單換成完整的項目）。 */
export function prefetchMembers(project: string, then: () => void): void {
  if (loaded.has(project)) return;
  void projectMembers(project).then((list) => {
    loaded.set(project, [...(list ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
    then();
  });
}

export function assigneeEntries(h: AssignHooks): MenuEntry[] {
  const current = h.current();
  const me = h.me();
  const assignTo = (m: Person) => {
    if (m.name === current) return;
    if (me && m.name === me) {
      void h.assign({ assignToMe: true }, t("已指派給你"));
      return;
    }
    const done = t("已指派給「{name}」", { name: m.name });
    void h.assign({ assignedTo: m.unique }, done).then((ok) => {
      if (!ok) return;
      recordAssigned(h.server, m);
      // 還沒固定的人：提示上可以順手加到常用。
      if (!isPinned(h.server, m.unique))
        toast(done, { tone: "success", action: { label: t("加到常用"), run: () => setPinned(h.server, m, true) } });
    });
  };
  const out: MenuEntry[] = [];
  if (me && current !== me) out.push({ label: t("指派給我"), icon: "user-check", run: () => void h.assign({ assignToMe: true }, t("已指派給你")) });
  // 常用：固定的在前，再來是最常指派的幾位（自己不列，用「指派給我」）。
  const favorites = favoritePeople(h.server).filter((p) => p.name !== me);
  if (favorites.length) {
    if (out.length) out.push("-");
    out.push(
      { heading: t("常用") },
      ...favorites.map((p) => ({
        label: p.name,
        checked: () => p.name === current,
        run: () => assignTo(p),
        actions: [
          {
            icon: "star",
            label: p.pinned ? t("取消固定") : t("固定在常用"),
            on: !!p.pinned,
            run: () => {
              setPinned(h.server, p, !p.pinned);
              h.refresh();
            },
          },
          {
            icon: "x",
            label: t("從常用拿掉"),
            hoverOnly: true,
            run: () => {
              forgetPerson(h.server, p.unique);
              h.refresh();
            },
          },
        ],
      })),
    );
  }
  const members = loaded.get(h.project);
  const tail: MenuEntry[] = [{ label: t("找其他人…"), icon: "search", run: () => void findPerson(t("指派給"), assignTo, favorites) }];
  if (current) tail.push({ label: t("取消指派"), icon: "user-x", run: () => void h.assign({ assignedTo: "" }, t("已取消指派")) });
  const long = (members?.length ?? 0) > LONG_TEAM;
  if (long) {
    if (out.length) out.push("-");
    out.push(...tail);
  }
  if (members) {
    const people: MenuEntry[] = members.map((m) => ({ label: m.name, checked: () => m.name === current, run: () => assignTo(m) }));
    // 目前指派的人不在團隊裡、也不在常用裡時也列出來（打勾），一看就知道是誰。
    if (current && !members.some((m) => m.name === current) && !favorites.some((p) => p.name === current))
      people.unshift({ label: current, checked: () => true, run: () => {} });
    if (people.length) {
      if (out.length) out.push("-");
      out.push({ heading: t("團隊成員") }, ...people);
    }
  } else out.push({ label: t("讀取中…"), icon: "loader", run: () => {} });
  if (!long) out.push("-", ...tail);
  return out;
}

/**
 * 輸入名字或帳號的一部分，用伺服器的身分搜尋找人；找到好幾個時再選一次。常用的人列在輸入框下面，點了直接選。
 * 指派、在 Teams 通知（app/teams-notify.ts）共用；`title` 是對話框的標題。
 */
export async function findPerson(title: string, assignTo: (m: Person) => void, favorites: Person[]): Promise<void> {
  const picks = favorites.map((p) => ({ label: p.name, keys: [p.name, p.unique], run: () => assignTo(p) }));
  const query = await askText(
    title,
    picks.length ? t("輸入名字或帳號的一部分，或點下面常用的人。") : t("輸入名字或帳號的一部分。"),
    "",
    t("搜尋"),
    false,
    picks,
  );
  if (!query || !desktop) return;
  let found: AdoTeamMember[];
  // 伺服器慢的時候先講正在找，不然對話框關掉之後什麼都沒有。
  let wait: { dismiss(): void } | null = null;
  const timer = window.setTimeout(() => (wait = toast(t("正在找「{query}」…", { query }), { duration: 60000 })), 400);
  try {
    found = await desktop.adoSearchPeople(query);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
    return;
  } finally {
    clearTimeout(timer);
    (wait as { dismiss(): void } | null)?.dismiss();
  }
  if (!found.length) {
    toast(t("找不到「{query}」", { query }));
    return;
  }
  if (found.length === 1) return assignTo(found[0]);
  const list = found.slice(0, MAX_FOUND);
  const id = await choose(
    title,
    found.length > MAX_FOUND ? t("找到 {n} 個人，只列出前 {max} 個；沒有要找的人時請打完整一點。", { n: found.length, max: MAX_FOUND }) : t("找到 {n} 個人：", { n: found.length }),
    [...list.map((m, i) => ({ id: String(i), label: m.unique && m.unique !== m.name ? t("{name}（{account}）", { name: m.name, account: m.unique }) : m.name })), { id: "cancel", label: t("取消") }],
  );
  if (id !== null && id !== "cancel") assignTo(list[Number(id)]);
}
