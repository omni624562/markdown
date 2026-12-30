/**
 * 在 Teams 跟對方開對話（app/teams-notify.ts）：網址與要通知誰。
 * 用 Teams 的深層連結開對話、訊息先寫好，由使用者自己按送出；oMarker 不經過 Teams 的 API，也不用公司另外核准。
 */

/**
 * 跟 `email` 開對話、訊息先填好的網址（https 的連結：裝了 Teams 會開 Teams，沒裝時開網頁版）。
 * 最後加一個每次都不一樣的 `n`：同一個連結按第二次時，Teams 常常只切到對話、不再把訊息放進輸入框。
 */
export function teamsChatUrl(email: string, message: string, nonce: string = Date.now().toString(36)): string {
  return `https://teams.microsoft.com/l/chat/0/0?${chatQuery(email, message, nonce)}`;
}

/** 同一個對話的 `msteams:` 網址：直接開 Teams App，不經過瀏覽器那一頁（訊息比較穩定地帶進輸入框）。 */
export function teamsAppUrl(email: string, message: string, nonce: string = Date.now().toString(36)): string {
  return `msteams:/l/chat/0/0?${chatQuery(email, message, nonce)}`;
}

/** 訊息是空的時不帶 `message`（由 oMarker 自動貼上）。 */
const chatQuery = (email: string, message: string, nonce: string) =>
  `users=${encodeURIComponent(email)}${message ? `&message=${encodeURIComponent(message)}` : ""}&n=${encodeURIComponent(nonce)}`;

/** 可以通知的人：建立者、指派的人（同一個人只列一次，自己不列）。 */
export function teamsPeople(
  d: { createdBy?: string | null; assignedTo?: string | null },
  me: string,
): { name: string; roles: ("created" | "assigned")[] }[] {
  const list: { name: string; roles: ("created" | "assigned")[] }[] = [];
  const add = (
    name: string | null | undefined,
    role: "created" | "assigned",
  ) => {
    const n = name?.trim();
    if (!n || n === me.trim()) return;
    const found = list.find((p) => p.name === n);
    if (found) found.roles.push(role);
    else list.push({ name: n, roles: [role] });
  };
  add(d.createdBy, "created");
  add(d.assignedTo, "assigned");
  return list;
}

/** 留言或改過這一張的人最多列幾位（再多的用「其他人…」找）。 */
export const MAX_INVOLVED = 8;

/**
 * 參與過這一張的其他人：留言的人、修改紀錄裡改過的人（`changedBy`，新的在前）。
 * 自己、已經列過的（建立者、指派的人）不列；同一個人只列一次，留言的排前面。
 */
export function involvedPeople(
  d: { comments?: { author: string }[] },
  changedBy: string[],
  me: string,
  listed: string[],
): { name: string; roles: ("commented" | "changed")[] }[] {
  const skip = new Set([me.trim(), ...listed.map((n) => n.trim())]);
  const list: { name: string; roles: ("commented" | "changed")[] }[] = [];
  const add = (name: string | null | undefined, role: "commented" | "changed") => {
    const n = name?.trim();
    if (!n || skip.has(n)) return;
    const found = list.find((p) => p.name === n);
    if (found) {
      if (!found.roles.includes(role)) found.roles.push(role);
    } else list.push({ name: n, roles: [role] });
  };
  for (const c of d.comments ?? []) add(c.author, "commented");
  for (const n of changedBy) add(n, "changed");
  return list.slice(0, MAX_INVOLVED);
}

/** 帳號本身就是信箱時直接用（雲端的帳號）；`網域\\帳號` 這種不是。 */
export function mailOf(account: string): string | null {
  const a = account.trim();
  return /^[^\s@\\]+@[^\s@\\]+\.[^\s@\\]+$/.test(a) ? a : null;
}
