/**
 * 建立工作項目（指令面板、工作項目面板的「＋」、助理的「轉成工作項目草稿」、選取的文字、郵件）：開成一個草稿分頁，
 * 樣子和建好的工作項目一樣（上面是類型、標題與欄位，下面是排版好的內容），不用在小對話框裡看原始的 Markdown。
 *
 * - 欄位見 work-item-form.ts：指派給、反覆項目、區域等先帶好預設值。
 * - 內容按「編輯內容」改 Markdown，按「完成」換回排版好的樣子。
 * - 按「建立」（或 Ctrl+Enter）才建立；建好後草稿分頁換成那個工作項目。
 * - 還沒建立就關分頁、結束 oMarker 時先問要不要捨棄。
 */
import type { AdoWorkItem } from "../desktop.ts";
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { choose } from "../ui/choice.ts";
import type { IssueSource } from "../ui/issue-view.ts";
import { announce } from "../ui/toast.ts";
import { kindKey } from "../work-item-colors.ts";
import { showIssue } from "./ado-files.ts";
import { app } from "./context.ts";
import { closeItemKey, guardItemClose, hasItemKey } from "./item-tabs.ts";
import { issueView } from "./wiki-edit.ts";
import { showWorkItem } from "./work-item-actions.ts";
import { workItemForm } from "./work-item-form.ts";
import { markdownTools } from "./md-toolbar.ts";
import { linkHashes } from "../md-edit.ts";

let drafts = 0;

/** 草稿的欄位：一個小標籤（灰色的名稱接著值），不是上下兩行的大框。 */
function chipField(label: string, control: HTMLElement): HTMLLabelElement {
  const l = document.createElement("label");
  // pdf-field：和對話框的欄位一樣找得到（例如標籤的建議清單、測試）。
  l.className = "pdf-field wi-chip";
  l.append(Object.assign(document.createElement("span"), { className: "wi-chip-name", textContent: label.replace(/（.*）$/, "") }), control);
  return l;
}

/**
 * 小標籤的樣子跟著值：沒填的（標籤、活動、原始估計、上層）變成虛線的「＋ 名稱」，點了才展開；
 * 下拉選單的全名放在滑鼠提示（很長的專案、區域會截斷）。選項是之後才讀到的，所以也看清單有沒有換。
 */
function syncChips(box: HTMLElement): void {
  const sync = () => {
    for (const chip of box.querySelectorAll<HTMLLabelElement>(".wi-chip")) {
      const control = chip.querySelector<HTMLInputElement | HTMLSelectElement>("input, select");
      if (!control) continue;
      chip.classList.toggle("wi-chip-empty", !control.value.trim());
      if (control instanceof HTMLSelectElement) chip.title = control.selectedOptions[0]?.text ?? "";
    }
  };
  box.addEventListener("input", sync);
  box.addEventListener("change", sync);
  box.addEventListener("picked", sync);
  new MutationObserver(sync).observe(box, { subtree: true, childList: true });
  sync();
}

/** 已經開成分頁的草稿（同一份草稿再按一次「建立工作項目…」切回那個分頁，不會開第二個）。 */
const opened = new WeakMap<object, IssueSource>();

/** 開一個工作項目的草稿分頁。建立成功後呼叫 `created`（例如在文件裡補上連結）。 */
export function openWorkItemDraft(draft: { title?: string; description?: string } = {}, created?: (w: AdoWorkItem) => void): void {
  if (!desktop || !app.ado?.account) return;
  // 從開著的分頁裡按的（例如郵件的「建立工作項目」）：草稿新開一個分頁，不要換掉那個分頁。
  issueView.takeInsideClick();
  const again = opened.get(draft);
  if (again && hasItemKey(again.key)) {
    void showIssue(again);
    return;
  }
  const key = `ado-draft:${++drafts}`;
  const form = document.createElement("form");
  form.className = "wi-create wi-draft";
  form.id = `wi-draft-${drafts}`;
  form.noValidate = true;
  // 「建立」「捨棄」在分頁的標頭（和類型標籤同一列，不用往下找）：用 form 屬性連回這個表單。
  const ok = Object.assign(document.createElement("button"), { type: "submit", className: "btn btn-small btn-primary wi-draft-create", textContent: t("建立") });
  ok.setAttribute("form", form.id);
  ok.title = t("按「建立」（Ctrl+Enter）之前不會建立任何東西。");
  const f = workItemForm(draft, ok, chipField);

  // 最上面一列（會搬到分頁的標頭）：類型（就是下拉選單，點了換類型）、「還沒建立」、建立與捨棄。
  const hero = document.createElement("header");
  hero.className = "ado-hero";
  const kindRow = document.createElement("div");
  kindRow.className = "ado-hero-kind wi-draft-head";
  const kindLabel = f.kind.closest("label");
  f.kind.classList.add("ado-kind-badge", "wi-draft-kind");
  f.kind.setAttribute("aria-label", t("類型"));
  const showKind = () => (f.kind.dataset.wiKind = kindKey(f.kind.value));
  showKind();
  f.kind.addEventListener("change", showKind);
  kindLabel?.remove();
  const discard = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small btn-ghost", textContent: t("捨棄") });
  const actions = document.createElement("span");
  actions.className = "wi-draft-actions";
  actions.append(Object.assign(document.createElement("small"), { textContent: "Ctrl+Enter" }), discard, ok);
  kindRow.append(f.kind, Object.assign(document.createElement("span"), { className: "wi-draft-state", textContent: t("還沒建立") }), actions);
  f.title.className = "wi-draft-title";
  f.title.placeholder = t("標題（必填）");
  f.title.setAttribute("aria-label", t("標題（必填）"));
  // 欄位：和建好的工作項目一樣排成一列小標籤，點了就改；放不下時換行。
  const fields = document.createElement("div");
  fields.className = "wi-draft-fields";
  fields.append(f.row, f.fields, chipField(t("上層"), f.parent));
  // 沒填的欄位只顯示「＋ 名稱」：輸入框不用再寫提示。
  for (const input of fields.querySelectorAll<HTMLInputElement>(".wi-chip input")) input.placeholder = "";
  const parentInput = f.parent.querySelector("input");
  if (parentInput) parentInput.placeholder = t("工作項目編號");
  syncChips(fields);
  // Task 的「剩餘工時會填成和原始估計一樣」：放進原始估計的滑鼠提示。
  const taskNote = f.fields.querySelector<HTMLElement>(".wi-create-task > .wi-create-note");
  const estimate = f.fields.querySelector<HTMLElement>(".wi-create-task input[type=number]")?.closest("label");
  if (taskNote && estimate) estimate.title = taskNote.textContent ?? "";
  // 正在看別的工作項目時建立：專案、反覆項目、區域照它填（work-item-form.ts）。
  const fromNote = document.createElement("p");
  fromNote.className = "wi-create-from";
  fromNote.hidden = !f.from;
  if (f.from) fromNote.textContent = t("專案、Sprint、區域照 {name} 填好了。", { name: `${f.from.kind} ${f.from.id}` });
  hero.append(kindRow, f.title, fields, fromNote, f.error);

  // 內容：平常是排版好的樣子（分頁的內容區），按「編輯內容」換成 Markdown。
  const contentHead = document.createElement("div");
  contentHead.className = "wi-draft-content-head";
  const editBtn = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-small" });
  contentHead.append(Object.assign(document.createElement("h2"), { textContent: t("內容") }), editBtn);
  // 空白建立（沒有帶內容）：直接打字，不用先按「編輯內容」。
  let editing = !draft.description;
  const showEditing = () => {
    editBtn.textContent = editing ? t("完成") : t("編輯內容");
    bodyBox.hidden = !editing;
    form.closest(".issue-body")?.classList.toggle("wi-draft-editing", editing);
  };
  editBtn.addEventListener("click", () => {
    editing = !editing;
    showEditing();
    if (editing) f.body.focus();
    // 改完：用新的內容重畫。
    else void issueView.refresh(true);
  });
  // 包一層：@ 同事的清單（work-item-mentions.ts）接在內容框下面。
  const bodyBox = document.createElement("div");
  bodyBox.className = "wi-draft-body-box";
  bodyBox.append(f.body);
  // 格式工具列（和說明、留言的編輯框一樣）；排好的樣子按「完成」看。
  markdownTools(f.body, { project: () => f.project.value });
  form.append(hero, contentHead, bodyBox);

  let done = false;
  guardItemClose(key, {
    dirty: () => !done,
    confirm: async () =>
      (await choose(t("捨棄這個工作項目草稿？"), t("「{title}」還沒建立，關掉之後草稿就不見了。", { title: f.title.value.trim() || t("新工作項目") }), [
        { id: "discard", label: t("捨棄"), danger: true },
        { id: "cancel", label: t("取消"), primary: true },
      ])) === "discard",
  });
  discard.addEventListener("click", () => closeItemKey(key, true));
  form.addEventListener("keydown", (e) => {
    // 正在填欄位時按 Esc 不要離開這個分頁（檢視的 Esc 是回到上一個分頁，打到一半會以為草稿不見了）。
    if (e.key === "Escape" && !e.defaultPrevented && (e.target as HTMLElement).matches("input, textarea, select")) e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void f.create().then((w) => {
      if (!w) return;
      done = true;
      guardItemClose(key, null);
      closeItemKey(key);
      created?.(w);
      issueView.takeInsideClick();
      showWorkItem(w);
      // 建好就打開了：只讓螢幕閱讀器念。
      announce(t("已建立 {kind} {id}「{title}」", { kind: w.kind, id: String(w.id), title: w.title }));
    });
  });

  const source: IssueSource = {
    key,
    origin: { kind: "ado", icon: "square-kanban", text: t("Azure DevOps 工作項目"), editable: true },
    label: t("新工作項目"),
    get title() {
      return f.title.value.trim() || t("新工作項目");
    },
    webUrl: "",
    fileName: "",
    load: async () => linkHashes(f.body.value, f.links()),
    decorate: (body) => {
      // 類型標籤那一列每次畫完都會被搬到標頭：放回來，下次重畫才找得到。
      hero.prepend(kindRow);
      body.prepend(form);
      showEditing();
    },
  };
  opened.set(draft, source);
  void showIssue(source);
  requestAnimationFrame(() => (f.title.value ? ok : f.title).focus());
}
