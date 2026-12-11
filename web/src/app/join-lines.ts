/**
 * 「合併選取的行…」：選取的那幾行（沒有選取時是整份文件）用自訂的符號接成一行。
 * 對話框裡可以直接打符號，或點常用的（逗號、頓號、分號、直線、空格、Tab）；下面即時顯示合併後的樣子。
 * 每行前後的空白去掉、空白行略過；記住上次用的符號。可以復原（Ctrl+Z）。
 */
import { t } from "../i18n.ts";
import { joinLines, linesToJoin, separatorText } from "../join-lines.ts";
import * as storage from "../storage.ts";
import { toast } from "../ui/toast.ts";
import { app } from "./context.ts";

const KEY = "join-separator";

/** 常用的連接符號：顯示的名稱與實際填進去的字。 */
const PICKS: { label: string; value: string }[] = [
  { label: ", ", value: ", " },
  { label: "，", value: "，" }, // i18n-ignore
  { label: "、", value: "、" }, // i18n-ignore
  { label: "; ", value: "; " },
  { label: " | ", value: " | " },
  { label: t("空格"), value: " " },
  { label: "Tab", value: "\\t" },
];

export function joinSelectedLines(): void {
  const view = app.editor.view;
  const state = view.state;
  const sel = state.selection.main;
  const whole = sel.empty;
  // 選取範圍碰到的每一整行（沒有選取時是整份文件）。
  const from = whole ? 0 : state.doc.lineAt(sel.from).from;
  // 選到下一行的開頭（整行選取）時，不算那一行。
  const endLine = state.doc.lineAt(!whole && sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to);
  const to = whole ? state.doc.length : endLine.to;
  const text = state.sliceDoc(from, to);
  const lines = linesToJoin(text);
  if (lines.length < 2) {
    toast(whole ? t("文件裡沒有兩行以上可以合併。") : t("請先選取要合併的幾行（至少兩行）。"));
    return;
  }

  const dialog = document.createElement("dialog");
  dialog.className = "choice join-lines";
  const form = document.createElement("form");
  form.method = "dialog";
  const h = Object.assign(document.createElement("h2"), { textContent: whole ? t("合併整份文件的行") : t("合併選取的行") });
  const note = Object.assign(document.createElement("p"), {
    textContent: t("{n} 行接成一行，每行前後的空白去掉、空白行略過。", { n: lines.length }),
  });
  const label = document.createElement("label");
  label.className = "pdf-field";
  const input = Object.assign(document.createElement("input"), { type: "text", className: "choice-input", value: storage.load(KEY) ?? ", " });
  input.setAttribute("aria-describedby", "join-lines-hint");
  label.append(Object.assign(document.createElement("span"), { textContent: t("連接符號") }), input);
  const hint = Object.assign(document.createElement("small"), {
    id: "join-lines-hint",
    className: "join-lines-hint",
    textContent: t("空白也算；\\t 是 Tab、\\n 是換行。可以留空直接接在一起。"),
  });
  const picks = document.createElement("div");
  picks.className = "choice-picks";
  for (const p of PICKS) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "choice-pick", textContent: p.label });
    b.addEventListener("click", () => {
      input.value = p.value;
      update();
      input.focus();
    });
    picks.append(b);
  }
  const preview = document.createElement("pre");
  preview.className = "join-lines-preview";
  preview.setAttribute("aria-live", "polite");
  const update = () => {
    const joined = joinLines(text, separatorText(input.value));
    preview.textContent = joined.length > 300 ? `${joined.slice(0, 300)}…` : joined;
  };
  input.addEventListener("input", update);
  update();
  const actions = document.createElement("div");
  actions.className = "choice-actions";
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: t("取消") });
  cancel.addEventListener("click", () => dialog.close());
  const ok = Object.assign(document.createElement("button"), { type: "submit", className: "btn btn-primary", textContent: t("合併") });
  actions.append(cancel, ok);
  form.append(h, note, label, hint, picks, preview, actions);
  dialog.append(form);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    storage.save(KEY, input.value);
    const joined = joinLines(text, separatorText(input.value));
    // 文件在對話框開著時改過：照目前的內容重新確認範圍沒變。
    if (view.state.sliceDoc(from, to) !== text) {
      dialog.close();
      toast(t("文件已經改過了，請重新選取再合併。"));
      return;
    }
    view.dispatch({ changes: { from, to, insert: joined }, selection: { anchor: from, head: from + joined.length }, userEvent: "input", scrollIntoView: true });
    dialog.close();
    view.focus();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  input.select();
}
