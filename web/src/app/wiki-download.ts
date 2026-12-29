/**
 * 把 Wiki 頁面下載到電腦（Wiki 樹每一列的按鈕與右鍵選單、頁面標頭的「更多」選單、指令面板）：
 * 沒有子頁面的一頁存成一個 `.md`；有子頁面的連同底下所有頁面存成一個資料夾，內文用到的附件（圖片等）一起下載。
 * 讀取、選位置、寫檔都在原生端（desktop/src/ado/wiki_download.rs）；這裡只顯示進度與結果。
 */
import { type AdoWiki, type AdoWikiDownload, desktop, isRemote } from "../desktop.ts";
import { t } from "../i18n.ts";
import { busy, progressToast, toast, type ProgressToast } from "../ui/toast.ts";
import { pageName } from "../wiki-text.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";

/** 從 Wiki 面板拖出來的頁面（`{ wiki, path }` 的 JSON）：放到檔案樹就下載進專案。 */
export const WIKI_PAGE_DRAG_TYPE = "application/x-omarker-wiki-page";

let running = false;

/** 下載完的通知：存了幾頁、幾個附件；有讀不到的照實說。 */
export function downloadSummary(done: AdoWikiDownload): string {
  const saved =
    done.pages > 1 || done.attachments
      ? done.attachments
        ? t("已下載 {pages} 頁、{files} 個附件到「{path}」", { pages: done.pages, files: done.attachments, path: done.path })
        : t("已下載 {pages} 頁到「{path}」", { pages: done.pages, path: done.path })
      : t("已下載到「{path}」", { path: done.path });
  const counts = { pages: done.failedPages, files: done.failedAttachments };
  if (done.failedPages && done.failedAttachments) return saved + t("；有 {pages} 頁、{files} 個附件讀不到，沒有下載", counts);
  if (done.failedPages) return saved + t("；有 {pages} 頁讀不到，沒有下載", counts);
  if (done.failedAttachments) return saved + t("；有 {files} 個附件讀不到，沒有下載", counts);
  return saved;
}

/** 把 Wiki 頁面拖進檔案樹：下載到那個資料夾（有子頁面的連同底下的頁面存成一個資料夾），同名時加編號。 */
export async function dropWikiPage(dir: string, raw: string): Promise<void> {
  let dragged: { wiki?: AdoWiki; path?: unknown };
  try {
    dragged = JSON.parse(raw) as typeof dragged;
  } catch {
    return;
  }
  const { wiki, path } = dragged;
  if (!wiki || typeof wiki.id !== "string" || typeof wiki.projectId !== "string" || typeof path !== "string") return;
  if (isRemote(dir)) {
    toast(t("Wiki 頁面不能直接拖進遠端資料夾：先下載到電腦，再拖進來。"), { tone: "error" });
    return;
  }
  await downloadWikiPage(wiki, path, dir);
}

/** `into`：專案裡的資料夾（拖進檔案樹）；有給就直接放進去、不問位置，完成後檔案樹跟著更新。 */
export async function downloadWikiPage(wiki: AdoWiki, path: string, into?: string): Promise<void> {
  const d = desktop;
  if (!d) return;
  if (running) {
    toast(t("正在下載另一份，等它完成再試"));
    return;
  }
  running = true;
  const name = pageName(path);
  // 先讀 Wiki 有哪些頁面、問存在哪裡：這一段只在狀態列轉圈；選好位置、開始下載後才顯示進度（可以取消）。
  const preparing = busy(t("正在準備下載「{name}」…", { name }), { duration: 600000 });
  let progress: ProgressToast | null = null;
  let active = true;
  const stop = await d.onWikiDownloadProgress(({ done, total }) => {
    if (!active) return;
    preparing.dismiss();
    progress ??= progressToast(t("正在下載「{name}」…", { name }), [{ label: t("取消"), run: () => void d.adoWikiDownloadCancel() }]);
    if (total > 0) progress.set(done / total);
  });
  try {
    const done = await d.adoWikiDownload(wiki, path, into ?? null);
    if (!done) return;
    toast(downloadSummary(done), {
      tone: done.failedPages || done.failedAttachments ? "info" : "success",
      duration: 12000,
      action: { label: t("在檔案總管中顯示"), run: () => void d.adoWikiDownloadReveal(done.path).catch(reportError) },
    });
  } finally {
    if (into) {
      // 下載進專案：檔案樹照實際的重新列出（取消、失敗時也一樣）。
      app.fileListCache = null;
      void app.fileTree?.refresh([into]);
    }
    active = false;
    stop();
    preparing.dismiss();
    (progress as ProgressToast | null)?.dismiss();
    running = false;
  }
}
