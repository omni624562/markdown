/**
 * 項目分頁（工作項目、Wiki 頁面、修改紀錄）上方的大標題折行時，短的括號內容不從中間切開：
 * 「…MID-01 【小明 Agent】 …」不會折成「【小」「明 Agent】」。
 * 標題切成片段，成對而且夠短的括號（連同括號本身）包進不換行的 `<span class="title-keep">`，其餘是一般文字。
 * 只改畫面上的大標題：文字內容（`textContent`、選取複製）和原本的標題一模一樣。
 */

/** 標題的一個片段；`keep` 的片段要留在同一行。 */
export interface TitlePiece {
  text: string;
  keep: boolean;
}

/** 括號裡最多幾個字還當成一個整體（不含括號本身）；更長的照舊可以換行，免得整段擠出版面。 */
export const KEEP_LIMIT = 16;

// i18n-ignore（括號本身，不是介面文字）
const PAIRS: Record<string, string> = { "【": "】", "［": "］", "[": "]", "（": "）", "(": ")", "《": "》", "「": "」", "『": "』" };
const BRACKETS = new Set([...Object.keys(PAIRS), ...Object.values(PAIRS)]);
/** 緊接在右括號後面的標點跟著括號走，免得標點自己掉到下一行的開頭。 */
// i18n-ignore
const TRAILING = new Set("，。、：；！？,.:;!?");

/**
 * 把標題切成片段。成對、裡面沒有其他括號、內容 1 到 `limit` 個字的括號是 `keep`；
 * 巢狀的外層、不成對的括號、太長的括號都留在一般文字裡。片段接起來一定等於原字串。
 */
export function splitTitle(title: string, limit = KEEP_LIMIT): TitlePiece[] {
  const chars = Array.from(title);
  const out: TitlePiece[] = [];
  let plain = "";
  const push = (text: string, keep: boolean) => {
    if (text) out.push({ text, keep });
  };
  for (let i = 0; i < chars.length; ) {
    const close = PAIRS[chars[i]];
    let end = -1;
    if (close) {
      for (let j = i + 1; j < chars.length && j <= i + limit + 1; j++) {
        if (chars[j] === close) {
          if (j > i + 1) end = j;
          break;
        }
        if (BRACKETS.has(chars[j])) break;
      }
    }
    if (end < 0) {
      plain += chars[i++];
      continue;
    }
    if (TRAILING.has(chars[end + 1])) end++;
    push(plain, false);
    plain = "";
    push(chars.slice(i, end + 1).join(""), true);
    i = end + 1;
  }
  push(plain, false);
  return out.length ? out : [{ text: title, keep: false }];
}

/** 一段文字的節點：短的括號內容各自一個不換行的 `<span>`，其餘是文字節點（不經過 HTML）。 */
function titleNodes(doc: Document, text: string): Node[] {
  return splitTitle(text).map((piece) => {
    if (!piece.keep) return doc.createTextNode(piece.text);
    const span = doc.createElement("span");
    span.className = "title-keep";
    span.textContent = piece.text;
    return span;
  });
}

/** 把標題畫進元素（取代原本的內容）。 */
export function setTitleText(el: HTMLElement, title: string): void {
  el.replaceChildren(...titleNodes(el.ownerDocument, title));
}

/**
 * 已經畫好的標題：直接在標題底下的文字照樣處理，裡面的元素（標題的錨點、連結、程式碼）不動。
 * 重複呼叫沒有影響（包好的括號已經在 `<span>` 裡）。
 */
export function keepTitleBrackets(el: HTMLElement): void {
  for (const node of [...el.childNodes]) {
    if (node.nodeType !== 3) continue;
    const nodes = titleNodes(el.ownerDocument, node.nodeValue ?? "");
    if (nodes.length > 1 || nodes[0].nodeType !== 3) node.replaceWith(...nodes);
  }
}
