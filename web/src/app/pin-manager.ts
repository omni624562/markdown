/**
 * 「☰」→「釘選常用指令…」：所有能釘的指令（有圖示的）列成一張表，直接勾選要放到標題列（「☰」的右邊）的。
 * 已經釘了的排在最上面；可以搜尋。滿了的時候，沒勾的變灰。
 * 釘上去的順序照勾選的先後，在標題列拖曳可以調整；在按鈕上按右鍵也可以移除。
 */
import { type Command, fuzzyScore } from "../commands.ts";
import { t } from "../i18n.ts";
import { ACTIVITY_LIMIT } from "../settings.ts";
import { icon } from "../ui/icons.ts";
import { sortByGroup } from "../ui/palette.ts";
import { app } from "./context.ts";
import { commands } from "./commands.ts";

/** 能釘的指令：有圖示的（和選單上的圖釘一樣），不含指令面板與這個對話框本身；同一個 id 只列一次。 */
function pinnable(): Command[] {
  const seen = new Set<string>();
  return sortByGroup(
    commands.all().filter((c) => {
      if (!c.icon || c.id === "palette" || c.id === "pin-manage" || seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    }),
  );
}

export function openPinManager(): void {
  const dialog = document.createElement("dialog");
  dialog.className = "choice pin-manager";
  dialog.setAttribute("aria-labelledby", "pin-manager-title");
  const h = document.createElement("h2");
  h.id = "pin-manager-title";
  h.textContent = t("釘選常用指令");
  const hint = document.createElement("p");
  hint.className = "pin-manager-hint";
  hint.textContent = t("勾選要放到標題列（「☰」的右邊）的指令。也可以在「☰」選單的項目上按右邊的圖釘。");
  const search = document.createElement("input");
  search.type = "search";
  search.className = "shortcuts-search pin-manager-search";
  search.placeholder = t("搜尋指令");
  search.setAttribute("aria-label", t("搜尋指令"));
  const body = document.createElement("div");
  body.className = "pin-manager-body";
  const close = document.createElement("button");
  close.type = "button";
  // 勾了就套用：按鈕只是關閉，不是「確定」（和設定一樣，不要讓人以為要按了才會存）。
  close.className = "btn";
  close.textContent = t("關閉");
  const actions = document.createElement("div");
  actions.className = "choice-actions";
  actions.append(close);
  dialog.append(h, hint, search, body, actions);

  const toggle = (id: string, on: boolean) => {
    const list = app.settings.value.activityCommands.filter((x) => x !== id);
    app.settings.update({ activityCommands: on ? [...list, id] : list });
    render(id);
  };

  const check = (c: Command): HTMLTableCellElement => {
    const cell = document.createElement("td");
    cell.className = "pin-manager-check";
    const list = app.settings.value.activityCommands;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.focus = c.id;
    box.checked = list.includes(c.id);
    const full = !box.checked && list.length >= ACTIVITY_LIMIT;
    box.disabled = full;
    box.setAttribute("aria-label", t("把「{name}」釘到標題列", { name: c.title }));
    if (full) box.title = t("標題列最多放 {n} 個，先取消其他的才能勾", { n: ACTIVITY_LIMIT });
    box.addEventListener("change", () => toggle(c.id, box.checked));
    cell.append(box);
    return cell;
  };

  const section = (title: string, items: Command[]): HTMLElement[] => {
    if (!items.length) return [];
    const g = document.createElement("h3");
    g.textContent = title;
    const table = document.createElement("table");
    for (const c of items) {
      const row = table.insertRow();
      row.dataset.command = c.id;
      const name = row.insertCell();
      name.className = "pin-manager-name";
      name.append(icon(c.icon ?? "command"), Object.assign(document.createElement("span"), { textContent: c.title }));
      row.append(check(c));
    }
    return [g, table];
  };

  function render(focus?: string): void {
    const top = body.scrollTop;
    const v = app.settings.value;
    const q = search.value.trim();
    const all = pinnable().filter((c) => !q || fuzzyScore(q, `${c.title} ${c.group}`) > 0);
    const pinned = (c: Command) => v.activityCommands.includes(c.id);
    // 表頭：釘了幾個。
    const head = document.createElement("table");
    head.className = "pin-manager-head";
    const hr = head.insertRow();
    hr.insertCell().textContent = t("指令");
    hr.insertCell().textContent = t("標題列（{n}）", { n: v.activityCommands.length });
    const groups = new Map<string, Command[]>();
    for (const c of all) {
      if (!q && pinned(c)) continue;
      groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
    }
    const rows = [
      // 沒在搜尋時，已經釘的排在最上面（照原本的分組順序）。
      ...(q ? [] : section(t("已經釘的"), all.filter(pinned))),
      ...[...groups].flatMap(([group, items]) => section(group, items)),
    ];
    if (!rows.length) rows.push(Object.assign(document.createElement("p"), { className: "shortcuts-empty", textContent: t("找不到符合的指令") }));
    body.replaceChildren(head, ...rows);
    body.scrollTop = top;
    if (focus) body.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus();
  }

  search.addEventListener("input", () => render());
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  render();
  document.body.append(dialog);
  dialog.showModal();
  search.focus();
}
