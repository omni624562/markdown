/**
 * 工作項目：在主要區域開啟，內容上方的欄位直接改（狀態、指派、優先順序、Sprint、標題、標籤），留言框在留言段落。
 */
import { rememberAvatars } from "../ui/avatars.ts";
import { attachmentEditable, editAttachment } from "./attachment-edit.ts";
import { type AdoWorkItem, type AdoWorkItemChange, type AdoWorkItemDetail, desktop } from "../desktop.ts";
import { t } from "../i18n.ts";
import { timeAgo } from "../history-label.ts";
import { issueFileName, stateTone, workItemMarkdown, workItemIdOf } from "../issue-doc.ts";
import type { IssueFact } from "../ui/issue-view.ts";
import { choose } from "../ui/choice.ts";
import { announce } from "../ui/toast.ts";
import { decorateAttachments, placeAttachmentTools, resumeAttachments } from "../ui/work-item-attachments.ts";
import { decorateHistory } from "../ui/work-item-history-look.ts";
import { decorateWorkItem, type SectionKind } from "../ui/work-item-look.ts";
import { decorateMarks } from "../ui/work-item-marks.ts";
import { linkWorkItemRefs } from "./work-item-refs.ts";
import * as storage from "../storage.ts";
import { isWorkItemShortcut } from "../wiki-shortcuts.ts";
import { compareLinkOf, historyMarkdown } from "../work-item-history.ts";
import { type Iteration, longFields } from "../work-item-fields.ts";
import { openAttachment, saveAttachment, showIssue } from "./ado-files.ts";
import { forgetPeeked, insertIssueLink, takePeeked } from "./ado-links.ts";
import { forgetListCopies, offlineImage, offlineRefs } from "./offline-copies.ts";
import { workItemSeen } from "./work-item-updates.ts";
import { workItemsPanel, barShortcuts, toggleWorkItemShortcut } from "./work-items-panel.ts";
import { setAttachTarget, uploadAttachments } from "./work-item-attach.ts";
import { readPlan, renderPlan } from "./work-item-plan.ts";
import { enhanceWorkItem, lazy, type Loaded, type WorkItemEditHooks } from "./work-item-edit.ts";
import { editableRelations } from "./work-item-links-edit.ts";
import { deleteWorkItem } from "./work-item-delete.ts";
import { app } from "./context.ts";
import { workItemLoaded } from "./work-item-updates.ts";
import { stateGraphLoaded } from "./state-graph-panel.ts";
import { noteWorkItemDetail } from "./viewed-work-item.ts";
import { rememberWorkItem } from "./work-item-known.ts";
import { dueChanged } from "./notifications.ts";
import { teamsEntries } from "./teams-notify.ts";
import { issueView } from "./wiki-edit.ts";
import { openWorkItemById } from "./quick-open.ts";
import { reportError } from "./git-actions.ts";
import { focused, focusOn, onFocusChange, stopFocus } from "./focus.ts";

// 開始或結束專注：工作項目標頭的「專注」按鈕跟著換。
onFocusChange(() => issueView.updateFocus());

/** 每種工作項目可以設定的狀態（同一個專案、類型只讀一次）。 */
const workItemStates = new Map<string, Loaded<string[]>>();
/** 每個專案、類型的日期欄位（讀過一次就記住）。 */
const workItemDateFields = new Map<string, Loaded<("startDate" | "finishDate" | "targetDate")[]>>();
/** 每個專案的 Sprint（只讀一次）。 */
const projectIterations = new Map<string, Loaded<Iteration[]>>();

/** 工作項目的修改：送出變更、讀到最新內容時記下來（狀態、指派、修訂版本），內容畫好之後加上修改的方式。 */
function workItemEditing(item: AdoWorkItem): {
  attach(files: File[]): Promise<boolean>;
  removeAttachment(url: string, name: string): Promise<boolean>;
  update(d: AdoWorkItemDetail): void;
  enhance(body: HTMLElement): void;
} {
  let detail: AdoWorkItemDetail | null = null;
  let busy = false;
  const statesKey = `${item.project}|${item.kind}`;
  let states = workItemStates.get(statesKey);
  if (!states) workItemStates.set(statesKey, (states = lazy(() => desktop!.adoWorkItemStates(item.project, item.kind))));
  let dateFields = workItemDateFields.get(statesKey);
  if (!dateFields) workItemDateFields.set(statesKey, (dateFields = lazy(() => desktop!.adoWorkItemTypeDates(item.project, item.kind).catch(() => []))));
  let iterations = projectIterations.get(item.project);
  if (!iterations) projectIterations.set(item.project, (iterations = lazy(() => desktop!.adoIterations(item.project))));

  /** 送出變更；成功後重新讀取內容與清單。 */
  const apply = async (change: AdoWorkItemChange, done: string): Promise<boolean> => {
    if (busy || !detail) return false;
    busy = true;
    document.querySelector(".issue-body .ado-hero")?.classList.add("busy");
    try {
      await desktop!.adoWorkItemUpdate(item.id, { ...change, rev: detail.rev });
      forgetPeeked(item.id);
      announce(done);
      // 改了標題：重新開啟，分頁名稱也跟著換。
      // 其他的修改在背景重新讀取：畫面不清掉、不跳回最上面。
      if (change.title) showWorkItem({ ...item, title: change.title });
      else await issueView.reload();
      forgetListCopies("wi-");
      void workItemsPanel?.refresh(true);
      dueChanged();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    } finally {
      busy = false;
      document.querySelector(".issue-body .ado-hero")?.classList.remove("busy");
    }
  };
  /** 改或刪除一則留言（`html` 為 null 時刪除）；成功後重新讀取內容。 */
  const editComment = async (commentId: number, html: string | null, done: string): Promise<boolean> => {
    if (busy || !detail) return false;
    busy = true;
    try {
      if (html === null) await desktop!.adoCommentDelete(item.project, item.id, commentId);
      else await desktop!.adoCommentUpdate(item.project, item.id, commentId, html);
      forgetPeeked(item.id);
      announce(done);
      await issueView.reload();
      return true;
    } catch (e) {
      reportError(e);
      return false;
    } finally {
      busy = false;
    }
  };
  /** 加入附件：上傳後掛到工作項目上，重新讀取內容。 */
  const attach = async (files: File[]): Promise<boolean> => {
    if (!detail) return false;
    try {
      const done = await uploadAttachments(item.project, files);
      if (!done.length) return false;
      return await apply(
        { attachments: done.map((d) => d.url) },
        done.length === 1 ? t("已加入附件「{name}」", { name: done[0].name }) : t("已加入 {n} 個附件", { n: done.length }),
      );
    } catch (e) {
      reportError(e);
      return false;
    }
  };
  /** 刪除附件：先確認，再從工作項目上拿掉（修改紀錄裡還找得到，可以比較、另存）。 */
  const removeAttachment = async (url: string, name: string): Promise<boolean> => {
    if (!detail) return false;
    const choice = await choose(t("刪除附件「{name}」？", { name }), t("會從這個工作項目上拿掉這個附件。工作項目的修改紀錄裡還找得到它。"), [
      { id: "delete", label: t("刪除"), danger: true },
      { id: "cancel", label: t("取消"), primary: true },
    ]);
    if (choice !== "delete") return false;
    return apply({ attachmentsRemove: [url] }, t("已刪除附件「{name}」", { name }));
  };
  return {
    attach,
    removeAttachment,
    update(d) {
      detail = d;
    },
    enhance(body) {
      const hooks: WorkItemEditHooks = {
        detail: () => detail,
        apply,
        editComment,
        states: () => states.load(),
        iterations: () => iterations.load(),
        dateFields: () => dateFields.load(),
        me: () => app.ado?.account?.name ?? "",
        attach,
        id: item.id,
        kind: item.kind,
        project: item.project,
      };
      enhanceWorkItem(body, hooks, { states, iterations });
      editableRelations(body, hooks);
    },
  };
}

/** 依 `key` 分組（組的順序依第一次出現；組裡維持原本的順序）。 */
export function groupItems<T>(items: T[], key: (item: T) => string): { title: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  return [...groups].map(([title, list]) => ({ title, items: list }));
}

/** 工作項目內容裡收起來的段落（記住，開別的項目也一樣）。 */
function foldedSections(): Set<SectionKind> {
  try {
    const v = JSON.parse(storage.load("workitem-folded") ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((k): k is SectionKind => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

/** 在主要區域開啟工作項目；內容裡的相關工作項目點一下在這裡切換。 */
/** 狀態列上的摘要：狀態、留言、附件、相關項目的數目，最後更新時間。 */
function workItemFacts(d: AdoWorkItemDetail): IssueFact[] {
  const facts: IssueFact[] = [{ text: d.state, title: t("狀態"), dot: stateTone(d.state) }];
  const count = (n: number, text: string) => {
    if (n) facts.push({ text });
  };
  count(d.comments.length, t("留言 {n}", { n: d.comments.length }));
  count(d.attachments?.length ?? 0, t("附件 {n}", { n: d.attachments?.length ?? 0 }));
  count(d.relations.length, t("相關 {n}", { n: d.relations.length }));
  const changed = d.changed ? Date.parse(d.changed) : NaN;
  if (Number.isFinite(changed)) {
    facts.push({ text: t("更新於 {ago}", { ago: timeAgo(changed) }), title: new Date(changed).toLocaleString() });
  }
  return facts;
}

export function showWorkItem(item: AdoWorkItem): void {
  let related = new Map<number, AdoWorkItem>();
  /** 讀到的內容（狀態列上的摘要用）。 */
  let detail: AdoWorkItemDetail | null = null;
  // 開啟之前記下「上次看過」的時間（開啟後會更新），之後的留言標「新」。
  const seenAt = workItemSeen?.[item.id] ?? null;
  offlineRefs.set(`ado:${item.id}`, { type: "ado", item });
  rememberWorkItem(item);
  const editing = workItemEditing(item);
  void showIssue({
    key: `ado:${item.id}`,
    origin: { kind: "ado", icon: "square-kanban", text: t("Azure DevOps 工作項目") },
    label: `${item.kind} ${item.id}`,
    title: item.title,
    webUrl: item.webUrl,
    fileName: issueFileName(`${item.kind} ${item.id}`, item.title),
    // 切換分頁回來：只問修訂版本，和上次讀到的一樣就不重讀（相關項目的狀態另外改了不會發現，按「重新整理」）。
    unchanged: async () => !!detail && detail.rev !== null && (await desktop!.adoWorkItemRev(item.id)) === detail.rev,
    load: async () => {
      const d = await (takePeeked(item.id) ?? desktop!.adoWorkItem(item.id));
      rememberWorkItem(d);
      rememberAvatars(d.avatars);
      workItemLoaded(d);
      stateGraphLoaded(d);
      noteWorkItemDetail(d);
      related = new Map(d.relations.map((r) => [r.id, r]));
      detail = d;
      editing.update(d);
      return workItemMarkdown(d);
    },
    facts: () => (detail ? workItemFacts(detail) : []),
    decorate: (body) => {
      // 標籤與檔案方塊先做：附件段落還是原本的連結清單，找得到同名附件。
      decorateMarks(body);
      decorateAttachments(body, {
        open: (href) => void openAttachment(href, item),
        save: (href) => saveAttachment(href),
        remove: (href, name) => void editing.removeAttachment(href, name),
        edit: (href) => void editAttachment(item, href).catch(reportError),
        editable: attachmentEditable,
        thumb: (href) => offlineImage(`ado-img:${href}`, () => desktop!.adoImage(href)),
        items: detail?.attachments,
        prefs: () => app.settings.value,
        setPrefs: (patch) => app.settings.update(patch),
      });
      // 規劃的欄位在欄位表裡：表格被整理掉之前先讀出來。
      const plan = readPlan(body);
      decorateWorkItem(body, {
        seenAt,
        folded: foldedSections(),
        onFold: (kind, folded) => {
          const set = foldedSections();
          if (folded) set.add(kind);
          else set.delete(kind);
          storage.save("workitem-folded", JSON.stringify([...set]));
        },
        newestFirst: storage.load("workitem-comment-order") !== "oldest",
        onOrder: (newest) => storage.save("workitem-comment-order", newest ? "newest" : "oldest"),
        // 沒有內容也要有的段落：可以新增說明、驗收條件或重現步驟；留言框在留言段落裡。
        ensureSections: [
          ...longFields(item.kind, { desc: false, details: false }).always.map((f) => ({
            kind: f.section,
            title: f.section === "desc" ? t("工作項目說明") : f.field === "reproSteps" ? t("重現步驟") : t("驗收條件"),
          })),
          { kind: "relations" as const, title: t("相關工作項目（{n}）", { n: 0 }) },
          { kind: "comments" as const, title: t("留言（{n}）", { n: 0 }) },
          // 沒有附件也要有：「加入附件…」放在這一段。
          { kind: "attachments" as const, title: t("附件（{n}）", { n: 0 }) },
        ],
      });
      if (plan) renderPlan(body, plan);
      editing.enhance(body);
      // 排序、卡片／清單放到附件段落的標題列（「加入附件…」左邊）。
      placeAttachmentTools(body);
      // 說明、留言裡的「#編號」、提到的工作項目：換成有標題和狀態的連結。
      linkWorkItemRefs(body, { titles: true });
      // 把檔案拖到這個工作項目上：加入附件。
      setAttachTarget(`ado:${item.id}`, (files) => void editing.attach(files));
    },
    // 切換分頁回來、換上留著的畫面：附件段落重新看寬度決定收合到哪裡。
    restored: resumeAttachments,
    insertLink: () => insertIssueLink(item),
    history: () => showWorkItemHistory(item),
    teams: () =>
      teamsEntries(detail, app.ado?.account?.name ?? "", app.ado?.account?.url ?? "", () =>
        document.querySelector<HTMLElement>("button#issue-teams")?.dispatchEvent(new Event("ado-refresh-menu")),
      ),
    deleteItem: () => void deleteWorkItem(item, detail).catch(reportError),
    focus: {
      has: () => focused()?.id === item.id,
      toggle: () => void (focused()?.id === item.id ? stopFocus() : focusOn(detail ?? item)).catch(reportError),
    },
    shortcut: {
      has: () => barShortcuts.some((s) => isWorkItemShortcut(s) && s.workItem === item.id),
      toggle: () => toggleWorkItemShortcut(item),
    },
    link: (href) => {
      // 附件：文字檔、圖片在 oMarker 裡看，其他用預設的程式開啟。
      if (openAttachment(href, item)) return true;
      const id = workItemIdOf(href);
      const target = id === null ? undefined : related.get(id);
      if (!target) return false;
      showWorkItem(target);
      return true;
    },
  });
}

/** 修改紀錄：開在同一個分頁（按上一頁回到工作項目），排成時間軸；裡面的工作項目連結也在 oMarker 開。 */
function showWorkItemHistory(item: AdoWorkItem): void {
  void issueView
    .show({
      key: `ado-history:${item.id}`,
      origin: { kind: "ado", icon: "history", text: t("Azure DevOps 工作項目") },
      label: t("修改紀錄"),
      title: t("修改紀錄：{label}", { label: `${item.kind} ${item.id}` }),
      webUrl: item.webUrl,
      fileName: issueFileName(t("修改紀錄 {label}", { label: `${item.kind} ${item.id}` }), item.title),
      load: async () => historyMarkdown(item, await desktop!.adoWorkItemHistory(item.id)),
      decorate: (body) => {
        decorateHistory(body);
        linkWorkItemRefs(body);
      },
      insertLink: () => insertIssueLink(item),
      link: (href) => {
        // 「更新附件 … （比較新舊版本）」：列出 Excel 附件改了哪些儲存格。
        const compare = compareLinkOf(href);
        if (compare) {
          void import("./attachment-compare.ts").then((m) => m.showAttachmentCompare(item, compare, () => insertIssueLink(item)), reportError);
          return true;
        }
        const id = workItemIdOf(href);
        if (id === null) return false;
        void openWorkItemById(id);
        return true;
      },
    })
    .catch(reportError);
}
