/**
 * 從電腦把檔案、資料夾拖進檔案樹：本機的專案是複製進去（放在資料夾上就進那個資料夾，放在檔案上是它所在的資料夾，
 * 放在空白處是專案的最上層），同名時加編號、不覆寫；遠端資料夾是上傳。
 * 複製由原生端做（它才問得到原本的路徑，見 app/file-drop.ts 的 `handOver`），大檔案、資料夾都不用經過網頁。
 */
import { desktop, isRemote } from "../desktop.ts";
import { t } from "../i18n.ts";
import { busy, toast } from "../ui/toast.ts";
import { app } from "./context.ts";
import { handOver } from "./file-drop.ts";
import { uploadFiles } from "./workspace-ui.ts";

const baseName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function dropIntoTree(dir: string, files: File[]): Promise<void> {
  if (!desktop || !app.fileTree || !files.length) return;
  if (isRemote(dir)) return uploadFiles(dir, files);
  // 檔案物件要在放開的當下交給原生端。
  const id = handOver(files);
  if (!id) {
    toast(t("這個平台不能把檔案拖進專案（拿不到檔案的位置）。"), { tone: "error" });
    return;
  }
  const progress = busy(t("複製中…（{n} 個項目）", { n: files.length }));
  const copied: string[] = [];
  const failed: string[] = [];
  try {
    for (let i = 0; i < files.length; i++) {
      try {
        const to = await desktop.droppedCopy(id, i, dir);
        if (to) copied.push(baseName(to));
        else failed.push(t("拿不到「{name}」的位置", { name: files[i].name }));
      } catch (e) {
        failed.push(message(e));
      }
    }
  } finally {
    progress.dismiss();
    app.fileListCache = null;
    await app.fileTree.refresh([dir]);
  }
  const where = dir === app.workspaceRoot?.path ? app.workspaceRoot.name : baseName(dir);
  // 放進收合的資料夾時結果看不到，同名時名稱也加了編號：說清楚放到哪裡、叫什麼。
  if (copied.length) {
    toast(
      copied.length === 1
        ? t("已把「{name}」複製到「{where}」", { name: copied[0], where })
        : t("已複製 {n} 個項目到「{where}」", { n: copied.length, where }),
    );
  }
  if (failed.length) {
    const why = failed[0];
    toast(failed.length === 1 ? t("沒有複製：{why}", { why }) : t("{n} 個項目沒有複製：{why}", { n: failed.length, why }), { tone: "error", duration: 15000 });
  }
}
