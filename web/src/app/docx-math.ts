/**
 * 匯出 Word：把文件裡的公式換成 Word 的方程式（KaTeX 先轉成 MathML，再轉成 OMML）。
 * 語法有錯、換不了的公式不在結果裡（匯出時保留 TeX 原文）；設定關掉公式時一個都不換。
 */

import type { DocxMathData } from "../desktop.ts";
import { mathmlToOmml } from "../math-omml.ts";
import { app } from "./context.ts";

export interface DocxMath {
  /** 文件裡所有換得了的公式（桌面版交給後端）。 */
  list: DocxMathData[];
  /** 查一個公式的方程式；沒有時回傳 null。 */
  find(tex: string, display: boolean): string | null;
}

/** `html`：文件渲染出來的 HTML（公式是 `<span data-math-style="inline|display">TeX</span>`）。 */
export async function mathForDocx(html: string): Promise<DocxMath> {
  const found = new Map<string, DocxMathData>();
  const key = (tex: string, display: boolean) => `${display ? "$$" : "$"}${tex.trim()}`;
  const result: DocxMath = { list: [], find: (tex, display) => found.get(key(tex, display))?.omml ?? null };
  if (!app.settings.value.math || !html.includes("data-math-style")) return result;
  const { default: katex } = await import("katex");
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const el of doc.querySelectorAll<HTMLElement>("[data-math-style]")) {
    const tex = el.textContent ?? "";
    const display = el.dataset.mathStyle === "display";
    if (found.has(key(tex, display))) continue;
    try {
      // 和預覽一樣的限制：不允許 \href 等可能帶入連結或 HTML 的指令。語法有錯時丟出例外，這個公式就不換。
      const mathml = katex.renderToString(tex.trim(), { displayMode: display, output: "mathml", throwOnError: true, trust: false, strict: "ignore" });
      const omml = mathmlToOmml(mathml);
      if (omml) found.set(key(tex, display), { tex, display, omml });
    } catch {
      // 保留 TeX 原文。
    }
  }
  result.list = [...found.values()];
  return result;
}
