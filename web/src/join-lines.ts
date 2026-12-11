/**
 * 「合併選取的行…」（不碰畫面，方便測試）：把好幾行用自訂的符號接成一行。
 * 每行前後的空白去掉、空白行略過；連接符號裡的 `\t` 是 Tab、`\n` 是換行、`\\` 是反斜線。
 */

/** 連接符號：`\t`、`\n`、`\\` 換成實際的字元，其他照原樣（空白也保留）。 */
export function separatorText(input: string): string {
  return input.replace(/\\([tn\\])/g, (_, c: string) => (c === "t" ? "\t" : c === "n" ? "\n" : "\\"));
}

/** 要合併的行（去掉前後空白、略過空白行）。 */
export function linesToJoin(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 用 `separator`（已經換成實際字元）把這些行接成一行。 */
export function joinLines(text: string, separator: string): string {
  return linesToJoin(text).join(separator);
}
