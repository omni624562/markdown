/**
 * 工作項目的「指派給」選單：指派給我、專案預設團隊的成員（目前指派的人打勾）、
 * 用伺服器的身分搜尋找團隊以外的人、取消指派。
 */
import { type AdoTeamMember, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { askText, choose } from "../ui/choice.ts";
import { toast } from "../ui/toast.ts";
import { projectMembers } from "./work-item-mentions.ts";

/** 找人時最多列幾個結果。 */
const MAX_FOUND = 6;

export interface AssignHooks {
  /** 目前指派給誰（顯示名稱；沒指派是空字串）。 */
  current(): string;
  /** 登入的帳號名稱。 */
  me(): string;
  project: string;
  /** 指派給這個帳號（空字串是取消指派）；`me` 時用「指派給我」。 */
  assign(change: { assignedTo: string } | { assignToMe: true }, done: string): void;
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
  const assignTo = (m: AdoTeamMember) => {
    if (m.name === current) return;
    if (me && m.name === me) h.assign({ assignToMe: true }, t("已指派給你"));
    else h.assign({ assignedTo: m.unique }, t("已指派給「{name}」", { name: m.name }));
  };
  const out: MenuEntry[] = [];
  if (me && current !== me) out.push({ label: t("指派給我"), icon: "user-check", run: () => h.assign({ assignToMe: true }, t("已指派給你")) });
  const members = loaded.get(h.project);
  if (members) {
    const people: MenuEntry[] = members.map((m) => ({ label: m.name, checked: () => m.name === current, run: () => assignTo(m) }));
    // 目前指派的人不在團隊裡時也列出來（打勾），一看就知道是誰。
    if (current && !members.some((m) => m.name === current)) people.unshift({ label: current, checked: () => true, run: () => {} });
    if (people.length) {
      if (out.length) out.push("-");
      out.push({ heading: t("團隊成員") }, ...people);
    }
  } else out.push({ label: t("讀取中…"), icon: "loader", run: () => {} });
  out.push("-", { label: t("找其他人…"), icon: "search", run: () => void findPerson(assignTo) });
  if (current) out.push({ label: t("取消指派"), icon: "user-x", run: () => h.assign({ assignedTo: "" }, t("已取消指派")) });
  return out;
}

/** 輸入名字或帳號的一部分，用伺服器的身分搜尋找人；找到好幾個時再選一次。 */
async function findPerson(assignTo: (m: AdoTeamMember) => void): Promise<void> {
  const query = await askText(t("指派給"), t("輸入名字或帳號的一部分。"), "", t("搜尋"));
  if (!query || !desktop) return;
  let found: AdoTeamMember[];
  try {
    found = await desktop.adoSearchPeople(query);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
    return;
  }
  if (!found.length) {
    toast(t("找不到「{query}」", { query }));
    return;
  }
  if (found.length === 1) return assignTo(found[0]);
  const list = found.slice(0, MAX_FOUND);
  const id = await choose(
    t("指派給"),
    found.length > MAX_FOUND ? t("找到 {n} 個人，只列出前 {max} 個；沒有要找的人時請打完整一點。", { n: found.length, max: MAX_FOUND }) : t("找到 {n} 個人：", { n: found.length }),
    [...list.map((m, i) => ({ id: String(i), label: m.unique && m.unique !== m.name ? t("{name}（{account}）", { name: m.name, account: m.unique }) : m.name })), { id: "cancel", label: t("取消") }],
  );
  if (id !== null && id !== "cancel") assignTo(list[Number(id)]);
}
