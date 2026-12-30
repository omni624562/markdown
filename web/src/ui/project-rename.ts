/**
 * 「重新命名專案…」：改專案在 oMarker 裡的顯示名稱；勾選「同時把資料夾改名」時，磁碟上的資料夾也改成這個名稱
 * （留在原本的上層資料夾裡）。資料夾改名後，專案的顏色、群組、釘選、記住的分頁、檔案樹展開狀態與檔案的歷史都跟著新路徑；
 * 目前開著的專案會先關閉、改完再開回來。
 */
import { type Desktop, displayPath, type Project } from "../desktop.ts";
import { t } from "../i18n.ts";
import { moveProjectSession } from "../session.ts";
import { folderName } from "./project-ui.ts";

export interface RenameHooks {
  /** 這個專案是不是目前開著的。 */
  here: boolean;
  /** 關閉目前的專案，等它存好分頁。 */
  closeAndWait(): Promise<void>;
  /** 開啟專案。 */
  open(path: string): Promise<void>;
  /** 改好了（重新整理清單、側邊欄與狀態列）。 */
  done(): Promise<void>;
}

/** 資料夾改名後的路徑（只換最後一段，分隔字元照原本的）。 */
export function renamedFolder(path: string, name: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return trimmed.slice(0, cut + 1) + name;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function renameProject(d: Desktop, p: Project, hooks: RenameHooks): void {
  const folder = folderName(p.path);
  const dialog = document.createElement("dialog");
  dialog.className = "choice project-edit project-rename";
  dialog.setAttribute("aria-labelledby", "pr-title");
  const tr = {
    title: t("重新命名專案"),
    name: t("名稱"),
    folder: t("同時把資料夾改名"),
    cancel: t("取消"),
    save: t("重新命名"),
  };
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="pr-title">${tr.title}</h2>
      <label>${tr.name}<input name="name" maxlength="80" spellcheck="false" autocomplete="off" /></label>
      <label class="pe-check"><input type="checkbox" name="folder" /> ${tr.folder}</label>
      <p class="pe-path pr-note"></p>
      <p class="dav-error" role="alert" hidden></p>
      <div class="choice-actions">
        <span class="pe-spacer"></span>
        <button type="button" class="btn" value="cancel">${tr.cancel}</button>
        <button type="submit" class="btn btn-primary">${tr.save}</button>
      </div>
    </form>`;
  const q = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  const name = q<HTMLInputElement>("input[name=name]");
  const withFolder = q<HTMLInputElement>("input[name=folder]");
  const note = q(".pr-note");
  const error = q(".dav-error");
  const submit = q<HTMLButtonElement>("button[type=submit]");
  name.value = p.label;
  const update = () => {
    const value = name.value.trim();
    error.hidden = true;
    if (withFolder.checked) {
      const lines = [t("資料夾會改成 {path}", { path: displayPath(renamedFolder(p.path, value || folder)) })];
      if (hooks.here) lines.push(t("這是目前開著的專案，會先關閉，改好再開回來。"));
      lines.push(t("其他程式（捷徑、終端機、VS Code）記著的舊路徑要自己更新。"));
      note.textContent = lines.join("\n");
      submit.disabled = !value || (value === folder && value === p.label);
    } else {
      note.textContent = t("只改 oMarker 裡顯示的名稱，資料夾還是 {path}", { path: displayPath(p.path) });
      submit.disabled = !value || value === p.label;
    }
  };
  name.addEventListener("input", update);
  withFolder.addEventListener("change", update);
  update();
  q("[value=cancel]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  q("form").addEventListener("submit", (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const value = name.value.trim();
    const keep = { color: p.color, group: p.group, pinned: p.pinned };
    submit.disabled = true;
    void (async () => {
      let closed = false;
      try {
        if (!withFolder.checked) {
          await d.projectUpdate(p.path, { ...keep, name: value });
        } else {
          let path = p.path;
          if (value !== folder) {
            if (hooks.here) {
              await hooks.closeAndWait();
              closed = true;
            }
            path = (await d.projectRenameFolder(p.path, value)).path;
            moveProjectSession(p.path, path);
          }
          // 資料夾就叫這個名稱了：不另外記顯示名稱。
          await d.projectUpdate(path, { ...keep, name: null });
          if (closed) await hooks.open(path);
          closed = false;
        }
        dialog.close();
      } catch (err) {
        error.textContent = message(err);
        error.hidden = false;
        submit.disabled = false;
        // 已經關掉了卻沒改成：開回原本的專案。
        if (closed) await hooks.open(p.path).catch(() => {});
      }
      await hooks.done();
    })();
  });
  document.body.append(dialog);
  dialog.showModal();
  name.focus();
  name.select();
}
