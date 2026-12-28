/**
 * 匯入 Word（.docx）：用 mammoth 轉成 HTML，再用和智慧貼上相同的轉換器變成 Markdown。
 * 保留標題、清單、表格、粗體、斜體、底線、螢光、刪除線、連結與圖片；方程式換成 `$…$`、`$$…$$`。
 */
import mammoth from "mammoth";
import { htmlToMarkdown } from "./html-paste.ts";
import { t } from "./i18n.ts";
import { ommlToTex } from "./omml-tex.ts";
import { isCompoundFile, protectedMessage, zipUncompressedSize } from "./zip-size.ts";

/** 解壓縮後超過這個大小就不匯入（正常的 Word 檔，連圖片也很少超過幾百 MB）。 */
const MAX_UNCOMPRESSED = 500 * 1024 * 1024;

/** 圖片：回傳要寫進 Markdown 的網址（例如存好的 `assets/…png`，或 data: 網址）。 */
export type SaveImage = (data: Uint8Array, contentType: string) => Promise<string>;

/** Word 的樣式名稱（英文版與中文版）對應到 HTML。中文樣式名稱是 Word 的資料，不翻譯。 */
const STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='標題'] => h1:fresh", // i18n-ignore
  "p[style-name='Subtitle'] => h2:fresh",
  "p[style-name='副標題'] => h2:fresh", // i18n-ignore
  ...[1, 2, 3, 4, 5, 6].map((n) => `p[style-name='標題 ${n}'] => h${n}:fresh`), // i18n-ignore
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='引文'] => blockquote:fresh", // i18n-ignore
  "p[style-name='Intense Quote'] => blockquote:fresh",
  "u => u",
  "highlight => mark",
  "strike => del",
];

export interface ImportResult {
  markdown: string;
  /** 沒辦法完整轉換的地方（例如不認得的樣式）。 */
  warnings: string[];
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Word 檔用 mammoth 轉成 HTML（圖片交給 `saveImage` 決定網址）；`html` 還沒整理過，顯示前要經過 office-html.ts 的白名單。 */
export async function docxToHtml(data: ArrayBuffer, saveImage: SaveImage): Promise<{ html: string; messages: { type: string; message: string }[] }> {
  const size = zipUncompressedSize(data);
  if (size === null && isCompoundFile(data)) throw new Error(protectedMessage());
  if (size === null) throw new Error(t("這不是有效的 Word（.docx）檔案"));
  if (size > MAX_UNCOMPRESSED) throw new Error(t("這個 Word 檔解壓縮後太大，可能是損毀或惡意的檔案，已取消匯入"));
  const result = await mammoth.convertToHtml(
    { arrayBuffer: data },
    {
      styleMap: STYLE_MAP,
      convertImage: mammoth.images.imgElement(async (image) => {
        const src = await saveImage(base64ToBytes(await image.read("base64")), image.contentType);
        return { src };
      }),
    },
  );
  return { html: result.value, messages: result.messages };
}

/** 方程式的記號：mammoth 不認得方程式，先把它換成一段帶記號的文字，轉成 Markdown 之後再換成 TeX。用私人使用區的字元，不會和內文撞在一起。 */
const MARK_OPEN = "\ue000";
const MARK_CLOSE = "\ue001";
const MARKED = new RegExp(`${MARK_OPEN}(\\d+)${MARK_CLOSE}`, "g");
const MARKED_ALONE = new RegExp(`^(\\s*)${MARK_OPEN}(\\d+)${MARK_CLOSE}\\s*$`);
const EQUATION = /<m:oMathPara>[\s\S]*?<\/m:oMathPara>|<m:oMath>[\s\S]*?<\/m:oMath>/g;

export interface Equation {
  tex: string;
  /** 獨立一行的方程式（Word 的方程式段落）。 */
  display: boolean;
}

/**
 * 把 Word 檔正文裡的方程式換成記號，回傳換好的檔案和每個記號對應的 TeX。
 * 沒有方程式、或讀不了時回傳原來的檔案（和以前一樣：方程式不匯入）。
 */
export async function extractEquations(data: ArrayBuffer): Promise<{ data: ArrayBuffer; equations: Equation[] }> {
  const equations: Equation[] = [];
  try {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(data);
    const xml = await zip.file("word/document.xml")?.async("string");
    if (!xml || !xml.includes("<m:oMath")) return { data, equations };
    // 內文本來就有記號用的字元時先拿掉，才不會被當成方程式。
    const replaced = xml
      .replaceAll(MARK_OPEN, "")
      .replaceAll(MARK_CLOSE, "")
      .replace(EQUATION, (omml) => {
        const tex = ommlToTex(omml);
        if (!tex) return "";
        equations.push({ tex, display: omml.startsWith("<m:oMathPara>") });
        return `<w:r><w:t xml:space="preserve">${MARK_OPEN}${equations.length - 1}${MARK_CLOSE}</w:t></w:r>`;
      });
    if (!equations.length) return { data, equations };
    zip.file("word/document.xml", replaced);
    return { data: await zip.generateAsync({ type: "arraybuffer", compression: "STORE" }), equations };
  } catch {
    return { data, equations: [] };
  }
}

/** 把 Markdown 裡的記號換成公式：自己一行的方程式段落是 `$$…$$`，其他的是行內的 `$…$`。 */
export function restoreEquations(markdown: string, equations: Equation[]): string {
  if (!equations.length) return markdown;
  return markdown
    .split("\n")
    .map((line) => {
      const alone = MARKED_ALONE.exec(line);
      const eq = alone ? equations[Number(alone[2])] : undefined;
      if (alone && eq?.display) return `${alone[1]}$$\n${alone[1]}${eq.tex}\n${alone[1]}$$`;
      return line.replace(MARKED, (_, i: string) => (equations[Number(i)] ? `$${equations[Number(i)].tex}$` : ""));
    })
    .join("\n");
}

export async function docxToMarkdown(data: ArrayBuffer, saveImage: SaveImage): Promise<ImportResult> {
  // 檔案的檢查（大小、是不是 Word 檔）在 docxToHtml 裡；這裡先看過一次，有問題的檔案不用解開來找方程式。
  const size = zipUncompressedSize(data);
  const prepared = size !== null && size <= MAX_UNCOMPRESSED ? await extractEquations(data) : { data, equations: [] };
  const result = await docxToHtml(prepared.data, saveImage);
  const markdown = restoreEquations(htmlToMarkdown(result.html, { keepImages: true }), prepared.equations);
  const warnings = result.messages
    .filter((m) => m.type === "warning")
    .map((m) => m.message)
    // 樣式沒有對應時 mammoth 會改成一般段落，這種不用特別提醒。
    .filter((m) => !/Unrecognised (paragraph|run) style/i.test(m));
  return { markdown: `${markdown}\n`, warnings };
}

/** 圖片類型對應的副檔名（存檔用）。 */
export function imageExtension(contentType: string): string | null {
  const ext: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/bmp": "bmp",
  };
  return ext[contentType.toLowerCase()] ?? null;
}
