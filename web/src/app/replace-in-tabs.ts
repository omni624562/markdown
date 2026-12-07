/**
 * 尋找列的「在所有分頁全部取代…」：開著的每一個文件分頁都照目前的搜尋條件全部取代（和 Notepad++ 的
 * Replace All in All Opened Documents 一樣）。先問一次（幾個分頁、共幾處），取代之後每個分頁都可以復原。
 *
 * - 畫面上的分頁（含並排的另一邊）直接在編輯器裡改；其他分頁改保存的狀態（含復原紀錄），沒有狀態的改草稿。
 * - 內容還沒讀進來的分頁（草稿被清掉、等著從檔案讀）、唯讀的分頁不改，結果裡說有幾個沒改。
 * - 改了之後分頁標成有未存檔的變更，照平常的方式存檔（不直接寫進檔案）。
 */
import type { SearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { t } from "../i18n.ts";
import type { Doc } from "../main.ts";
import { loadDraft, saveDraft } from "../session.ts";
import { choose } from "../ui/choice.ts";
import { replaceChanges, setReplaceInTabs } from "../ui/find-panel.ts";
import { toast } from "../ui/toast.ts";
import { app } from "./context.ts";

type Change = { from: number; to: number; insert: string };

interface Target {
  doc: Doc;
  /** 畫面上顯示這個分頁的編輯器；不在畫面上是 null。 */
  view: EditorView | null;
  state: EditorState;
  changes: Change[];
}

const USER_EVENT = "input.replace.all";

function shownIn(doc: Doc): EditorView | null {
  const panes = app.paneDocs;
  if (panes.main === doc) return app.paneEditor("main")?.view ?? null;
  if (panes.side === doc) return app.paneEditor("side")?.view ?? null;
  return null;
}

/** 每個分頁要改的地方；內容還沒讀進來、唯讀的算「沒改」。 */
function plan(query: SearchQuery): { targets: Target[]; skipped: number } {
  const targets: Target[] = [];
  let skipped = 0;
  for (const doc of app.docs) {
    const view = shownIn(doc);
    const state = view?.state ?? doc.state ?? (doc.unloaded ? null : EditorState.create({ doc: loadDraft(doc.id) ?? "" }));
    if (!state) {
      skipped++;
      continue;
    }
    const changes = replaceChanges(state, query);
    if (!changes.length) continue;
    if (state.readOnly) {
      skipped++;
      continue;
    }
    targets.push({ doc, view, state, changes });
  }
  return { targets, skipped };
}

function apply({ doc, view, state, changes }: Target): void {
  if (view) {
    view.dispatch({ changes, userEvent: USER_EVENT });
    return;
  }
  const next = state.update({ changes, userEvent: USER_EVENT }).state;
  const text = next.doc.toString();
  // 有保存的狀態就換掉（復原紀錄跟著留下）；沒有的只有草稿，切換過去時從草稿讀。
  if (doc.state) doc.state = next;
  saveDraft(doc.id, text);
  doc.dirty = app.hash(text) !== doc.baseline;
}

async function replaceInTabs(_view: EditorView, query: SearchQuery): Promise<void> {
  if (!query.search) {
    toast(t("先輸入要找的文字"));
    return;
  }
  if (!query.valid) {
    toast(t("搜尋的格式錯誤"));
    return;
  }
  const { targets, skipped } = plan(query);
  const notes = skipped ? t("有 {n} 個分頁還沒讀進內容或是唯讀的，不會取代。", { n: skipped }) : "";
  if (!targets.length) {
    toast([t("所有分頁都沒有找到「{text}」", { text: query.search }), notes].filter(Boolean).join(" "));
    return;
  }
  const total = targets.reduce((n, x) => n + x.changes.length, 0);
  const names = targets.map((x) => t("{name}（{n} 處）", { name: x.doc.name, n: x.changes.length })).join("\n");
  const ok = await choose(
    t("在所有分頁全部取代"),
    [t("在 {docs} 個分頁共取代 {n} 處：", { docs: targets.length, n: total }), notes].filter(Boolean).join(" "),
    [
      { id: "ok", label: t("全部取代"), primary: true },
      { id: "cancel", label: t("取消") },
    ],
    { code: names },
  );
  if (ok !== "ok") return;
  // 問的時候內容可能又改了：重新算一次再改。
  const again = plan(query).targets;
  for (const x of again) apply(x);
  app.renderTabs();
  app.persistSession();
  const done = again.reduce((n, x) => n + x.changes.length, 0);
  toast(t("已在 {docs} 個分頁取代 {n} 處（每個分頁都可以復原）", { docs: again.length, n: done }));
}

export function initReplaceInTabs(): void {
  setReplaceInTabs((view, query) => void replaceInTabs(view, query));
}
