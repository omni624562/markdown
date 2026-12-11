/**
 * 在 oMarker 的分頁裡檢視 PDF：用 Windows 內建的 PDF 檢視器（WebView2，可以搜尋、縮放、列印、翻頁），
 * 檔案由原生端的 `mdimg:` 協定提供（只提供工作區、已開啟檔案的資料夾與下載的附件，見 desktop/src/image_protocol.rs）。
 * 工具列可以插入連結到目前的文件；標頭上有「用預設的程式開啟」。
 */
import { desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { basename, folderLabel } from "../paths.ts";
import { announce } from "../ui/toast.ts";
import { app } from "./context.ts";
import { reportError } from "./git-actions.ts";
import { fileLink } from "../file-link.ts";
import { insertAtCursor } from "./image-paste.ts";
import { openItem } from "./item-tabs.ts";

export interface PdfOptions {
  /** 標頭上的位置（預設是檔案在專案裡的資料夾）。 */
  label?: string;
  /** 「用預設的程式開啟」（預設交給原生端開啟這個路徑；附件改成重新下載後開啟）。 */
  openExternally?(): Promise<void>;
  /** 可以插入相對路徑的連結（本機檔案）；附件沒有可以連的路徑。 */
  linkable?: boolean;
  /**
   * 實際讀取的本機路徑：大檔案先複製到暫存資料夾的那一份（見 app/big-file.ts）。
   * 分頁的 key、標頭上的位置、連結、「用預設的程式開啟」仍然用原本的路徑。
   */
  local?: string;
  /**
   * 壓縮檔裡的檔案（app/zip-view.ts）：只在 oMarker 裡看，不交給預設的程式。「用預設的程式開啟」換成
   * 「另存到電腦…」（`saveAs`；沒給時不顯示按鈕）。
   */
  contained?: { saveAs?(): Promise<void> };
}

function whereLabel(path: string): string {
  return folderLabel(path, app.workspaceRoot);
}

/** 在分頁裡顯示 PDF（已經開著就切過去）。 */
export function showPdf(path: string, opts: PdfOptions = {}): Promise<void> {
  const d = desktop;
  if (!d) return Promise.resolve();
  const name = basename(path);
  const openExternally = opts.openExternally ?? (() => d.openWithDefault(path));
  const saveAs = opts.contained?.saveAs;
  return openItem({
    key: `pdf:${path}`,
    origin: { kind: "pdf", icon: "file-text", text: "PDF" },
    label: opts.label ?? whereLabel(path),
    title: name,
    webUrl: "",
    fileName: `${name}.md`,
    load: () => Promise.resolve(""),
    insertLink: () => {
      if (opts.linkable === false) return;
      insertAtCursor(fileLink(path, app.cur.fileHandle?.path));
      announce(t("已插入「{name}」的連結", { name }));
    },
    // 「用預設的程式開啟」（壓縮檔裡的是「另存到電腦…」）放在標頭，和其他按鈕在一起。
    external: opts.contained
      ? saveAs
        ? { label: t("另存到電腦…"), icon: "download", run: () => void saveAs().catch(reportError) }
        : undefined
      : { label: t("用預設的程式開啟"), icon: "external-link", run: () => void openExternally().catch(reportError) },
    decorate: (body) => {
      body.classList.add("pdf-view");
      const frame = document.createElement("iframe");
      frame.className = "pdf-view-frame";
      // 給讀螢幕軟體的名稱；不用 title（滑鼠移到 PDF 上會一直跳出檔名）。
      frame.setAttribute("aria-label", name);
      frame.src = d.fileUrl(opts.local ?? path);
      body.replaceChildren(frame);
    },
  });
}
