/**
 * 工作項目內容上方的欄位直接改：在哪裡看到就在哪裡改。
 * 狀態、指派、優先順序、Sprint 的小標籤點一下出現選單；標題旁的鉛筆改標題；標籤可以新增、移除；
 * 留言框在留言段落的最上面。
 */
import { render as renderMarkdown } from "../../pkg/md_wasm.js";
import type { AdoWorkItemChange, AdoWorkItemDetail } from "../desktop.ts";
import { t } from "../i18n.ts";
import { type MenuEntry, setupMenu } from "../ui/menu.ts";
import { icon } from "../ui/icons.ts";
import { choose } from "../ui/choice.ts";
import { announce, toast } from "../ui/toast.ts";
import { shortcutHue, shortcutInitial } from "../wiki-shortcuts.ts";
import { fillAvatar } from "../ui/avatars.ts";
import { htmlToMarkdown } from "../html-paste.ts";
import { type Iteration, type LongField, iterationGroups, longFields, lossyHtml, parseTags } from "../work-item-fields.ts";
import { app } from "./context.ts";
import { type Mention, applyMentions, mentionsIn } from "../mentions.ts";
import { mentionPicker } from "./work-item-mentions.ts";
import { hashPicker } from "./work-item-hash.ts";
import { markdownTools } from "./md-toolbar.ts";
import { mdField, type TextField } from "./md-field.ts";
import { answerSection } from "../answer-section.ts";
import { type WorkItemLink, applyWorkItemLinks, htmlForAdo, workItemLinksIn } from "../md-edit.ts";
import { rememberTags, tagPicker } from "./tag-picker.ts";
import { editableDates } from "./work-item-dates.ts";
import { showStateGraph } from "./state-graph-panel.ts";
import { teamsDoneBanner } from "./teams-notify.ts";
import { type AssignHooks, assigneeEntries, prefetchMembers } from "./work-item-assign.ts";
import { type AnswerSink, addAnswerSink, draggedAnswer, type PutMode, resetAnswerSinks } from "./answer-target.ts";

export interface WorkItemEditHooks {
  /** 讀到的最新內容（還沒讀到是 null，這時不能改）。 */
  detail(): AdoWorkItemDetail | null;
  /** 送出變更；成功時回傳 true（之後會重新讀取、重畫）。 */
  apply(change: AdoWorkItemChange, done: string): Promise<boolean>;
  /** 改一則留言（`html` 為 null 時刪除）；成功時回傳 true（之後會重新讀取、重畫）。 */
  editComment(commentId: number, html: string | null, done: string): Promise<boolean>;
  /** 這個類型可以設定的狀態。 */
  states(): Promise<string[]>;
  /** 專案的 Sprint。 */
  iterations(): Promise<Iteration[]>;
  /** 這個類型有哪些日期欄位（沒填的日期也能新增）。 */
  dateFields(): Promise<("startDate" | "finishDate" | "targetDate")[]>;
  /** 登入的帳號名稱（指派給我、留言框的頭像用）。 */
  me(): string;
  /** 加入附件（上傳後掛到工作項目上）；成功時回傳 true（之後會重新讀取、重畫）。 */
  attach(files: File[]): Promise<boolean>;
  /** 工作項目的編號、類型與專案（還沒讀到內容也知道）。 */
  id: number;
  kind: string;
  project: string;
}

/** 已經讀到的清單（選單打開時直接用；還沒讀到時先顯示「讀取中…」）。 */
interface Loaded<T> {
  value: T | null;
  /** 上一次沒讀到（選單裡寫出來、可以重試，不要一直停在「讀取中…」）。 */
  failed?: boolean;
  load(): Promise<T>;
}

function lazy<T>(get: () => Promise<T>): Loaded<T> {
  let pending: Promise<T> | null = null;
  const box: Loaded<T> = {
    value: null,
    load() {
      if (!pending) box.failed = false;
      pending ??= get().then(
        (v) => (box.value = v),
        (e: unknown) => {
          pending = null;
          box.failed = true;
          throw e;
        },
      );
      return pending;
    },
  };
  return box;
}

/** 過去的 Sprint 最多直接列幾個（其他的收在「更早的 Sprint」子選單）。 */
const RECENT_PAST = 8;

/** 小標籤換成按鈕（內容不變），點一下打開選單；選單的項目在打開時才依目前的值產生。 */
function chipMenu(chip: HTMLElement, id: string, label: string, entries: () => MenuEntry[], prefetch?: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.id = id;
  button.className = `${chip.className} ado-fact-edit`;
  button.dataset.field = chip.dataset.field ?? "";
  button.title = t("{label}：按一下修改", { label: chip.title.split("\n")[0] });
  button.setAttribute("aria-label", t("修改{label}", { label }));
  button.append(...chip.childNodes, icon("chevron-down"));
  chip.replaceWith(button);
  // 重畫時舊的選單還在：先拿掉（連標籤名稱一起找，內文裡標題的 id 可能和它一樣）。
  document.querySelector(`div#${id}-popover`)?.remove();
  // 選單打開的那一刻才產生項目：清單在按下去到打開之間讀到（或沒讀到）也是最新的。
  const menu = setupMenu(button, null, entries);
  // 上次沒讀到清單的話，再打開就重讀一次。
  button.addEventListener("click", () => prefetch?.());
  if (prefetch) {
    button.addEventListener("pointerenter", prefetch, { once: true });
    button.addEventListener("focus", prefetch, { once: true });
  }
  // 讀取中的清單讀到之後，選單開著就重新打開一次（換成完整的項目）。
  button.addEventListener("ado-refresh-menu", () => {
    if (!menu.matches(":popover-open")) return;
    menu.hidePopover();
    menu.showPopover();
  });
  return button;
}

/** 讀到之後通知選單重新產生項目。 */
function refreshWhenLoaded<T>(data: Loaded<T>, button: () => HTMLElement | null): () => void {
  return () => {
    if (data.value) return;
    // 沒讀到也通知：開著的選單把「讀取中…」換成「讀不到」。
    const tell = () => button()?.dispatchEvent(new Event("ado-refresh-menu"));
    void data.load().then(tell, tell);
  };
}

const loading = (data?: Loaded<unknown>): MenuEntry =>
  data?.failed
    ? { label: t("讀不到清單，按一下重試"), icon: "refresh-cw", run: () => void data.load().catch(() => {}) }
    : { label: t("讀取中…"), icon: "loader", run: () => {} };

/** 在工作項目的內容（已經整理成標題、小標籤、卡片）上加上修改的方式。重畫之後要再呼叫一次。 */
export function enhanceWorkItem(body: HTMLElement, h: WorkItemEditHooks, cache: { states: Loaded<string[]>; iterations: Loaded<Iteration[]> }): void {
  // 留言卡片每次重畫都是新的（上方的欄位區塊沒變時會沿用舊的），所以每次都補上編輯、刪除。
  manageComments(body, h);
  attachmentsSection(body, h);
  const hero = body.querySelector<HTMLElement>(":scope > .ado-hero");
  if (!hero || hero.dataset.editable) return;
  hero.dataset.editable = "1";
  // 助理的回答可以放進去的區塊：下面的說明、驗收條件、留言各自登記。
  resetAnswerSinks(h.id);
  const d = () => h.detail();
  const facts = hero.querySelector<HTMLElement>(".ado-facts");

  // 狀態
  const stateChip = hero.querySelector<HTMLElement>('.ado-fact[data-field="state"]');
  if (stateChip) {
    const states = cache.states;
    chipMenu(
      stateChip,
      "wi-edit-state",
      t("狀態"),
      () => {
        const current = d()?.state ?? "";
        const list = states.value ?? [current];
        return [
          ...list.map((s) => ({
            label: s,
            checked: () => s === current,
            run: () => {
              if (s === current) return;
              // 改成完成：重畫之後標題下面出現「要在 Teams 告訴對方嗎？」。
              void h.apply({ state: s }, t("已把狀態改成「{state}」", { state: s }));
            },
          })),
          ...(states.value ? [] : [loading(states)]),
          "-",
          { label: t("狀態變化…"), icon: "history", run: () => void showStateGraph() },
        ];
      },
      refreshWhenLoaded(states, () => document.querySelector<HTMLElement>("button#wi-edit-state")),
    );
  }

  // 指派：選團隊成員、找其他人、指派給我、取消指派。
  let assigneeChip = hero.querySelector<HTMLElement>('.ado-fact[data-field="assignee"]');
  if (!assigneeChip && facts) {
    // 還沒指派：放一個「未指派」的標籤，一樣可以點。
    assigneeChip = document.createElement("span");
    assigneeChip.className = "ado-fact ado-fact-muted";
    assigneeChip.dataset.field = "assignee";
    assigneeChip.title = t("指派給");
    assigneeChip.append(icon("user"), t("未指派"));
    const state = hero.querySelector('.ado-fact[data-field="state"]');
    if (state) state.after(assigneeChip);
    else facts.prepend(assigneeChip);
  }
  if (assigneeChip) {
    const hooks: AssignHooks = {
      current: () => d()?.assignedTo ?? "",
      me: h.me,
      project: h.project,
      server: app.ado?.account?.url ?? "",
      assign: (change, done) => h.apply(change, done),
      refresh: () => document.querySelector<HTMLElement>("button#wi-edit-assignee")?.dispatchEvent(new Event("ado-refresh-menu")),
    };
    chipMenu(assigneeChip, "wi-edit-assignee", t("指派給"), () => assigneeEntries(hooks), () =>
      prefetchMembers(h.project, () => document.querySelector<HTMLElement>("button#wi-edit-assignee")?.dispatchEvent(new Event("ado-refresh-menu"))),
    );
  }

  const item = d();
  // 完成時：標題下面「要在 Teams 告訴對方嗎？」。
  const banner = item ? teamsDoneBanner(item, h.me()) : null;
  if (banner) hero.append(banner);

  // 優先順序（流程範本沒有這個欄位時不顯示）
  const priorityChip = hero.querySelector<HTMLElement>('.ado-fact[data-field="priority"]');
  if (priorityChip) {
    chipMenu(priorityChip, "wi-edit-priority", t("優先順序"), () =>
      [1, 2, 3, 4].map((n) => ({
        label: `P${n}`,
        checked: () => d()?.priority === n,
        run: () => {
          if (d()?.priority !== n) void h.apply({ priority: n }, t("已把優先順序改成 P{n}", { n }));
        },
      })),
    );
  }

  // Sprint：沒有設定時放一個「沒有 Sprint」的標籤。
  let sprintChip = hero.querySelector<HTMLElement>('.ado-fact[data-field="iteration"]');
  if (!sprintChip && facts) {
    sprintChip = document.createElement("span");
    sprintChip.className = "ado-fact ado-fact-muted";
    sprintChip.dataset.field = "iteration";
    sprintChip.title = "Sprint";
    sprintChip.append(icon("calendar"), t("沒有 Sprint"));
    const changed = facts.querySelector(".ado-fact.ado-fact-muted:last-child");
    if (changed) changed.before(sprintChip);
    else facts.append(sprintChip);
  }
  if (sprintChip) {
    const its = cache.iterations;
    chipMenu(
      sprintChip,
      "wi-edit-iteration",
      "Sprint",
      () => {
        const list = its.value;
        if (!list) return [loading(its)];
        const current = d()?.iteration ?? "";
        const entry = (o: { path: string; label: string; current: boolean }): MenuEntry => {
          const name = o.label || t("（不放在任何 Sprint）");
          return {
            label: o.current ? t("{name}（目前）", { name }) : name,
            checked: () => o.path === current,
            run: () => {
              if (o.path !== current) void h.apply({ iteration: o.path }, t("已移到「{name}」", { name }));
            },
          };
        };
        const out: MenuEntry[] = [];
        for (const g of iterationGroups(list, Date.now())) {
          if (out.length) out.push("-");
          if (g.kind === "past" && g.items.length > RECENT_PAST) {
            out.push(...g.items.slice(0, RECENT_PAST).map(entry));
            out.push({ label: t("更早的 Sprint"), icon: "history", items: g.items.slice(RECENT_PAST).map(entry) });
          } else out.push(...g.items.map(entry));
        }
        return out;
      },
      refreshWhenLoaded(its, () => document.querySelector<HTMLElement>("button#wi-edit-iteration")),
    );
  }

  editableTitle(hero, h);
  editableTags(hero, h);
  editableDates(hero, h);
  editableLongFields(body, h);
  composeComment(body, h);
}

/** 長文字段落沒有存的修改（切換分頁、重新讀取時內容會重畫，回來時接著改）：`編號:欄位` → Markdown。 */
const drafts = new Map<string, string>();
/** 開始改這份草稿時伺服器上的內容（HTML）：接著改的時候不一樣了，就是別人也改過。 */
const draftBases = new Map<string, string>();
/** 還沒儲存的修改裡選過的 @ 與 # （重畫後接著改，存回去還是 @、連結）。 */
const draftRefs = new Map<string, { people: Mention[]; links: WorkItemLink[] }>();

/** 說明、驗收條件、重現步驟：段落標題列有「編輯」，在卡片裡用 Markdown 改，存回時轉成 HTML。 */
function editableLongFields(body: HTMLElement, h: WorkItemEditHooks): void {
  const has = (kind: string) => !!body.querySelector(`.ado-sec[data-kind="${kind}"] > .ado-sec-body > *`);
  for (const f of longFields(h.kind, { desc: has("desc"), details: has("details") }).editable) {
    const sec = body.querySelector<HTMLDetailsElement>(`.ado-sec[data-kind="${f.section}"]`);
    if (sec) editableSection(sec, f, h);
  }
}

/** 打開時直接開始編輯的長文字欄位（`編號:欄位`，例如 Sprint 進度的「寫說明」）；用過一次就拿掉。 */
const editOnOpen = new Set<string>();

/** 下次打開這個工作項目時，直接開始編輯 `field`（說明、重現步驟…）。 */
export function editWhenOpened(id: number, field: LongField["field"]): void {
  editOnOpen.add(`${id}:${field}`);
}

function editableSection(sec: HTMLDetailsElement, f: LongField, h: WorkItemEditHooks): void {
  const head = sec.querySelector<HTMLElement>(":scope > .ado-sec-head");
  const box = sec.querySelector<HTMLElement>(":scope > .ado-sec-body");
  if (!head || !box) return;
  const name = head.querySelector("h2")?.textContent?.trim() ?? "";
  const key = `${h.id}:${f.field}`;
  if (!box.childElementCount) {
    const empty = document.createElement("p");
    empty.className = "ado-sec-empty";
    empty.textContent = t("還沒有內容，按「編輯」新增。");
    box.append(empty);
  }
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "ado-sec-edit";
  edit.title = t("編輯「{name}」", { name });
  edit.append(icon("pencil"), t("編輯"));
  head.append(edit);
  /** 正在編輯時的編輯框。 */
  let current: TextField | null = null;
  /** 欄位目前的內容（HTML）。 */
  const original = () => {
    const d = h.detail();
    return (f.section === "desc" ? d?.description : d?.details) ?? "";
  };
  const start = (draft?: string, tries = 0, wait = draft !== undefined, then?: (field: TextField) => void) => {
    if (box.querySelector(".ado-edit")) return;
    // 還沒讀到內容（剛打開時先顯示上次的內容）：等一下再試。
    if (!h.detail()) {
      if (wait && tries < 20) setTimeout(() => start(draft, tries + 1, wait, then), 300);
      return;
    }
    sec.open = true;
    const html = original();
    const markdown = html ? htmlToMarkdown(html, { keepImages: true }) : "";
    const old = [...box.childNodes];
    const base = draft !== undefined ? (draftBases.get(key) ?? html) : html;
    /** 改到一半時別人也改了這一段：儲存會蓋掉新的內容，先說清楚、存之前再問一次。 */
    const changed = base !== html;
    const editor = document.createElement("div");
    editor.className = "ado-edit";
    if (lossyHtml(html)) {
      const note = document.createElement("p");
      note.className = "ado-edit-note";
      note.append(icon("circle-alert"), t("這段有文字顏色、字型或合併儲存格，存回後會變成一般格式。"));
      editor.append(note);
    }
    if (draft !== undefined) {
      const note = document.createElement("p");
      note.className = "ado-edit-note";
      note.append(icon("history"), t("接著改上次還沒儲存的內容。"));
      editor.append(note);
    }
    if (changed) {
      const note = document.createElement("p");
      note.className = "ado-edit-note";
      note.append(icon("circle-alert"), t("你改到一半時，別人也改了這一段。下面是你的草稿；儲存會蓋掉新的內容。"));
      const latest = document.createElement("details");
      latest.className = "ado-edit-latest";
      const summary = document.createElement("summary");
      summary.textContent = t("伺服器上最新的內容");
      latest.append(summary, ...old.map((n) => n.cloneNode(true)));
      editor.append(note, latest);
    }
    const textarea = mdField({ value: draft ?? markdown });
    current = textarea;
    textarea.setAttribute("aria-label", name);
    // 打 @ 提及同事、# 連結工作項目（原本就有的存回去還是 @、連結）。要在編輯框自己的按鍵處理之前接上。
    const project = () => h.detail()?.project ?? h.project;
    const kept = draft !== undefined ? draftRefs.get(key) : undefined;
    const people = mentionPicker(textarea, project, [...mentionsIn(html), ...(kept?.people ?? [])]);
    const hashes = hashPicker(textarea, project, [...workItemLinksIn(html), ...(kept?.links ?? [])], h.detail()?.id);
    const actions = document.createElement("div");
    actions.className = "ado-compose-actions";
    const hint = document.createElement("span");
    hint.className = "ado-compose-hint";
    hint.textContent = t("可以貼上圖片；Ctrl+Enter 儲存，Esc 取消");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn btn-small";
    cancel.textContent = t("取消");
    const save = document.createElement("button");
    save.type = "button";
    save.className = "btn btn-small btn-primary";
    save.textContent = t("儲存");
    actions.append(hint, cancel, save);
    editor.append(textarea);
    markdownTools(textarea, { project });
    editor.append(actions);
    box.replaceChildren(editor);
    edit.hidden = true;
    textarea.focus();
    textarea.addEventListener("input", () => {
      drafts.set(key, textarea.value);
      draftBases.set(key, base);
      draftRefs.set(key, { people: people.mentions(), links: hashes.links() });
    });
    then?.(textarea);
    const close = () => {
      current = null;
      drafts.delete(key);
      draftBases.delete(key);
      box.replaceChildren(...old);
      edit.hidden = false;
    };
    const submit = async () => {
      const text = textarea.value.trim();
      // 沒有改：直接收起來（不要把原本的 HTML 換成轉換過的版本）。
      if (text === markdown.trim()) return close();
      save.disabled = true;
      if (changed) {
        const choice = await choose(t("要蓋掉別人的修改嗎？"), t("你改到一半時，別人也改了「{name}」。儲存後會換成你的版本；要保留兩邊的內容，先取消，把「伺服器上最新的內容」裡需要的部分加進來。", { name }), [
          { id: "overwrite", label: t("用我的版本蓋掉"), danger: true },
          { id: "cancel", label: t("取消"), primary: true },
        ]);
        if (choice !== "overwrite") {
          save.disabled = false;
          return;
        }
      }
      const value = text ? applyWorkItemLinks(applyMentions(htmlForAdo(renderMarkdown(text, { kind: "markdown" }).html), people.mentions()), hashes.links()) : "";
      // 存成功後內容會重畫：先拿掉暫存，免得重畫時又打開編輯；沒存成功（編輯框還在）再放回去。
      drafts.delete(key);
      if (!(await h.apply({ [f.field]: value }, t("已更新「{name}」", { name })))) {
        drafts.set(key, textarea.value);
        save.disabled = false;
      }
    };
    /** 按「取消」或 Esc：沒改過就直接收起來，改過的先問（關分頁、重新整理都會留草稿，這裡不能一按就丟）。 */
    const cancelEdit = async () => {
      const dirty = textarea.value.trim() !== markdown.trim();
      if (dirty && !(await discardEdits(textarea, t("「{name}」改過的內容會不見。", { name })))) return;
      close();
    };
    cancel.addEventListener("click", () => void cancelEdit());
    save.addEventListener("click", () => void submit());
    textarea.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape") {
        // 只取消修改，不要關掉整個檢視。
        e.preventDefault();
        e.stopPropagation();
        void cancelEdit();
      }
    });
  };
  edit.addEventListener("click", (e) => {
    // 按鈕在 <summary> 裡：不要順便收合段落。
    e.preventDefault();
    e.stopPropagation();
    start();
  });
  // 重畫之前正在改：接著改。
  const draft = drafts.get(key);
  if (draft !== undefined) queueMicrotask(() => start(draft));
  else if (editOnOpen.delete(key)) queueMicrotask(() => start(undefined, 0, true));
  // 助理的回答：打開編輯（已經在改就接著那份），加在最後或取代，選取起來，按「儲存」才存。
  const sink: AnswerSink = {
    name,
    kind: "field",
    field: f.field,
    section: sec,
    filled: () => !!(current?.isConnected ? current.value : original()).trim(),
    put(text, mode) {
      // 回答裡同時有說明、驗收條件等好幾段：只放這個欄位的那一段。
      const part = answerSection(text, f.field).text;
      sec.open = true;
      if (current?.isConnected) return putAnswer(current, part, mode);
      start(undefined, 0, true, (textarea) => putAnswer(textarea, part, mode));
    },
  };
  addAnswerSink(h.id, sink);
  acceptAnswerDrop(sec, sink);
}

/**
 * 改過的內容還沒存就按「取消」或 Esc：先問，免得順手一按就把打的字丟掉（Esc 平常是關選單、關搜尋的鍵）。
 * 回傳要不要放棄；選「繼續編輯」（或在對話框裡再按一次 Esc）就回到編輯框，內容都還在。
 */
async function discardEdits(field: { focus(): void }, message: string, title = t("要放棄還沒儲存的修改嗎？"), label = t("放棄修改")): Promise<boolean> {
  const pick = await choose(title, message, [
    { id: "discard", label, danger: true },
    { id: "cancel", label: t("繼續編輯"), primary: true },
  ]);
  if (pick !== "discard") field.focus();
  return pick === "discard";
}

/** 標題：滑鼠移上去出現鉛筆，點鉛筆（或雙擊標題）改成輸入框；Enter 或離開輸入框就存，Esc 取消。 */
function editableTitle(hero: HTMLElement, h: WorkItemEditHooks): void {
  const h1 = hero.querySelector<HTMLElement>('[data-field="title"]');
  if (!h1) return;
  const pencil = document.createElement("button");
  pencil.type = "button";
  pencil.className = "ado-title-edit";
  pencil.title = t("修改標題");
  pencil.setAttribute("aria-label", t("修改標題"));
  pencil.append(icon("pencil"));
  h1.append(pencil);
  const start = () => {
    const d = h.detail();
    if (!d || h1.querySelector("input")) return;
    const input = document.createElement("input");
    input.className = "ado-title-input";
    input.value = d.title;
    input.maxLength = 255;
    input.setAttribute("aria-label", t("標題"));
    const old = [...h1.childNodes];
    h1.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save: boolean) => {
      if (done) return;
      done = true;
      const title = input.value.trim();
      if (save && title && title !== d.title && (await h.apply({ title }, t("已更新標題")))) return;
      h1.replaceChildren(...old);
    };
    input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        void finish(true);
      } else if (e.key === "Escape") {
        // 只取消修改，不要關掉整個檢視。
        e.preventDefault();
        e.stopPropagation();
        void finish(false);
      }
    });
    input.addEventListener("blur", () => void finish(true));
  };
  pencil.addEventListener("click", start);
  h1.addEventListener("dblclick", (e) => {
    if (e.target !== pencil) start();
  });
}

/** 標籤：每個標籤滑鼠移上去有 ×；最後面的「＋ 標籤」輸入新的（逗號隔開可以一次加好幾個）。 */
function editableTags(hero: HTMLElement, h: WorkItemEditHooks): void {
  let meta = hero.querySelector<HTMLElement>(".ado-hero-meta");
  if (!meta) {
    meta = document.createElement("div");
    meta.className = "ado-hero-meta";
    hero.append(meta);
  }
  for (const chip of meta.querySelectorAll<HTMLElement>(".ado-field-tag[data-tag]")) {
    const tag = chip.dataset.tag!;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ado-tag-remove";
    // 不放滑鼠提示：× 就在標籤上，一看就懂（標籤本身也不放「標籤」的提示——兩個提示會疊在一起）。
    remove.setAttribute("aria-label", t("移除標籤「{tag}」", { tag }));
    remove.append(icon("x"));
    remove.addEventListener("click", () => {
      const d = h.detail();
      if (!d) return;
      const done = t("已移除標籤「{tag}」", { tag });
      // 一按就拿掉了：通知上可以復原（放回去）。
      void h.apply({ tags: d.tags.filter((x) => x.toLowerCase() !== tag.toLowerCase()) }, done).then((ok) => {
        if (!ok) return;
        toast(done, {
          tone: "success",
          action: {
            label: t("復原"),
            run: () => {
              const now = h.detail();
              if (now && !now.tags.some((x) => x.toLowerCase() === tag.toLowerCase())) void h.apply({ tags: [...now.tags, tag] }, t("已放回標籤「{tag}」", { tag }));
            },
          },
        });
      });
    });
    chip.append(remove);
  }
  const add = document.createElement("button");
  add.type = "button";
  add.className = "ado-tag-add";
  add.append(icon("plus"), t("標籤"));
  add.title = t("新增標籤（逗號隔開可以一次加好幾個）");
  add.addEventListener("click", () => {
    const input = document.createElement("input");
    input.className = "ado-tag-input";
    input.placeholder = t("新標籤");
    input.setAttribute("aria-label", t("新增標籤"));
    // 專案已經有的標籤列在下面可以挑（工作項目上已經有的不列）。
    tagPicker(input, () => h.detail()?.project ?? "", () => h.detail()?.tags ?? []);
    add.replaceWith(input);
    input.focus();
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      const d = h.detail();
      const extra = parseTags(input.value);
      const known = new Set(d?.tags.map((x) => x.toLowerCase()));
      const fresh = extra.filter((x) => !known.has(x.toLowerCase()));
      if (commit && d && fresh.length) {
        // 存成功才記住（打錯、沒存成的不要一直出現在清單裡）。
        void h.apply({ tags: [...d.tags, ...fresh] }, t("已新增標籤")).then((ok) => ok && rememberTags(d.project, fresh));
      }
      else input.replaceWith(add);
    };
    input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
  });
  meta.append(add);
}

/** 還沒送出（或改到一半）的留言：工作項目重畫（改了狀態、重新讀取）、切換分頁再回來時接著寫。 */
interface CommentDraft {
  text: string;
  people: Mention[];
  links: WorkItemLink[];
}
const commentDrafts = new Map<string, CommentDraft>();

/** 打字時記下留言草稿；空的就拿掉。已經不在畫面上的編輯框不算（免得清掉新的那一份）。 */
function keepComment(key: string, field: TextField, people: { mentions(): Mention[] }, hashes: { links(): WorkItemLink[] }): void {
  field.addEventListener("input", () => {
    if (!field.isConnected) return;
    if (field.value.trim()) commentDrafts.set(key, { text: field.value, people: people.mentions(), links: hashes.links() });
    else commentDrafts.delete(key);
  });
}

/** 留言框：放在留言段落的最上面。平常是一行，點一下展開；可以用 Markdown，Ctrl+Enter 送出。 */
function composeComment(body: HTMLElement, h: WorkItemEditHooks): void {
  const box = body.querySelector<HTMLElement>('.ado-sec[data-kind="comments"] > .ado-sec-body');
  if (!box) return;
  const wrap = document.createElement("div");
  wrap.className = "ado-compose";
  const avatar = document.createElement("span");
  avatar.className = "ado-avatar";
  const me = h.me();
  avatar.textContent = me ? shortcutInitial(me) : "?";
  avatar.style.setProperty("--hue", String(shortcutHue(me)));
  avatar.setAttribute("aria-hidden", "true");
  fillAvatar(avatar, me);
  const main = document.createElement("div");
  main.className = "ado-compose-main";
  const key = String(h.id);
  const draft = commentDrafts.get(key);
  const textarea = mdField({ value: draft?.text, placeholder: t("寫留言…（可以用 Markdown，打 @ 通知同事）") });
  textarea.setAttribute("aria-label", t("留言"));
  // 要在留言框自己的按鍵處理之前：清單開著時 Enter 是選人。
  const people = mentionPicker(textarea, () => h.detail()?.project ?? "", draft?.people);
  const hashes = hashPicker(textarea, () => h.detail()?.project ?? "", draft?.links, h.detail()?.id);
  keepComment(key, textarea, people, hashes);
  const actions = document.createElement("div");
  actions.className = "ado-compose-actions";
  const hint = document.createElement("span");
  hint.className = "ado-compose-hint";
  hint.textContent = t("Ctrl+Enter 送出");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn btn-small";
  cancel.textContent = t("取消");
  const send = document.createElement("button");
  send.type = "button";
  send.className = "btn btn-small btn-primary";
  send.textContent = t("送出留言");
  actions.append(hint, cancel, send);
  main.append(textarea);
  markdownTools(textarea, { project: () => h.detail()?.project ?? h.project });
  main.append(actions);
  wrap.append(avatar, main);
  box.prepend(wrap);
  const open = (on: boolean) => wrap.classList.toggle("open", on);
  textarea.addEventListener("focus", () => open(true));
  if (draft) open(true);
  const commentsSec = box.closest<HTMLElement>(".ado-sec");
  if (commentsSec) {
    const sink: AnswerSink = {
      name: t("留言"),
      kind: "comment",
      section: commentsSec,
      filled: () => false,
      put(text) {
        if (commentsSec instanceof HTMLDetailsElement) commentsSec.open = true;
        open(true);
        putAnswer(textarea, text, "append");
      },
    };
    addAnswerSink(h.id, sink);
    acceptAnswerDrop(commentsSec, sink);
  }
  cancel.addEventListener("click", async () => {
    if (textarea.value.trim() && !(await discardEdits(textarea, t("打好的內容會不見。"), t("要放棄這則還沒送出的留言嗎？"), t("放棄留言")))) return;
    commentDrafts.delete(key);
    textarea.value = "";
    open(false);
  });
  textarea.addEventListener("blur", () => {
    // 沒有寫東西就收回一行（按「送出」時焦點會先離開，等一下再判斷）。
    setTimeout(() => {
      if (!textarea.value.trim() && !wrap.contains(document.activeElement)) open(false);
    }, 150);
  });
  const submit = async () => {
    const text = textarea.value.trim();
    if (!text) return textarea.focus();
    send.disabled = true;
    const html = applyWorkItemLinks(applyMentions(htmlForAdo(renderMarkdown(text, { kind: "markdown" }).html), people.mentions()), hashes.links());
    // 送出後會重畫：先拿掉草稿，免得送出的內容又出現在留言框；沒送成功再放回去。
    const sent = commentDrafts.get(key);
    commentDrafts.delete(key);
    if (await h.apply({ comment: html }, t("已新增留言"))) {
      textarea.value = "";
      open(false);
    } else if (sent) commentDrafts.set(key, sent);
    send.disabled = false;
  };
  send.addEventListener("click", () => void submit());
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      textarea.blur();
      if (!textarea.value.trim()) open(false);
    }
  });
}

/** 附件段落：標題列的「加入附件…」（可以一次選好幾個），沒有附件時說明可以把檔案拖進來。 */
function attachmentsSection(body: HTMLElement, h: WorkItemEditHooks): void {
  const sec = body.querySelector<HTMLDetailsElement>('.ado-sec[data-kind="attachments"]');
  const head = sec?.querySelector<HTMLElement>(":scope > .ado-sec-head");
  const box = sec?.querySelector<HTMLElement>(":scope > .ado-sec-body");
  if (!sec || !head || !box || head.querySelector(".ado-attach-add")) return;
  if (!box.childElementCount) {
    const empty = document.createElement("p");
    empty.className = "ado-sec-empty";
    empty.textContent = t("還沒有附件。把檔案拖到工作項目上，或按「加入附件…」。");
    box.append(empty);
  }
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.hidden = true;
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.value = "";
    if (files.length) void h.attach(files);
  });
  const add = document.createElement("button");
  add.type = "button";
  add.className = "ado-sec-edit ado-attach-add";
  add.title = t("上傳檔案成這個工作項目的附件（也可以把檔案拖到工作項目上）");
  add.append(icon("paperclip"), t("加入附件…"));
  add.addEventListener("click", (e) => {
    // 按鈕在段落的標題列裡：不要順便收合段落。
    e.preventDefault();
    e.stopPropagation();
    input.click();
  });
  head.append(add, input);
}

/** 同一個人（顯示名稱可能大小寫、空白不同）。 */
const samePerson = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * 自己的留言：卡片標題列加上「編輯」「刪除」。伺服器不支援編輯留言（TFS 2019，留言沒有編號）時不顯示；
 * 別人的留言也不顯示（伺服器本來就不允許）。
 */
function manageComments(body: HTMLElement, h: WorkItemEditHooks): void {
  const d = h.detail();
  if (!d) return;
  const me = h.me();
  for (const wrap of body.querySelectorAll<HTMLElement>(".ado-comment[data-index]")) {
    const c = d.comments[Number(wrap.dataset.index)];
    if (!c || c.id === null || !samePerson(c.author, me)) continue;
    const id = c.id;
    const card = wrap.querySelector<HTMLDetailsElement>(".ado-card");
    const head = card?.querySelector<HTMLElement>(".ado-card-head");
    const cardBody = card?.querySelector<HTMLElement>(".ado-card-body");
    if (!card || !head || !cardBody || head.querySelector(".ado-comment-tools")) continue;
    const tools = document.createElement("span");
    tools.className = "ado-comment-tools";
    const button = (label: string, iconName: string, run: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-small icon-only";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.append(icon(iconName));
      // 按鈕在 <summary> 裡：不要順便收合或展開卡片。
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        run();
      });
      return b;
    };
    const key = `${h.id}:${id}`;
    const edit = () => {
      card.open = true;
      editComment(cardBody, c.text, async (html) => h.editComment(id, html, t("已修改留言")), () => h.detail()?.project ?? "", key);
    };
    // 重畫之前正在改這則留言：接著改。
    if (commentDrafts.has(key)) edit();
    tools.append(
      button(t("編輯留言"), "pencil", edit),
      button(t("刪除留言"), "trash", () => {
        void (async () => {
          const answer = await choose(t("刪除留言"), t("要刪除這則留言嗎？刪除後無法復原。"), [
            { id: "delete", label: t("刪除"), danger: true },
            { id: "cancel", label: t("取消"), primary: true },
          ]);
          if (answer === "delete") await h.editComment(id, null, t("已刪除留言"));
        })();
      }),
    );
    head.append(tools);
  }
}

/** 在留言卡片裡用 Markdown 改留言；存檔成功後整個工作項目會重新讀取、重畫。 */
function editComment(cardBody: HTMLElement, html: string, save: (html: string) => Promise<boolean>, project: () => string, key: string): void {
  if (cardBody.querySelector(".ado-comment-edit")) return;
  const original = [...cardBody.childNodes];
  const form = document.createElement("div");
  form.className = "ado-compose open ado-comment-edit";
  const draft = commentDrafts.get(key);
  const initial = htmlToMarkdown(html, { keepImages: true }).trim();
  const textarea = mdField({ value: draft?.text ?? initial });
  // 原本的 @ 存回去還是 @；也可以再 @ 別人。
  const people = mentionPicker(textarea, project, [...mentionsIn(html), ...(draft?.people ?? [])]);
  const hashes = hashPicker(textarea, project, [...workItemLinksIn(html), ...(draft?.links ?? [])]);
  keepComment(key, textarea, people, hashes);
  textarea.setAttribute("aria-label", t("編輯留言"));
  const actions = document.createElement("div");
  actions.className = "ado-compose-actions";
  const hint = document.createElement("span");
  hint.className = "ado-compose-hint";
  hint.textContent = t("Ctrl+Enter 儲存");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn btn-small";
  cancel.textContent = t("取消");
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "btn btn-small btn-primary";
  ok.textContent = t("儲存");
  actions.append(hint, cancel, ok);
  const main = document.createElement("div");
  main.className = "ado-compose-main";
  main.append(textarea);
  markdownTools(textarea, { project });
  main.append(actions);
  form.append(main);
  cardBody.replaceChildren(form);
  // 重畫時接著改的不搶游標（可能正在別的地方打字）。
  if (!draft) textarea.focus();
  const close = () => {
    commentDrafts.delete(key);
    cardBody.replaceChildren(...original);
  };
  const submit = async () => {
    const text = textarea.value.trim();
    if (!text) return textarea.focus();
    ok.disabled = true;
    const sent = commentDrafts.get(key);
    commentDrafts.delete(key);
    if (await save(applyWorkItemLinks(applyMentions(htmlForAdo(renderMarkdown(text, { kind: "markdown" }).html), people.mentions()), hashes.links()))) return;
    if (sent) commentDrafts.set(key, sent);
    ok.disabled = false;
  };
  const cancelEdit = async () => {
    if (textarea.value.trim() !== initial && !(await discardEdits(textarea, t("這則留言改過的內容會不見。")))) return;
    close();
  };
  cancel.addEventListener("click", () => void cancelEdit());
  ok.addEventListener("click", () => void submit());
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      void cancelEdit();
    }
  });
}

export { lazy, type Loaded };

/**
 * 把助理的回答放進編輯框：加在最後（和原本的內容空一行）或取代整段，游標停在放進去的內容最後，捲到看得到。
 * `note`：編輯框上面說明這是助理的內容、還沒儲存（留言框不用，本來就要按「送出留言」）。
 */
function putAnswer(field: TextField, text: string, mode: PutMode): void {
  const add = text.trim();
  const doc = field.value;
  const from = mode === "replace" ? 0 : doc.replace(/\s+$/, "").length;
  const sep = from ? "\n\n" : "";
  const end = from + sep.length + add.length;
  // 和自己打的字一樣（不另外標顏色）：游標停在放進去的內容最後。
  field.replace(from, doc.length, sep + add, end, end);
  field.view.focus();
  field.scrollIntoView({ block: "nearest", behavior: "smooth" });
  announce(mode === "replace" ? t("已用助理的回答取代，看過再按「儲存」") : t("已放進去，看過再按「儲存」"));
}

/** 從助理拖過來的文字放到這個區塊：區塊變成虛線框，放開就放進去（加在最後）。 */
function acceptAnswerDrop(sec: HTMLElement, sink: AnswerSink): void {
  const over = (e: DragEvent) => {
    if (draggedAnswer() === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    sec.classList.add("answer-drop");
  };
  sec.addEventListener("dragenter", over);
  sec.addEventListener("dragover", over);
  sec.addEventListener("dragleave", (e) => {
    if (!sec.contains(e.relatedTarget as Node | null)) sec.classList.remove("answer-drop");
  });
  // 先接住（capture）：不然拖到已經打開的編輯框上時，編輯器自己也會插入一份純文字，變成兩份。
  sec.addEventListener(
    "drop",
    (e) => {
      const text = draggedAnswer();
      sec.classList.remove("answer-drop");
      if (text === null) return;
      e.preventDefault();
      e.stopPropagation();
      sink.put(text, "append");
    },
    true,
  );
}
