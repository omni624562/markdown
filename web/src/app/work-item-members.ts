/**
 * 工作項目篩選「人」選單裡的「我的成員」：常看的幾個人（全部專案共用一份，存在設定 `adoMembers`）。
 * 這裡是管理名單的對話框：從團隊成員的建議挑，或自己輸入名字（部分符合即可）；一行一個人，可以移除。
 */
import { t } from "../i18n.ts";
import { MEMBER_LIMIT, MEMBER_NAME_LIMIT, memberList } from "../settings.ts";
import { icon } from "../ui/icons.ts";
import { app } from "./context.ts";

/** 打開「我的成員」的對話框；`suggestions` 是團隊成員的名字（輸入時的建議）。關上時名單已經存好。 */
export function manageMembers(suggestions: readonly string[]): Promise<void> {
  const dialog = document.createElement("dialog");
  dialog.className = "choice members-dialog";
  dialog.setAttribute("aria-labelledby", "members-title");
  const h = document.createElement("h2");
  h.id = "members-title";
  h.textContent = t("我的成員");
  const p = document.createElement("p");
  p.textContent = t("常看的幾個人放在這裡，之後在「人」的選單直接選，不用每次打名字。名字只要打一部分（例如姓名或帳號的一段），全部專案共用這一份。");
  const form = document.createElement("form");
  form.className = "members-add";
  const input = document.createElement("input");
  input.className = "choice-input";
  input.type = "text";
  input.maxLength = MEMBER_NAME_LIMIT;
  input.placeholder = t("輸入名字後按 Enter 加入");
  input.setAttribute("aria-label", t("成員的名字"));
  input.setAttribute("list", "members-suggestions");
  const data = document.createElement("datalist");
  data.id = "members-suggestions";
  const add = document.createElement("button");
  add.className = "btn";
  add.textContent = t("加入");
  form.append(input, add, data);
  const list = document.createElement("ul");
  list.className = "members-list";
  list.setAttribute("aria-label", t("我的成員"));
  const note = document.createElement("p");
  note.className = "members-note";
  note.setAttribute("role", "status");
  const actions = document.createElement("div");
  actions.className = "choice-actions";
  const done = document.createElement("button");
  done.type = "button";
  done.className = "btn btn-primary";
  done.textContent = t("完成");
  done.addEventListener("click", () => dialog.close());
  actions.append(done);
  dialog.append(h, p, form, list, note, actions);

  const save = (members: string[]) => app.settings.update({ adoMembers: memberList(members) ?? [] });
  const render = () => {
    const members = app.settings.value.adoMembers;
    // 已經在名單裡的不再建議。
    data.replaceChildren(...suggestions.filter((n) => !members.some((m) => m.toLowerCase() === n.toLowerCase())).map((n) => new Option(n)));
    list.replaceChildren(
      ...members.map((name) => {
        const li = document.createElement("li");
        const text = document.createElement("span");
        text.textContent = name;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn icon-only";
        const label = t("移除「{name}」", { name });
        remove.title = label;
        remove.setAttribute("aria-label", label);
        remove.append(icon("x"));
        remove.addEventListener("click", () => {
          save(app.settings.value.adoMembers.filter((m) => m !== name));
          render();
          input.focus();
        });
        li.append(text, remove);
        return li;
      }),
    );
    note.textContent = members.length ? t("{n} 位成員", { n: members.length }) : t("還沒有成員。");
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    const members = app.settings.value.adoMembers;
    if (members.some((m) => m.toLowerCase() === name.toLowerCase())) {
      note.textContent = t("「{name}」已經在名單裡。", { name });
    } else if (members.length >= MEMBER_LIMIT) {
      note.textContent = t("最多 {n} 位成員，先移除一些再加。", { n: MEMBER_LIMIT });
    } else {
      save([...members, name]);
      render();
    }
    input.value = "";
    input.focus();
  });
  render();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve();
    });
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  });
}
