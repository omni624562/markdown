/**
 * 工作項目的附件在 oMarker 裡修改。Excel、Word 在內建檢視裡修改（app/sheet-edit.ts、app/doc-edit.ts）；
 * 文字檔（.md、.txt、.json、.csv…）在分頁裡修改：附件清單那一列的「修改」（鉛筆），
 * 或閱讀附件時標頭的「編輯」。閱讀的分頁換成編輯（同一個位置），Ctrl+S 存回：Azure DevOps 的附件不能覆蓋，
 * 所以和 Excel、Word 附件一樣用同樣的檔名上傳成新的附件、再拿掉原本的那一個（app/attachment-sheet.ts）。
 * 原本的換行（CRLF）與 BOM 照原樣存回。編完按狀態列的「完成編輯」換回閱讀（和 Wiki 頁面一樣）。
 */
import { attachmentKind, attachmentLink } from "../attachments.ts";
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { notTextReason } from "../kinds.ts";
import { kindFromFileName } from "../../pkg/md_wasm.js";
import { saveDraft } from "../session.ts";
import { toast } from "../ui/toast.ts";
import { openAttachment, showRepoFile } from "./ado-files.ts";
import { replaceAttachment } from "./attachment-sheet.ts";
import { markSaved } from "./autosave.ts";
import { app } from "./context.ts";
import { anchorItems, closeItemsWhere, itemSlot, openNextBeside, tabOrder } from "./item-tabs.ts";
import { renderWikiBar } from "./wiki-edit.ts";

type Owner = { id: number; project: string };

/** 比對附件網址用：不分大小寫、不看 `?fileName=` 這類參數。 */
const same = (a: string, b: string) => {
  const key = (url: string) => url.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
  return key(a) === key(b);
};

/** 這個附件能不能在 oMarker 裡修改：文字檔，和在內建檢視裡修改的 Excel、Word（連著 Azure DevOps 的桌面版）。 */
export function attachmentEditable(name: string): boolean {
  return !!desktop && (attachmentKind(name) === "text" || /\.(xlsx|docx)$/i.test(name));
}

/** 開始修改附件（`href` 是附件的連結，`owner` 是它所在的工作項目）；已經在修改就切換過去。 */
export async function editAttachment(owner: Owner, href: string): Promise<void> {
  const base = app.ado?.account?.url;
  const link = desktop && base ? attachmentLink(href, base) : null;
  if (!link) return;
  // Excel、Word：開內建的檢視修改（Excel 一開就能改，Word 直接進入「修改文字」）。
  if (/\.(xlsx|docx)$/i.test(link.name)) return void openAttachment(href, owner, true);
  const open = app.docs.find((d) => d.attachment && same(d.attachment.url, link.url));
  if (open) return app.activate(open);
  const raw = await desktop!.adoAttachmentText(link.url);
  const bad = notTextReason(raw);
  if (bad) throw new Error(t("{name}：{note}", { name: link.name, note: bad }));
  const bom = raw.startsWith("\uFEFF");
  const crlf = raw.includes("\r\n");
  // 編輯器一律用 \n 換行，先統一，免得一開就顯示成有變更；存回時換回原本的換行。
  const content = (bom ? raw.slice(1) : raw).replace(/\r\n?/g, "\n");
  // 閱讀這個附件的分頁換成編輯（位置不變）。
  const key = `file:${link.url}`;
  const slot = itemSlot(key);
  closeItemsWhere((k) => k === key);
  const doc = app.makeDoc({
    name: link.name,
    kind: kindFromFileName(link.name),
    baseline: app.hash(content),
    attachment: { workItem: owner.id, project: owner.project, url: link.url, name: link.name, crlf, bom },
  });
  saveDraft(doc.id, content);
  app.addTab(doc, slot ? slot.after : undefined);
  if (slot) anchorItems(slot.right, doc.id);
  toast(t("按 Ctrl+S 存回工作項目 {id} 的附件（換掉原本的附件），編完按狀態列的「完成編輯」換回閱讀。", { id: owner.id }), { duration: 8000 });
}

/** 把目前分頁的內容存回附件（main.ts 的存檔）。 */
export async function saveAttachmentDoc(text: string): Promise<void> {
  const doc = app.active;
  const a = doc.attachment!;
  const body = (a.bom ? "\uFEFF" : "") + (a.crlf ? text.replace(/\n/g, "\r\n") : text);
  const next = await replaceAttachment({ id: a.workItem, project: a.project }, a.url, a.name, new TextEncoder().encode(body));
  if (next === null) return;
  doc.attachment = { ...a, url: next };
  markSaved(doc, text);
  app.persistSession();
  app.renderTabs();
  toast(t("已存回附件「{name}」", { name: a.name }), { tone: "success" });
}

/** 結束修改：關掉編輯的分頁（還沒存的修改先問），在同一個位置換回閱讀這個附件。 */
export async function finishAttachmentEdit(): Promise<void> {
  const doc = app.active;
  const a = doc.attachment;
  if (!a) return;
  const order = tabOrder();
  const left = order[order.indexOf(doc.id) - 1] ?? null;
  await app.closeTab(doc.id);
  if (app.docs.includes(doc)) return;
  openNextBeside(left && left !== doc.id ? left : null);
  try {
    await showRepoFile({ kind: "attachment", url: a.url, name: a.name }, { id: a.workItem, project: a.project });
  } finally {
    openNextBeside(undefined);
  }
  renderWikiBar();
}
