/**
 * 助理「比較兩份文件」的文字處理（不碰畫面，方便測試）：哪些檔案可以比、送出的內容、長度上限、能不能送。
 * 畫面在 app/assistant-compare.ts；送出走助理原本的那一條路（app/assistant.ts 的 `send`）。
 */
import { PROJECT_LIMITS } from "./assistant-text.ts";
import { t } from "./i18n.ts";
import { isInside } from "./paths.ts";

/** 兩份文件加起來最多幾個字（和「問整個專案」一次送出的上限一樣）。超過就不送，不會只送前面一段。 */
export const COMPARE_LIMIT = PROJECT_LIMITS.total;

/** 可以拿來比較的檔案：Markdown、純文字（`text`）與 Word（`word`）；其他的是 null。 */
export function compareKind(name: string): "text" | "word" | null {
  if (/\.(md|markdown|mdown|mkd|txt|text)$/i.test(name)) return "text";
  return /\.docx$/i.test(name) ? "word" : null;
}

/** 要比較的其中一份。 */
export interface CompareSide {
  name: string;
  text: string;
  /** 檔案的路徑；還沒存成檔案的是 null。 */
  path: string | null;
  /** 目前編輯區（或正在看的專案 Office 文件）裡的那一份。 */
  current: boolean;
  /** Azure DevOps 的內容（開著的 Wiki 頁面、附件分頁）：只有地端模型允許讀 Azure DevOps 時可以送。 */
  ado?: boolean;
}

/**
 * 這一份可以送給助理嗎：目前編輯區裡的文件，或允許 AI 的專案資料夾（`root`）裡的檔案。
 * 其他分頁裡還沒存檔的文件、專案外面的檔案、Azure DevOps／GitHub 的頁面都不行。
 */
export function compareAllowed(side: Pick<CompareSide, "path" | "current" | "ado">, root: string | null, adoOk = false): boolean {
  if (side.ado) return adoOk;
  return side.current || (!!side.path && !!root && isInside(side.path, root));
}

/** 給 Claude 的要求：列出實質的差異，不是逐字的差異。 */
export function comparePrompt(): string {
  return t(
    "請比較這兩份文件：<document version=\"old\"> 是舊的版本，<document version=\"new\"> 是新的版本。列出實質的差異，不要逐字比對：改了哪些規定、數字、期限、責任歸屬；新增了哪些段落、刪掉了哪些段落。每一項寫出在哪一節、舊的怎麼寫、新的怎麼寫；只是換句話說、排版或錯字的修改最後用一句話帶過。兩份沒有實質差異時直接說沒有。",
  );
}

/** 送出的訊息：兩份文件（標明新舊與名稱）在前，要求在最後。 */
export function compareContent(old: Pick<CompareSide, "name" | "text">, next: Pick<CompareSide, "name" | "text">, prompt: string): string {
  const block = (version: "old" | "new", doc: Pick<CompareSide, "name" | "text">) =>
    `<document version="${version}" name="${doc.name.replace(/"/g, "'")}">\n${doc.text}\n</document>`;
  return [block("old", old), block("new", next), prompt.trim()].join("\n\n");
}

/** 現在能不能比較；不能時 `reason` 是原因。 */
export type CompareStatus =
  | { ok: true; chars: number }
  | { ok: false; reason: "missing" | "empty-old" | "empty-new" | "same" | "too-long"; chars: number };

/** 兩份都讀到之後（`null` 是還沒選）能不能送：都要有內容、內容不能一模一樣、加起來不能超過上限。 */
export function compareStatus(old: string | null, next: string | null, limit: number = COMPARE_LIMIT): CompareStatus {
  const chars = (old?.length ?? 0) + (next?.length ?? 0);
  if (old === null || next === null) return { ok: false, reason: "missing", chars };
  if (!old.trim()) return { ok: false, reason: "empty-old", chars };
  if (!next.trim()) return { ok: false, reason: "empty-new", chars };
  if (old === next) return { ok: false, reason: "same", chars };
  if (chars > limit) return { ok: false, reason: "too-long", chars };
  return { ok: true, chars };
}
