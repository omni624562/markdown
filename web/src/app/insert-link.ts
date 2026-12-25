/**
 * 從 Wiki 頁面、工作項目等檢視「插入連結到目前的文件」：連結插進後面那份文件的游標位置。
 * 檢視蓋著文件、看不到插到哪裡，所以用通知寫出插進了哪一份文件，並可以直接過去看。
 */
import { t } from "../i18n.ts";
import { toast } from "../ui/toast.ts";
import { app } from "./context.ts";
import { docName } from "./doc-names.ts";
import { hideItem } from "./item-tabs.ts";

/** `label`：連結指到什麼（頁面名稱、「#編號」）。 */
export function insertLinkIntoDoc(text: string, label: string): void {
  const view = app.editor.view;
  const { from, to, empty } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  // 游標在標題那一行的最前面（文件還沒點過時就是第一行）：直接插會變成「[連結](…)# 標題」，把標題弄壞；改放在標題下面自成一段。
  const heading = empty && from === line.from && /^#{1,6}\s/.test(line.text);
  const change = heading ? { from: line.to, to: line.to, insert: `\n\n${text}` } : { from, to, insert: text };
  view.dispatch({
    changes: change,
    selection: { anchor: change.from + change.insert.length },
    userEvent: "input.paste",
    scrollIntoView: true,
  });
  toast(t("已把「{label}」的連結插入「{doc}」", { label, doc: docName(app.active) }), {
    action: {
      label: t("去看看"),
      run: () => {
        hideItem();
        view.focus();
      },
    },
  });
}
