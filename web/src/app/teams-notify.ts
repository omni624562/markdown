/**
 * 在 Teams 通知對方：工作項目上方的「Teams」列出建立者與指派的人，選了就打開 Teams 跟對方的對話，
 * 訊息（哪一張、目前的狀態、連結）已經寫好，自己按送出。狀態改成完成時，完成的通知上也有一個按鈕。
 * 對方的信箱用伺服器的身分搜尋找（同名又有兩個信箱時不猜）；找不到時把訊息複製起來、打開 Teams，自己選人貼上。
 */
import { type AdoWorkItemDetail, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { teamsChatUrl, teamsPeople } from "../teams-link.ts";
import { toast } from "../ui/toast.ts";
import type { MenuEntry } from "../ui/menu.ts";
import { stateTone } from "../work-item-state.ts";

/** 帶給對方的訊息。 */
export function teamsMessage(d: AdoWorkItemDetail): string {
  const what = { kind: d.kind, id: d.id, title: d.title, state: d.state };
  const line =
    stateTone(d.state) === "closed"
      ? t("{kind} {id}「{title}」已完成。", what)
      : t("{kind} {id}「{title}」目前的狀態是 {state}。", what);
  return `${line}\n${d.webUrl}`;
}

/** 打開 Teams 跟 `name` 的對話，訊息先寫好。 */
export async function notifyInTeams(
  name: string,
  d: AdoWorkItemDetail,
): Promise<void> {
  const message = teamsMessage(d);
  const finding = toast(t("正在找{name}的 Teams 帳號…", { name }), {
    duration: 60_000,
  });
  let mail: string | null = null;
  try {
    mail = await desktop!.adoPersonMail(name);
  } catch {
    mail = null;
  } finally {
    finding.dismiss();
  }
  if (mail) {
    await desktop!.openExternal(teamsChatUrl(mail, message));
    return;
  }
  // 沒有剪貼簿可以用（例如沒有權限）時當成沒複製到。
  const copied = await Promise.resolve()
    .then(() => navigator.clipboard.writeText(message))
    .then(
      () => true,
      () => false,
    );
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

/** 「Teams」選單的項目：建立者、指派的人（自己不列）。 */
export function teamsEntries(
  d: AdoWorkItemDetail | null,
  me: string,
): MenuEntry[] {
  if (!d) return [];
  return teamsPeople(d, me).map((p) => ({
    label: t("{name}（{roles}）", { name: p.name, roles: roleText(p.roles) }),
    icon: "message-square",
    run: () => void notifyInTeams(p.name, d),
  }));
}

/** 狀態改成完成之後：通知上加「在 Teams 通知{name}」（先找建立者，再找指派的人；都是自己時不加）。 */
export function doneToast(
  done: string,
  d: AdoWorkItemDetail | null,
  me: string,
): void {
  const who = d ? teamsPeople(d, me)[0] : undefined;
  toast(
    done,
    who && d
      ? {
          duration: 8000,
          action: {
            label: t("在 Teams 通知{name}", { name: who.name }),
            run: () => void notifyInTeams(who.name, d),
          },
        }
      : {},
  );
}
