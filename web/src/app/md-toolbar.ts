/**
 * 工作項目編輯框（說明、驗收條件、重現步驟、留言、草稿內容）上方的工具列：粗體、斜體、刪除線、清單、縮排、
 * 程式碼、連結、插入圖片、表格、@ 提及、# 連結工作項目。只放存回去不會遺失的格式。
 * 編輯框本身就是即時預覽（app/md-field.ts），不用另外切換預覽。
 * 快捷鍵和改文件時一樣：Ctrl+B 粗體、Ctrl+I 斜體、Ctrl+K 連結。
 */
import { formatKeys } from "../commands.ts";
import { t } from "../i18n.ts";
import {
  type TextEdit,
  indentLines,
  insertLink,
  insertTable,
  insertTrigger,
  toggleCode,
  toggleInline,
  toggleList,
} from "../md-edit.ts";
import { icon } from "../ui/icons.ts";
import type { TextField } from "./md-field.ts";
import { insertImages, pasteImagesInto } from "./work-item-attach.ts";

export interface MarkdownToolsOptions {
  /** 圖片上傳到哪個專案。 */
  project: () => string;
}

/** 把算好的結果放回編輯框：只換掉改到的那一段（Ctrl+Z 可以復原）。 */
export function applyEdit(field: TextField, e: TextEdit): void {
  const old = field.value;
  let p = 0;
  while (p < old.length && p < e.text.length && old[p] === e.text[p]) p++;
  let s = 0;
  while (s < old.length - p && s < e.text.length - p && old[old.length - 1 - s] === e.text[e.text.length - 1 - s]) s++;
  field.focus();
  field.replace(p, old.length - s, e.text.slice(p, e.text.length - s), e.start, e.end);
}

interface Tool {
  id: string;
  icon: string;
  label: string;
  keys?: string;
  run(textarea: TextField): TextEdit | null;
}

const sel = (ta: TextField): [string, number, number] => [ta.value, ta.selectionStart, ta.selectionEnd];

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
 * 貼上的圖片會上傳成附件，和「插入圖片…」一樣。@ 與 # 的清單（mentionPicker、hashPicker）要另外接上；這裡的按鈕只是插入 `@`、`#` 打開清單。
 */
export function markdownTools(textarea: TextField, opts: MarkdownToolsOptions): HTMLElement {
  const box = document.createElement("div");
  box.className = "md-edit";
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
  pasteImagesInto(textarea, opts.project);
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
  return box;
}
