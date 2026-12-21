/**
 * 助理的回答可以放進去的地方：顯示中的工作項目的長文字區塊（說明、驗收條件、重現步驟）與留言。
 *
 * 工作項目畫好時（app/work-item-edit.ts）登記這一張有哪些區塊，助理（app/assistant.ts）在回答下面的
 * 「放進工作項目 ▾」列出來；也可以把回答拖到區塊上（拖曳中的文字記在這裡）。
 * 放進去都是打開那個區塊的編輯、把文字加進去並選取起來，按「儲存」才寫回 Azure DevOps。
 */

/** 放進去的方式：加在最後、取代整段、當成留言。 */
export type PutMode = "append" | "replace";

export interface AnswerSink {
  /** 區塊的名稱（「工作項目說明」「驗收條件」「重現步驟」「留言」）。 */
  name: string;
  kind: "field" | "comment";
  /** 欄位（長文字區塊才有）：助理的「寫工作項目說明」「寫驗收條件」用來找到對應的區塊。 */
  field?: string;
  /** 區塊的外框（預覽時框起來、拖曳時當放置區）。 */
  section: HTMLElement;
  /** 現在有沒有內容（有才給「取代」）。 */
  filled(): boolean;
  put(text: string, mode: PutMode): void;
}

/** 工作項目編號 → 這一張畫好時登記的區塊（重畫時換成新的）。 */
const sinks = new Map<number, AnswerSink[]>();

/** 工作項目畫好時：先清掉這一張舊的登記。 */
export function resetAnswerSinks(id: number): void {
  sinks.set(id, []);
}

export function addAnswerSink(id: number, sink: AnswerSink): void {
  const list = sinks.get(id) ?? [];
  list.push(sink);
  sinks.set(id, list);
}

/** 這個工作項目現在畫在畫面上的區塊（依畫面上的順序）。 */
export function answerSinks(id: number): AnswerSink[] {
  return (sinks.get(id) ?? []).filter((s) => s.section.isConnected);
}

/** 正在從助理拖出來的文字（不是從助理拖的時候是 null）。 */
let dragging: string | null = null;

export const draggedAnswer = (): string | null => dragging;

export function setDraggedAnswer(text: string | null): void {
  dragging = text;
  document.documentElement.classList.toggle("answer-dragging", text !== null);
}
