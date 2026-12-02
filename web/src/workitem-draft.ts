/**
 * 助理的「轉成工作項目草稿」：把回答拆成工作項目的標題與描述（不碰畫面，方便測試）。
 *
 * 提示裡規定的格式是第一行 `# 標題`、空一行後是描述（見 assistant-text.ts 的 `workitem` 動作）。
 * 模型沒照格式回答時不猜：整段當描述、標題留空，讓使用者在建立的表單裡自己填。
 */

/** 工作項目標題的長度上限（和建立工作項目的表單一樣）。 */
export const WORK_ITEM_TITLE_MAX = 255;

export interface WorkItemDraft {
  /** 標題；回答沒照格式時是空字串。 */
  title: string;
  /** 描述（Markdown）。 */
  description: string;
}

/** 整份回答包在一個程式碼框裡時拿掉外框（不管標的是什麼語言）。 */
function unfence(text: string): string {
  const m = /^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1[ \t]*\s*$/.exec(text);
  return m ? m[2] : text;
}

/** 標題那一行的文字：拿掉結尾的 #、前後的粗體記號、「標題：」這種前綴。 */
function cleanTitle(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/, "")
    .trim()
    .replace(/^(?:標題|title)\s*[:：]\s*/i, "")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .trim()
    .slice(0, WORK_ITEM_TITLE_MAX);
}

/**
 * 把助理的回答拆成標題與描述：第一個有字的行是 `# 標題` 才算有標題，其餘是描述。
 * 其他情況（前面有說明、用了別層的標題、沒有標題）整段當描述，標題留空。
 */
export function parseWorkItemDraft(answer: string): WorkItemDraft {
  const text = unfence(answer.replace(/\r\n?/g, "\n")).trim();
  if (!text) return { title: "", description: "" };
  const lines = text.split("\n");
  const m = /^ {0,3}#[ \t]+(\S.*)$/.exec(lines[0]);
  const title = m ? cleanTitle(m[1]) : "";
  if (!title) return { title: "", description: text };
  return { title, description: lines.slice(1).join("\n").trim() };
}
