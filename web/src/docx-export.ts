/**
 * 匯出 Word（.docx）：把核心渲染的 HTML 轉成 Word 的段落、標題、清單、表格、連結與圖片。
 * 中文用微軟正黑體、英文用 Calibri；文件內的 #錨點 連結（例如目錄）轉成 Word 的書籤連結。
 * 這個模組只在網頁版匯出時才載入（docx 套件不小）；桌面版在後端產生（`crates/md-docx`）。
 */
import type { DocxImage } from "./docx-image.ts";
import { sizeImages } from "./plugins/doc-links.ts";
import { t } from "./i18n.ts";
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  LevelFormat,
  Packer,
  ImportedXmlComponent,
  Paragraph,
  type ParagraphChild,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";


export interface DocxOptions {
  title: string;
  /** 圖片網址（相對路徑要先解析）；拿不到時回傳 null，匯出時改成文字說明。 */
  image(src: string): Promise<DocxImage | null>;
  /** 公式換好的 Word 方程式（`<m:oMath>…</m:oMath>`）；沒有時回傳 null，保留 TeX 原文。 */
  math?(tex: string, display: boolean): string | null;
}

const FONT = { ascii: "Calibri", hAnsi: "Calibri", cs: "Calibri", eastAsia: "Microsoft JhengHei" };
const MONO = { ascii: "Consolas", hAnsi: "Consolas", cs: "Consolas", eastAsia: "Microsoft JhengHei" };
/** 圖片最大寬度（像素，約等於 A4 扣掉邊界）。 */
const MAX_IMAGE_WIDTH = 600;
const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

interface Style {
  bold?: boolean;
  italics?: boolean;
  strike?: boolean;
  underline?: boolean;
  highlight?: boolean;
  superScript?: boolean;
  subScript?: boolean;
  code?: boolean;
  link?: boolean;
  /** 文字的顏色（提示區塊的標題）。 */
  color?: string;
}

interface Context {
  /** 引言的層數（左邊縮排加框線）。 */
  quote: number;
  /** 清單的層數（0 表示不在清單裡）。 */
  list: number;
  /** 引言左邊框線的顏色（提示區塊用各自的顏色）；沒有時是灰色。 */
  quoteColor?: string;
}

/** 提示區塊的顏色：和預覽淺色主題的一樣（document.css 的 `--md-note` 等）。桌面版在 md-docx 裡有同一份。 */
const ALERT_COLORS: Record<string, string> = { note: "0969DA", tip: "1A7F37", important: "8250DF", warning: "9A6700", caution: "CF222E" };

const CJK = "\\u2e80-\\u9fff\\u3000-\\u303f\\uff00-\\uffef";
/** HTML 裡的換行：中文字之間直接相連，其他情況換成空白（和瀏覽器顯示一致）。 */
export function softBreaks(text: string): string {
  return text.replace(new RegExp(`(?<=[${CJK}])\\n(?=[${CJK}])`, "g"), "").replace(/\n/g, " ");
}

/** 圖片等比縮小到最大寬度內（像素 → docx 使用的像素單位）。 */
export function fitImage(width: number, height: number, max = MAX_IMAGE_WIDTH): { width: number; height: number } {
  if (width <= max) return { width, height };
  return { width: max, height: Math.round((height * max) / width) };
}

export async function htmlToDocx(html: string, opts: DocxOptions): Promise<Blob> {
  const root = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html").body.firstElementChild! as HTMLElement;
  sizeImages(root);

  // 標題的錨點 → Word 書籤名稱（書籤名稱要以英文字母開頭，所以另外編號）。
  const anchors = new Map<string, string>();
  for (const h of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    if (h.id) anchors.set(h.id, `_h${anchors.size + 1}`);
  }

  const images = new Map<string, DocxImage | null>();
  await Promise.all(
    [...root.querySelectorAll("img")].map(async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (!images.has(src)) images.set(src, null);
      images.set(src, await opts.image(src).catch(() => null));
    }),
  );

  const out: (Paragraph | Table)[] = [];
  let orderedLists = 0;

  const run = (text: string, s: Style) =>
    new TextRun({
      text,
      bold: s.bold,
      italics: s.italics,
      strike: s.strike,
      underline: s.underline || s.link ? {} : undefined,
      highlight: s.highlight ? "yellow" : undefined,
      superScript: s.superScript,
      subScript: s.subScript,
      color: s.link ? "2F6FD6" : s.color,
      font: s.code ? MONO : undefined,
      shading: s.code ? { type: ShadingType.CLEAR, color: "auto", fill: "F2F2F2" } : undefined,
    });

  /** 公式的 Word 方程式（直接放進文件的 XML）；獨立一行的包成方程式段落。 */
  const equation = (el: Element, display: boolean): ParagraphChild | null => {
    const omml = opts.math?.(el.textContent ?? "", display);
    if (!omml) return null;
    // 解析出來的元件寫進文件時就是這段 XML 本身（外面不會多包一層）。
    return ImportedXmlComponent.fromXmlString(display ? `<m:oMathPara>${omml}</m:oMathPara>` : omml) as unknown as ParagraphChild;
  };

  const inline = (node: Node, s: Style): ParagraphChild[] => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = softBreaks(node.textContent ?? "");
      return text ? [run(text, s)] : [];
    }
    if (!(node instanceof Element)) return [];
    const kids = (style: Style) => [...node.childNodes].flatMap((c) => inline(c, style));
    switch (node.tagName.toLowerCase()) {
      case "strong":
      case "b":
        return kids({ ...s, bold: true });
      case "em":
      case "i":
        return kids({ ...s, italics: true });
      case "del":
      case "s":
        return kids({ ...s, strike: true });
      case "u":
      case "ins":
        return kids({ ...s, underline: true });
      case "mark":
        return kids({ ...s, highlight: true });
      case "sup":
        return kids({ ...s, superScript: true });
      case "sub":
        return kids({ ...s, subScript: true });
      case "code":
        return kids({ ...s, code: true });
      case "br":
        return [new TextRun({ break: 1 })];
      case "input":
        return [run((node as HTMLInputElement).hasAttribute("checked") ? "☑ " : "☐ ", s)];
      case "a": {
        if (node.classList.contains("anchor")) return [];
        const href = node.getAttribute("href") ?? "";
        const children = kids({ ...s, link: true });
        if (href.startsWith("#")) {
          let id = href.slice(1);
          try {
            id = decodeURIComponent(id);
          } catch {}
          const anchor = anchors.get(id);
          return anchor ? [new InternalHyperlink({ anchor, children })] : kids(s);
        }
        return /^(https?:|mailto:)/i.test(href) ? [new ExternalHyperlink({ link: href, children })] : kids(s);
      }
      case "img": {
        const src = node.getAttribute("src") ?? "";
        const img = images.get(src);
        if (!img) return [run(t("［圖片：{alt}］", { alt: node.getAttribute("alt") || src }), { ...s, italics: true })];
        // `![說明|400](…)` 指定的寬度（高度依比例）。
        const width = Number(node.getAttribute("width")) || img.width;
        const height = Number(node.getAttribute("height")) || Math.round((img.height * width) / img.width);
        return [new ImageRun({ type: img.type, data: img.data, transformation: fitImage(width, height) })];
      }
      default:
        // 數學公式：換成 Word 的方程式；換不了的保留 TeX 原文。
        if (node.hasAttribute("data-math-style")) return [equation(node, node.getAttribute("data-math-style") === "display") ?? run(node.textContent ?? "", { ...s, italics: true })];
        return kids(s);
    }
  };

  const quoteProps = (ctx: Context) =>
    ctx.quote
      ? {
          indent: { left: 360 * ctx.quote },
          border: { left: { style: BorderStyle.SINGLE, size: 12, color: ctx.quoteColor ?? "D0D0D0", space: 8 } },
        }
      : {};

  const isBlock = (n: Node) =>
    n instanceof Element && /^(p|ul|ol|pre|blockquote|table|h[1-6]|hr|div|section)$/i.test(n.tagName);

  const list = (el: Element, ctx: Context, ordered: boolean) => {
    const instance = ordered ? ++orderedLists : 0;
    const level = Math.min(ctx.list, 8);
    for (const li of el.children) {
      if (li.tagName.toLowerCase() !== "li") continue;
      const task = li.classList.contains("task-list-item");
      const numbering = task ? undefined : { reference: ordered ? "ordered" : "bullet", level, instance };
      const taskIndent = task ? { indent: { left: 360 * (level + 1) + 360 * ctx.quote } } : {};
      let first = true;
      let pending: ParagraphChild[] = [];
      const flush = () => {
        if (!pending.length && !first) return;
        out.push(
          new Paragraph({
            children: pending,
            ...quoteProps(ctx),
            ...(first ? { numbering } : { indent: { left: 360 * (level + 1) } }),
            ...taskIndent,
          }),
        );
        first = false;
        pending = [];
      };
      for (const child of li.childNodes) {
        if (!isBlock(child)) {
          pending.push(...inline(child, {}));
          continue;
        }
        const c = child as Element;
        const tag = c.tagName.toLowerCase();
        if (tag === "p") {
          pending.push(...inline(c, {}));
          flush();
        } else if (tag === "ul" || tag === "ol") {
          if (pending.length || first) flush();
          list(c, { ...ctx, list: ctx.list + 1 }, tag === "ol");
        } else {
          if (pending.length || first) flush();
          block(c, ctx);
        }
      }
      if (pending.length || first) flush();
    }
  };

  const table = (el: Element, ctx: Context) => {
    const rows = [...el.querySelectorAll("tr")].map((tr) => {
      const header = tr.parentElement?.tagName.toLowerCase() === "thead";
      return new TableRow({
        tableHeader: header,
        children: [...tr.children].map((cell) => {
          const align = (cell.getAttribute("style") ?? cell.getAttribute("align") ?? "").match(/(left|center|right)/)?.[1];
          return new TableCell({
            shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "F2F2F2" } : undefined,
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
            children: [
              new Paragraph({
                children: inline(cell, header ? { bold: true } : {}),
                alignment:
                  align === "center" ? AlignmentType.CENTER : align === "right" ? AlignmentType.RIGHT : AlignmentType.LEFT,
                spacing: { after: 0 },
              }),
            ],
          });
        }),
      });
    });
    if (!rows.length) return;
    out.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
    out.push(new Paragraph({ children: [], ...quoteProps(ctx) }));
  };

  const block = (el: Element, ctx: Context): void => {
    const tag = el.tagName.toLowerCase();
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const children = inline(el, {});
      const anchor = anchors.get(el.id);
      out.push(
        new Paragraph({
          heading: HEADINGS[Number(heading[1]) - 1],
          children: anchor ? [new Bookmark({ id: anchor, children })] : children,
        }),
      );
      return;
    }
    switch (tag) {
      case "p":
        out.push(new Paragraph({ children: inline(el, {}), ...quoteProps(ctx) }));
        return;
      case "ul":
      case "ol":
        list(el, ctx, tag === "ol");
        return;
      case "blockquote":
        for (const c of el.children) block(c, { ...ctx, quote: ctx.quote + 1 });
        return;
      // 可收合區塊的標題：Word 沒有這種區塊，當成一行粗體字。
      case "summary":
        out.push(new Paragraph({ children: inline(el, { bold: true }), ...quoteProps(ctx) }));
        return;
      case "pre": {
        const lines = (el.textContent ?? "").replace(/\n$/, "").split("\n");
        lines.forEach((line, i) =>
          out.push(
            new Paragraph({
              children: [new TextRun({ text: line || " ", font: MONO, size: 19 })],
              shading: { type: ShadingType.CLEAR, color: "auto", fill: "F6F8FA" },
              spacing: { before: 0, after: i === lines.length - 1 ? 160 : 0, line: 260 },
              ...quoteProps(ctx),
            }),
          ),
        );
        return;
      }
      case "table":
        table(el, ctx);
        return;
      case "hr":
        out.push(
          new Paragraph({
            children: [],
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "BFBFBF", space: 1 } },
          }),
        );
        return;
      default:
        if (el.hasAttribute("data-math-style")) {
          out.push(
            new Paragraph({ children: [equation(el, true) ?? run(el.textContent ?? "", { italics: true })], alignment: AlignmentType.CENTER }),
          );
          return;
        }
        // 提示區塊（> [!NOTE]）、註腳等容器：裡面的區塊照樣處理，當成引言縮排。
        if (el.classList.contains("markdown-alert")) {
          const kind = [...el.classList].find((c) => c.startsWith("markdown-alert-") && c !== "markdown-alert-title")?.slice("markdown-alert-".length);
          const quoteColor = ALERT_COLORS[kind ?? ""] ?? ALERT_COLORS.note;
          const inner = { ...ctx, quote: ctx.quote + 1, quoteColor };
          for (const c of el.children) {
            // 標題：粗體、提示的顏色（和預覽一樣）。
            if (c.classList.contains("markdown-alert-title")) out.push(new Paragraph({ children: inline(c, { bold: true, color: quoteColor }), ...quoteProps(inner) }));
            else block(c, inner);
          }
          return;
        }
        if ([...el.childNodes].some(isBlock)) {
          for (const c of el.children) block(c, ctx);
          return;
        }
        out.push(new Paragraph({ children: inline(el, {}), ...quoteProps(ctx) }));
    }
  };

  for (const el of root.children) block(el, { quote: 0, list: 0 });

  const bulletChars = ["•", "◦", "▪"];
  const levels = (ordered: boolean) =>
    Array.from({ length: 9 }, (_, i) => ({
      level: i,
      format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
      text: ordered ? `%${i + 1}.` : bulletChars[i % 3],
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 420 * (i + 1), hanging: 300 } } },
    }));
  const headingStyle = (size: number) => ({
    run: { font: FONT, size, bold: true, color: "1F1F1F" },
    paragraph: { spacing: { before: 280, after: 120 } },
  });

  const doc = new Document({
    creator: "oMarker",
    title: opts.title,
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 22, language: { value: "en-US", eastAsia: "zh-TW" } },
          paragraph: { spacing: { after: 120, line: 300 } },
        },
        heading1: headingStyle(36),
        heading2: headingStyle(30),
        heading3: headingStyle(26),
        heading4: headingStyle(24),
        heading5: headingStyle(22),
        heading6: headingStyle(22),
        hyperlink: { run: { color: "2F6FD6", underline: {} } },
      },
    },
    numbering: {
      config: [
        { reference: "bullet", levels: levels(false) },
        { reference: "ordered", levels: levels(true) },
      ],
    },
    sections: [
      {
        properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
        children: out,
      },
    ],
  });
  return Packer.toBlob(doc);
}
