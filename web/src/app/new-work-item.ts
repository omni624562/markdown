/**
 * 建立工作項目、格式工具列、剪貼簿操作。
 */
import { t } from "../i18n.ts";
import type { DocKind } from "../kinds.ts";
import { toast } from "../ui/toast.ts";
import { draftFromSelection } from "../workitem-create.ts";
import { imageFiles, insertImages } from "./image-paste.ts";
import { app } from "./context.ts";
import { commandButton, headingMenu, insertMenu, separator } from "./activity-bar.ts";
import { reportError } from "./git-actions.ts";
import { openWorkItemDraft } from "./work-item-draft.ts";

/** 用選取的文字建立工作項目，建立後在那一行後面補上 `[#編號](網址)`。 */
export function createWorkItemFromSelection(): void {
  const view = app.editor.view;
  const sel = view.state.selection.main;
  if (sel.empty) {
    openWorkItemDraft();
    return;
  }
  const doc = app.active;
  const text = view.state.sliceDoc(sel.from, sel.to);
  const draft = draftFromSelection(text);
  // 標題那一行（選取範圍裡第一個有字的行）。
  const offset = text.search(/\S/);
  const lineText = view.state.doc.lineAt(sel.from + Math.max(offset, 0)).text;
  openWorkItemDraft(draft, (w) => {
    if (app.active !== doc) return;
    const state = app.editor.view.state;
    // 文件在這段時間改過：找回那一行；找不到就放在游標處。
    let line = null as ReturnType<typeof state.doc.line> | null;
    for (let i = 1; i <= state.doc.lines; i++) {
      if (state.doc.line(i).text === lineText) {
        line = state.doc.line(i);
        break;
      }
    }
    const link = ` [#${w.id}](${w.webUrl})`;
    const at = line ? line.to : state.selection.main.head;
    app.editor.view.dispatch({ changes: { from: at, insert: link }, userEvent: "input" });
  });
}

/** 選取範圍的文字（多重選取用換行連接）。 */
export function selectedText(): string {
  const state = app.editor.view.state;
  return state.selection.ranges
    .filter((r) => !r.empty)
    .map((r) => state.sliceDoc(r.from, r.to))
    .join("\n");
}

export async function copySelection(cut: boolean): Promise<void> {
  const text = selectedText();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast(t("無法寫入剪貼簿，請按 Ctrl+{key}。", { key: cut ? "X" : "C" }));
    return;
  }
  if (cut) app.editor.view.dispatch(app.editor.view.state.replaceSelection(""), { userEvent: "delete.cut" });
  app.editor.view.focus();
}

/**
 * 從選單貼上：讀取剪貼簿後當成一般的貼上事件交給編輯器，所以智慧貼上（HTML 轉 Markdown）照樣有效。
 * 瀏覽器不允許讀取剪貼簿時，請使用者改按 Ctrl+V。
 */
export async function pasteFromClipboard(plain: boolean): Promise<void> {
  const data = new DataTransfer();
  try {
    if (!plain && navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) {
        for (const type of item.types) {
          if (type === "text/plain" || type === "text/html") data.setData(type, await (await item.getType(type)).text());
        }
      }
    }
    if (!data.getData("text/plain")) data.setData("text/plain", await navigator.clipboard.readText());
  } catch {
    toast(t("無法從選單讀取剪貼簿，請按 {keys} 貼上。", { keys: plain ? "Ctrl+Shift+V" : "Ctrl+V" }));
    return;
  }
  if (plain) app.plainPasteUntil = Date.now() + 1000;
  app.editor.view.focus();
  app.editor.view.contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}

export const imageInput = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", multiple: true, hidden: true });

/**
 * 格式工具列依文件類型切換：Markdown 顯示常用格式（標題與插入收在下拉選單裡），
 * JSON 顯示格式化，純文字不顯示。可以在設定或指令面板中整個隱藏。
 */
export function buildFormatBar(): void {
  const groups: (string | HTMLElement)[][] =
    app.cur.kind === "markdown"
      ? [[headingMenu], ["bold", "italic", "strike", "code", "link"], ["bullet", "ordered", "task", "quote"], [insertMenu]]
      : app.cur.kind === "json"
        ? [["format-json"]]
        : [];
  // Markdown 的固定工具列預設不顯示（選取時才浮出）；JSON 的「格式化」只有一個按鈕，一直顯示。
  app.formatBar.hidden = groups.length === 0 || (app.cur.kind === "markdown" && !app.settings.value.fixedToolbar);
  app.formatBar.replaceChildren(
    ...groups.flatMap((items, gi) => {
      const buttons = items.map((item) => (typeof item === "string" ? commandButton(item, app.cur.kind === "json") : item));
      return gi === 0 ? buttons : [separator("format-sep"), ...buttons];
    }),
  );
}

export function initNewWorkItem(): void {
  document.body.append(imageInput);
  imageInput.addEventListener("change", () => {
    const files = imageFiles(imageInput.files);
    imageInput.value = "";
    if (files.length) void insertImages(files).catch(reportError);
  });
  // 工具列的方向鍵導覽（WAI-ARIA toolbar 模式）。
  app.formatBar.addEventListener("keydown", (e) => {
    const items = [...app.formatBar.querySelectorAll<HTMLElement>("button")];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowRight") items[(i + 1) % items.length]?.focus();
    else if (e.key === "ArrowLeft") items[(i - 1 + items.length) % items.length]?.focus();
    else return;
    e.preventDefault();
  });
  app.kindSelect.addEventListener("change", () => app.setKind(app.kindSelect.value as DocKind));
}
