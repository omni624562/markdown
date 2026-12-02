/**
 * 助理的「轉成工作項目草稿」：回答下面的草稿卡片與「建立工作項目…」。
 *
 * 資料只往一個方向走：送給 AI 的是使用者自己文件裡選取的文字（見 app/assistant.ts 的 send），這裡只拿 AI 的回答
 * 拆成標題與描述（workitem-draft.ts），預填到現有的建立工作項目表單（app/new-work-item.ts）。
 * 這個模組不讀 Azure DevOps 的任何內容，也不會自己建立工作項目：使用者在表單裡選專案、類型，按「建立」才建立。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { parseWorkItemDraft } from "../workitem-draft.ts";
import { app } from "./context.ts";
import { settingsDialog } from "./settings-ui.ts";

/** 連上 Azure DevOps 了（和「建立工作項目」指令看的一樣）。 */
const connected = (): boolean => !!desktop && !!app.ado?.account;

/** 在助理的回答下面加上草稿卡片：拆出來的標題、說明，以及「建立工作項目…」。 */
export function workItemDraftCard(el: HTMLElement, answer: string): void {
  const draft = parseWorkItemDraft(answer);
  if (!draft.title && !draft.description) return;
  const card = document.createElement("div");
  card.className = "assistant-card assistant-workitem";
  const h = document.createElement("h4");
  h.textContent = t("工作項目草稿");
  const summary = document.createElement("p");
  summary.className = "assistant-workitem-title";
  if (draft.title) {
    const label = Object.assign(document.createElement("small"), { textContent: t("工作項目的標題") });
    summary.append(label, draft.title);
  } else {
    // 回答沒照規定的格式：不猜標題，整段放進描述。
    summary.classList.add("missing");
    summary.textContent = t("回答裡找不到標題（第一行不是「# 標題」）：整段會放進內容，標題請在表單裡自己填。");
  }
  const bar = document.createElement("div");
  bar.className = "assistant-actions";
  const note = document.createElement("small");
  const setup = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small", textContent: t("連線設定…") });
  setup.addEventListener("click", () => settingsDialog.open("Azure DevOps"));
  const create = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small btn-primary assistant-workitem-create", textContent: t("建立工作項目…") });
  let done = "";
  const render = () => {
    const on = connected();
    create.disabled = !on || !!done;
    // 沒連線時不能建立：說明原因，草稿照樣可以用上面的「複製」「插入」。
    note.textContent = done || (on ? t("打開建立的表單，標題與內容已經填好；按「建立」之前不會建立任何東西。") : t("還沒連線 Azure DevOps，不能建立工作項目；草稿可以先複製或插入文件。"));
    create.title = on ? "" : t("連線 Azure DevOps 之後才能建立工作項目");
    setup.hidden = on || !app.ado;
  };
  create.addEventListener("click", async () => {
    if (!connected()) return render();
    // 動態載入：new-work-item.ts 經由指令清單會繞回助理。
    const { createWorkItemDialog } = await import("./new-work-item.ts");
    createWorkItemDialog(draft, (w) => {
      done = t("已建立 {kind} {id}「{title}」", { kind: w.kind, id: w.id, title: w.title });
      render();
    });
  });
  // 連線狀態可能在草稿產生之後才改變：滑鼠移過來、焦點進來時再看一次。
  card.addEventListener("pointerenter", render);
  card.addEventListener("focusin", render);
  render();
  bar.append(note, setup, create);
  card.append(h, summary, bar);
  el.append(card);
}
