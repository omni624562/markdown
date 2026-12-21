/**
 * 助理的回答放進工作項目：中間顯示的是工作項目時，回答下面的「插入」「加到最後」換成「放進工作項目 ▾」，
 * 列出這一張可以放的區塊（說明、驗收條件／重現步驟、留言）。游標移到選項上，左邊那個區塊框起來。
 * 選了就打開那個區塊的編輯、把回答加進去（淡綠色標出來），按「儲存」才寫回 Azure DevOps（app/work-item-edit.ts）。
 *
 * 也可以拖：拖「放進工作項目」這個按鈕（整個回答或那一塊），或選取回答裡的文字拖過去，放到區塊上就放進去。
 *
 * 「插入」「加到最後」是放進文件的：工作項目開著時文件在後面看不到，放進去也看不到，所以這時候藏起來。
 */
import { t } from "../i18n.ts";
import { icon } from "../ui/icons.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { type AnswerSink, answerSinks, setDraggedAnswer } from "./answer-target.ts";
import { issueView } from "./wiki-edit.ts";

/** 中間顯示的工作項目編號（不是工作項目時是 null）。 */
function shownWorkItem(): number | null {
  const m = /^ado:(\d+)$/.exec(issueView.shownKey ?? "");
  return m ? Number(m[1]) : null;
}

/** 現在可以放的區塊（沒有開著工作項目、或還沒畫好時是空的）。 */
function currentSinks(): AnswerSink[] {
  const id = shownWorkItem();
  return id === null ? [] : answerSinks(id);
}

/** 游標移到選項上：把要放進去的區塊框起來（捲到看得到）。 */
function previewOf(sink: AnswerSink): (on: boolean) => void {
  return (on) => {
    sink.section.classList.toggle("answer-target", on);
    if (on) sink.section.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
}

function entries(text: () => string): MenuEntry[] {
  const list = currentSinks();
  const title = issueView.shownTitle;
  const out: MenuEntry[] = [{ heading: title ? t("放進「{title}」", { title }) : t("放進工作項目") }];
  for (const sink of list) {
    const preview = previewOf(sink);
    if (sink.kind === "comment") {
      out.push("-", { label: t("當成留言"), icon: "message-square", preview, run: () => sink.put(text(), "append") });
      continue;
    }
    if (sink.filled()) {
      out.push(
        { label: t("加到「{name}」最後", { name: sink.name }), icon: "arrow-down-to-line", preview, run: () => sink.put(text(), "append") },
        { label: t("取代「{name}」", { name: sink.name }), icon: "replace", preview, run: () => sink.put(text(), "replace") },
      );
    } else {
      out.push({ label: t("填入「{name}」（現在是空的）", { name: sink.name }), icon: "arrow-down-to-line", preview, run: () => sink.put(text(), "append") });
    }
  }
  out.push("-", { heading: t("都會先打開編輯，看過再按「儲存」；也可以把這個按鈕拖到區塊上") });
  return out;
}

let seq = 0;

/**
 * 「放進工作項目 ▾」按鈕：`text` 是要放的內容（整個回答或其中一塊）。
 * `docButtons` 是放進文件的按鈕（「插入」「加到最後」），開著工作項目時藏起來。
 */
export function putButton(text: () => string, docButtons: HTMLElement[], compact = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.id = `assistant-put-${++seq}`;
  b.className = "assistant-tool with-text assistant-put";
  const label = t("放進工作項目");
  b.title = t("放進目前開著的工作項目（說明、驗收條件、留言…）；也可以拖到區塊上");
  b.setAttribute("aria-label", label);
  b.append(icon("square-kanban"), Object.assign(document.createElement("span"), { textContent: compact ? t("放進") : label }), icon("chevron-down"));
  setupMenu(b, null, () => entries(text));
  b.draggable = true;
  b.addEventListener("dragstart", (e) => {
    const value = text().trim();
    e.dataTransfer?.setData("text/plain", value);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
    setDraggedAnswer(value);
  });
  b.addEventListener("dragend", () => setDraggedAnswer(null));
  const sync = () => {
    const on = currentSinks().length > 0;
    b.hidden = !on;
    for (const d of docButtons) d.hidden = on;
  };
  syncers.set(b, sync);
  sync();
  return b;
}

const syncers = new WeakMap<HTMLElement, () => void>();

/** 中間換了內容（或滑鼠移到回答上）：重新決定每個回答下面顯示哪一組按鈕。 */
export function syncPutButtons(root: ParentNode): void {
  for (const b of root.querySelectorAll<HTMLElement>(".assistant-put")) syncers.get(b)?.();
}

/** 回答裡選取的文字拖出去：記下來，拖到工作項目的區塊上可以放進去。 */
export function trackAnswerDrag(answer: HTMLElement): void {
  answer.addEventListener("dragstart", (e) => {
    if ((e.target as HTMLElement).closest?.(".assistant-put")) return;
    const text = window.getSelection()?.toString().trim();
    if (text) setDraggedAnswer(text);
  });
  answer.addEventListener("dragend", () => setDraggedAnswer(null));
  // 滑鼠移過來、焦點進來時看一次中間現在是不是工作項目。
  answer.addEventListener("pointerenter", () => syncPutButtons(answer));
  answer.addEventListener("focusin", () => syncPutButtons(answer));
}
