/**
 * 在檢視分頁裡開很大的 PDF、Office 文件（本機或網路磁碟上的）：原本整個檔案讀完才有畫面，網路磁碟上的大檔案
 * 要等很久、看起來像當掉。這裡在開分頁之前先問原生端檔案多大（`view_prepare`，只看一次檔案資訊）：
 *
 * - 小檔案（原生端的門檻是 8 MB）：照舊直接開。
 * - 這次執行期間複製過、來源沒改過：直接用那一份暫存檔。
 * - 其他：原生端分段複製到本機的暫存資料夾（`view_copy`），這裡顯示進度，可以取消或改用預設的程式開啟；
 *   {@link ASK_FROM} 以上先問要不要在這裡開。複製好之後分頁讀那一份（很快）。
 */
import { desktop } from "../desktop.ts";
import { fileSize } from "../folder-list.ts";
import { t } from "../i18n.ts";
import { viewedFile } from "../item-tabs.ts";
import { basename } from "../paths.ts";
import { choose } from "../ui/choice.ts";
import { progressToast, toast } from "../ui/toast.ts";
import { reportError } from "./git-actions.ts";
import { itemTabs } from "./item-tabs.ts";

/** 多大的檔案先問要不要在 oMarker 裡開。 */
export const ASK_FROM = 50 * 1024 * 1024;

/** 進行中的準備（問大小、詢問、複製）：同一個檔案同時只做一次。 */
const pending = new Map<string, Promise<string | null>>();
/** 這次複製過的檔案：原本的路徑 → 暫存檔。 */
const copies = new Map<string, string>();
/** 進行中的複製：編號 → 收進度的函式。 */
const watchers = new Map<string, (fraction: number) => void>();
let listening: Promise<unknown> | null = null;
let seq = 0;

/**
 * 要在分頁裡檢視 `path`（PDF、Office 文件）：回傳分頁實際要讀的路徑：原本的路徑（直接開），或複製到本機的暫存檔。
 * 回傳 null 是不開分頁了：使用者取消、改用預設的程式開啟，或讀取失敗（已經說明原因）。
 */
export function localForViewing(path: string): Promise<string | null> {
  let job = pending.get(path);
  if (!job) {
    job = prepare(path).finally(() => pending.delete(path));
    pending.set(path, job);
  }
  return job;
}

async function prepare(path: string): Promise<string | null> {
  const d = desktop!;
  // 問不到（例如檔案不見了）：照原本的方式開，由檢視分頁顯示原本的錯誤。
  const info = await d.viewPrepare(path).catch(() => null);
  if (!info) return path;
  if (info.local) {
    copies.set(path, info.local);
    return info.local;
  }
  if (!info.copy) return path;
  const name = basename(path);
  const size = fileSize(info.size);
  if (info.size >= ASK_FROM) {
    const choice = await choose(
      t("要在 oMarker 裡開啟「{name}」嗎？", { name }),
      t("這個檔案有 {size}，要先整個讀進來才能顯示，可能要等一陣子（看得到進度，可以取消）。也可以改用預設的程式開啟。", { size }),
      [
        { id: "here", label: t("在這裡開啟"), primary: true },
        { id: "external", label: t("用預設的程式開啟") },
        { id: "cancel", label: t("取消") },
      ],
    );
    if (choice === "external") await d.openWithDefault(path);
    if (choice !== "here") return null;
  }
  return copy(path, name, size);
}

/** 還開著分頁的暫存檔（原生端清理舊的暫存檔時不刪）。 */
function shownCopies(): string[] {
  const open = new Set(itemTabs.map((tab) => viewedFile(tab.key)));
  return [...copies].filter(([path]) => open.has(path)).map(([, local]) => local);
}

async function copy(path: string, name: string, size: string): Promise<string | null> {
  const d = desktop!;
  const id = `view-${Date.now().toString(36)}-${++seq}`;
  let stop = () => {};
  /** 使用者按了取消（或改用預設的程式開啟）：不等原生端停下來，馬上結束。 */
  const stopped = new Promise<null>((resolve) => {
    stop = () => {
      resolve(null);
      void d.viewCancel(id).catch(() => {});
    };
  });
  const note = progressToast(t("正在讀取「{name}」（{size}）…", { name, size }), [
    {
      label: t("改用預設的程式開啟"),
      run: () => {
        stop();
        void d.openWithDefault(path).catch(reportError);
      },
    },
    { label: t("取消"), run: stop },
  ]);
  note.set(0);
  watchers.set(id, (fraction) => note.set(fraction));
  try {
    listening ??= d.onViewCopyProgress((p) => watchers.get(p.id)?.(p.total > 0 ? p.done / p.total : 1));
    await listening;
    const work = d.viewCopy(path, id, shownCopies());
    // 取消之後原生端回報「已取消」：已經不等它了。
    work.catch(() => {});
    const local = await Promise.race([work, stopped]);
    if (local) copies.set(path, local);
    return local;
  } catch (e) {
    toast(t("沒辦法讀取「{name}」：{error}", { name, error: e instanceof Error ? e.message : String(e) }), {
      tone: "error",
      duration: 20000,
      action: { label: t("用預設的程式開啟"), run: () => void d.openWithDefault(path).catch(reportError) },
    });
    return null;
  } finally {
    watchers.delete(id);
    note.dismiss();
  }
}
