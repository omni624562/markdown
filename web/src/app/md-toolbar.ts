/**
 * 工作項目編輯框（說明、驗收條件、重現步驟、留言、草稿內容）上方的工具列：粗體、斜體、刪除線、清單、縮排、
 * 程式碼、連結、插入圖片、表格、@ 提及、# 連結工作項目，右邊「編輯／預覽」切換。只放存回去不會遺失的格式。
 * 快捷鍵和改文件時一樣：Ctrl+B 粗體、Ctrl+I 斜體、Ctrl+K 連結。
 */
import { formatKeys } from "../commands.ts";
import { t } from "../i18n.ts";
import {
  type TextEdit,
  type WorkItemLink,
  indentLines,
  insertLink,
  insertTable,
  insertTrigger,
  linkHashes,
  toggleCode,
  toggleInline,
  toggleList,
} from "../md-edit.ts";
import { Preview } from "../preview.ts";
import { icon } from "../ui/icons.ts";
import { app } from "./context.ts";
import { insertImages } from "./work-item-attach.ts";
import { workItemChipsPlugin } from "./work-item-chips.ts";

export interface MarkdownToolsOptions {
  /** 圖片上傳到哪個專案。 */
  project: () => string;
  /** 有「編輯／預覽」切換（草稿分頁本身就能切換成排好的樣子，不用）。 */
  preview?: boolean;
  /** 連到的工作項目（預覽時 `#編號` 顯示成連結）。 */
  links?: () => WorkItemLink[];
}

/** 把算好的結果放回編輯框：只換掉改到的那一段（瀏覽器的復原 Ctrl+Z 還能用）。 */
export function applyEdit(textarea: HTMLTextAreaElement, e: TextEdit): void {
  const old = textarea.value;
  let p = 0;
  while (p < old.length && p < e.text.length && old[p] === e.text[p]) p++;
  let s = 0;
  while (s < old.length - p && s < e.text.length - p && old[old.length - 1 - s] === e.text[e.text.length - 1 - s]) s++;
  textarea.focus();
  textarea.setSelectionRange(p, old.length - s);
  const middle = e.text.slice(p, e.text.length - s);
  // execCommand 才會進到復原的紀錄；不支援時直接換。
  const ok = middle ? document.execCommand("insertText", false, middle) : document.execCommand("delete");
  if (!ok || textarea.value !== e.text) {
    textarea.value = e.text;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }
  textarea.setSelectionRange(e.start, e.end);
}

interface Tool {
  id: string;
  icon: string;
  label: string;
  keys?: string;
  run(textarea: HTMLTextAreaElement): TextEdit | null;
}

const sel = (ta: HTMLTextAreaElement): [string, number, number] => [ta.value, ta.selectionStart, ta.selectionEnd];

function tools(): Tool[][] {
  return [
    [
      { id: "bold", icon: "bold", label: t("粗體"), keys: "Mod-b", run: (ta) => toggleInline(...sel(ta), "**", t("粗體文字")) },
      { id: "italic", icon: "italic", label: t("斜體"), keys: "Mod-i", run: (ta) => toggleInline(...sel(ta), "*", t("斜體文字")) },
      { id: "strike", icon: "strikethrough", label: t("刪除線"), run: (ta) => toggleInline(...sel(ta), "~~", t("刪除的文字")) },
    ],
    [
      { id: "ul", icon: "list", label: t("項目清單"), run: (ta) => toggleList(...sel(ta), "ul") },
      { id: "ol", icon: "list-ordered", label: t("編號清單"), run: (ta) => toggleList(...sel(ta), "ol") },
      { id: "outdent", icon: "list-indent-decrease", label: t("減少縮排"), run: (ta) => indentLines(...sel(ta), -1) },
      { id: "indent", icon: "list-indent-increase", label: t("增加縮排"), run: (ta) => indentLines(...sel(ta), 1) },
    ],
    [
      { id: "code", icon: "code", label: t("程式碼"), run: (ta) => toggleCode(...sel(ta), t("程式碼")) },
      { id: "link", icon: "link", label: t("連結"), keys: "Mod-k", run: (ta) => insertLink(...sel(ta), { text: t("連結文字"), url: t("網址") }) },
      { id: "image", icon: "image", label: t("插入圖片…"), run: () => null },
      { id: "table", icon: "table", label: t("表格"), run: (ta) => insertTable(...sel(ta), (n) => t("欄位 {n}", { n })) },
    ],
    [
      { id: "mention", icon: "at-sign", label: t("提及同事（@）"), run: (ta) => insertTrigger(...sel(ta), "@") },
      { id: "hash", icon: "hash", label: t("連結工作項目（#）"), run: (ta) => insertTrigger(...sel(ta), "#") },
    ],
  ];
}

/**
 * 把編輯框包進有工具列的框裡，回傳整個框（放到原本編輯框的位置）。
 * @ 與 # 的清單（mentionPicker、hashPicker）要另外接上；這裡的按鈕只是插入 `@`、`#` 打開清單。
 */
export function markdownTools(textarea: HTMLTextAreaElement, opts: MarkdownToolsOptions): HTMLElement {
  const box = document.createElement("div");
  box.className = "md-edit";
  textarea.classList.add("md-edit-text");
  const bar = document.createElement("div");
  bar.className = "md-toolbar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", t("格式"));
  const file = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", multiple: true, hidden: true });
  file.addEventListener("change", () => {
    const files = [...(file.files ?? [])];
    file.value = "";
    insertImages(textarea, opts.project(), files);
  });
  const buttons: HTMLButtonElement[] = [];
  const byKey = new Map<string, Tool>();
  for (const [i, group] of tools().entries()) {
    if (i) bar.append(Object.assign(document.createElement("span"), { className: "md-toolbar-sep" }));
    for (const tool of group) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "md-tool";
      b.dataset.tool = tool.id;
      const tip = tool.keys ? t("{label}（{keys}）", { label: tool.label, keys: formatKeys(tool.keys) }) : tool.label;
      b.title = tip;
      b.setAttribute("aria-label", tip);
      b.append(icon(tool.icon));
      // 按下去時焦點、選取範圍留在編輯框。
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        if (tool.id === "image") return file.click();
        const edit = tool.run(textarea);
        if (edit) applyEdit(textarea, edit);
      });
      buttons.push(b);
      if (tool.keys) byKey.set(tool.keys.slice(-1).toLowerCase(), tool);
      bar.append(b);
    }
  }
  bar.append(file);
  textarea.addEventListener("keydown", (e) => {
    if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    const tool = byKey.get(e.key.toLowerCase());
    if (!tool) return;
    e.preventDefault();
    e.stopPropagation();
    const edit = tool.run(textarea);
    if (edit) applyEdit(textarea, edit);
  });

  const parent = textarea.parentNode;
  const next = textarea.nextSibling;
  box.append(bar, textarea);
  if (parent) parent.insertBefore(box, next);
  if (!opts.preview) return box;

  // 編輯／預覽：預覽畫成存回去的樣子（工作項目連結有狀態標籤、伺服器上的圖片讀得到）。
  const seg = document.createElement("div");
  seg.className = "md-edit-mode";
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", t("編輯或預覽"));
  const modeButton = (label: string, on: boolean) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    b.setAttribute("aria-pressed", String(on));
    return b;
  };
  const editBtn = modeButton(t("編輯"), true);
  const previewBtn = modeButton(t("預覽"), false);
  seg.append(editBtn, previewBtn);
  bar.append(Object.assign(document.createElement("span"), { className: "md-toolbar-gap" }), seg);
  const view = document.createElement("div");
  view.className = "md-edit-preview";
  view.hidden = true;
  box.append(view);
  let preview: Preview | null = null;
  const setMode = (previewing: boolean) => {
    editBtn.setAttribute("aria-pressed", String(!previewing));
    previewBtn.setAttribute("aria-pressed", String(previewing));
    for (const b of buttons) b.disabled = previewing;
    box.classList.toggle("previewing", previewing);
    if (previewing) {
      view.style.minHeight = `${textarea.offsetHeight}px`;
      preview ??= new Preview(view, [workItemChipsPlugin, app.adoImagesPlugin]);
      const text = textarea.value.trim();
      if (text) preview.update(linkHashes(text, opts.links?.() ?? []), "markdown");
      else view.replaceChildren(Object.assign(document.createElement("p"), { className: "md-edit-empty", textContent: t("還沒有內容") }));
      // 文字改過、下次再畫：清空之後 Preview 會整個重建。
      if (!text) preview = null;
    }
    view.hidden = !previewing;
    textarea.hidden = previewing;
    (previewing ? previewBtn : textarea).focus();
  };
  editBtn.addEventListener("click", () => setMode(false));
  previewBtn.addEventListener("click", () => setMode(true));
  // 預覽時按 Esc 或開始打字：回到編輯（Esc 不要直接取消整個修改）。
  view.tabIndex = -1;
  box.addEventListener("keydown", (e) => {
    if (!box.classList.contains("previewing") || e.target === textarea) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setMode(false);
    }
  });
  return box;
}
