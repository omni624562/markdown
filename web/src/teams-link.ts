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
