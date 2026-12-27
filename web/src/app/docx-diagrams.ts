/**
 * 匯出 Word：把文件裡的 ```mermaid 區塊畫成 PNG，原始碼換成圖片（Word 看不懂 Mermaid）。
 * 畫不出來的（語法錯誤）照原樣留著原始碼；設定關掉流程圖時不換。
 */

import type { DocxImage } from "../docx-image.ts";
import { t } from "../i18n.ts";
import { diagramTitle, mermaidBlocks, pageScale, replaceBlocks, topDown } from "../mermaid-blocks.ts";
import { standaloneSvg, svgToPng } from "../svg-image.ts";
import { app } from "./context.ts";

/** Word 裡圖片最寬 600px：甘特圖照這個寬度畫，字才不會被縮小。 */
const PAPER_WIDTH = 600;
/** 一頁放得下的高度（px）：再高的圖縮到這麼高，不然會超出頁面。 */
const PAPER_HEIGHT = 850;
/** 縮到比這個倍數還小，圖裡的字（原本 12 點）就小於 8 點：橫向的流程圖改成由上往下試試。 */
const READABLE_SCALE = 0.65;

export interface DiagramImages {
  /** 流程圖換成圖片之後的 Markdown。 */
  markdown: string;
  /** 圖片，以 Markdown 裡寫的網址為鍵。 */
  images: Map<string, DocxImage>;
}

export async function diagramsAsImages(markdown: string): Promise<DiagramImages> {
  const images = new Map<string, DocxImage>();
  const blocks = app.settings.value.mermaid ? mermaidBlocks(markdown) : [];
  if (blocks.length === 0) return { markdown, images };
  const { renderMermaid } = await import("../plugins/mermaid.ts");
  const options = { font: getComputedStyle(app.editor.view.contentDOM).fontFamily, background: "#ffffff" };
  const urls: (string | null)[] = [];
  // 一張一張畫：Mermaid 的設定是共用的，同時畫會互相影響。
  for (const [index, block] of blocks.entries()) {
    let url: string | null = null;
    try {
      const draw = async (code: string) => {
        const svg = await renderMermaid(code, undefined, app.blockRemote(), PAPER_WIDTH, true);
        const size = standaloneSvg(svg, options);
        return size && { svg, width: size.width, height: size.height, scale: pageScale(size.width, size.height, PAPER_WIDTH, PAPER_HEIGHT) };
      };
      let drawn = await draw(block.code);
      // 很寬的橫向流程圖縮到頁面寬度後字太小：改成由上往下畫，字比較大才換（只有匯出 Word 這樣，預覽照原本的方向）。
      const upright = drawn && drawn.scale < READABLE_SCALE ? topDown(block.code) : null;
      if (drawn && upright) {
        const other = await draw(upright).catch(() => null);
        if (other && other.scale > drawn.scale) drawn = other;
      }
      if (drawn) {
        const png = await svgToPng(drawn.svg, options);
        // 很高的圖回報小一點的大小：Word 只會把太寬的縮小，太高的會超出頁面。
        const fit = Math.min(1, PAPER_HEIGHT / drawn.height);
        url = `omarker-diagram-${index + 1}.png`;
        images.set(url, { data: new Uint8Array(await png.arrayBuffer()), type: "png", width: Math.round(drawn.width * fit), height: Math.round(drawn.height * fit) });
      }
    } catch {
      // 畫不出來：留著原始碼。
    }
    urls.push(url);
  }
  // 圖片的說明文字（報讀軟體會唸）：圖自己有標題就用標題。
  const alt = (i: number) => diagramTitle(blocks[i].code) ?? t("流程圖");
  return { markdown: replaceBlocks(markdown, blocks, (i) => (urls[i] ? `![${alt(i)}](${urls[i]})` : null)), images };
}
