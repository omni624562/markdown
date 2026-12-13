/**
 * 工作項目的 Excel、Word、PowerPoint 附件（.xlsx、.docx、.pptx）在內建檢視裡修改後存回：Azure DevOps 的附件不能覆蓋，所以用同樣的檔名
 * 上傳成新的附件、再拿掉原本的那一個，看起來就是換掉原本的檔案。原本的附件在開啟之後被換掉或刪除了
 * （可能是別人改的）時，先問要不要加入成新的附件。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { choose } from "../ui/choice.ts";
import { toast } from "../ui/toast.ts";
import type { SheetSaver } from "./sheet-edit.ts";

/** 比對附件網址用：不分大小寫、不看 `?fileName=` 這類參數。 */
const key = (url: string) => url.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();

/** `owner` 是附件所在的工作項目，`url`、`name` 是附件的網址與檔名。 */
export function attachmentSaver(owner: { id: number; project: string }, url: string, name: string): SheetSaver {
  // 存過一次之後，換掉的是剛上傳的那一個。
  let current = url;
  return {
    async save(bytes) {
      const d = desktop!;
      const detail = await d.adoWorkItem(owner.id);
      const still = (detail.attachments ?? []).some((a) => key(a.url) === key(current));
      if (!still) {
        const choice = await choose(
          t("「{name}」已經不在工作項目上了", { name }),
          t("開啟之後，這個附件被換掉或刪除了（可能是別人改的）。要把改好的檔案加入成新的附件嗎？"),
          [
            { id: "add", label: t("加入成新的附件") },
            { id: "cancel", label: t("取消"), primary: true },
          ],
        );
        if (choice !== "add") return false;
      }
      const progress = toast(t("正在上傳「{name}」…", { name }), { duration: 600_000 });
      try {
        const next = await d.adoAttachmentUpload(owner.project, name, bytes.slice().buffer);
        await d.adoWorkItemUpdate(owner.id, { attachments: [next], attachmentsRemove: still ? [current] : [] });
        current = next;
      } finally {
        progress.dismiss();
      }
      toast(t("已更新工作項目 {id} 的附件「{name}」", { id: owner.id, name }));
      return true;
    },
  };
}
