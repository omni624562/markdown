import assert from "node:assert/strict";
import { test } from "node:test";
import katex from "katex";
import { restoreEquations } from "./docx-import.ts";
import { mathmlToOmml } from "./math-omml.ts";
import { ommlToTex } from "./omml-tex.ts";

const m = (body: string) => `<m:oMath>${body}</m:oMath>`;
const r = (text: string, props = "") => `<m:r>${props ? `<m:rPr>${props}</m:rPr>` : ""}<m:t>${text}</m:t></m:r>`;
/** oMarker 自己匯出、再讀回來。 */
const roundTrip = (tex: string) => ommlToTex(mathmlToOmml(katex.renderToString(tex, { output: "mathml", displayMode: true }))!);

test("Word 自己打的：整段文字一個 run，符號換成指令", () => {
  assert.equal(ommlToTex(m(r("x+y≤α×2"))), "x+y\\le\\alpha\\times2");
  assert.equal(ommlToTex(m(r("αx"))), "\\alpha x");
  assert.equal(ommlToTex(m(r("a_1 &amp; 50%"))), "a\\_1\\ \\&\\ 50\\%");
});

test("分數、根號、上下標", () => {
  assert.equal(ommlToTex(m(`<m:f><m:num>${r("a")}</m:num><m:den>${r("b+1")}</m:den></m:f>`)), "\\frac{a}{b+1}");
  assert.equal(ommlToTex(m(`<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r("x")}</m:e></m:rad>`)), "\\sqrt{x}");
  assert.equal(ommlToTex(m(`<m:rad><m:deg>${r("3")}</m:deg><m:e>${r("x")}</m:e></m:rad>`)), "\\sqrt[3]{x}");
  assert.equal(ommlToTex(m(`<m:sSup><m:e>${r("c")}</m:e><m:sup>${r("2")}</m:sup></m:sSup>`)), "c^2");
  assert.equal(ommlToTex(m(`<m:sSubSup><m:e>${r("x+1")}</m:e><m:sub>${r("ij")}</m:sub><m:sup>${r("2")}</m:sup></m:sSubSup>`)), "{x+1}_{ij}^2");
});

test("總和、積分、函數、極限", () => {
  assert.equal(ommlToTex(m(`<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r("i=1")}</m:sub><m:sup>${r("n")}</m:sup><m:e>${r("i")}</m:e></m:nary>`)), "\\sum_{i=1}^{n} i");
  // 沒寫符號的是積分；藏起來的上下限不輸出。
  assert.equal(ommlToTex(m(`<m:nary><m:naryPr><m:subHide m:val="1"/><m:supHide m:val="on"/></m:naryPr><m:sub/><m:sup/><m:e>${r("f")}</m:e></m:nary>`)), "\\int f");
  assert.equal(ommlToTex(m(`<m:func><m:fName>${r("sin", '<m:sty m:val="p"/>')}</m:fName><m:e>${r("x")}</m:e></m:func>`)), "\\sin x");
  assert.equal(ommlToTex(m(`<m:limLow><m:e>${r("lim", '<m:sty m:val="p"/>')}</m:e><m:lim>${r("x→0")}</m:lim></m:limLow>`)), "\\lim_{x\\to0}");
});

test("括號、矩陣、分段函數", () => {
  assert.equal(ommlToTex(m(`<m:d><m:e>${r("x")}</m:e></m:d>`)), "\\left( x \\right)");
  assert.equal(ommlToTex(m(`<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val=""/></m:dPr><m:e>${r("x")}</m:e></m:d>`)), "\\left[ x \\right.");
  const matrix = `<m:m><m:mr><m:e>${r("a")}</m:e><m:e>${r("b")}</m:e></m:mr><m:mr><m:e>${r("c")}</m:e><m:e>${r("d")}</m:e></m:mr></m:m>`;
  assert.equal(ommlToTex(m(`<m:d><m:e>${matrix}</m:e></m:d>`)), "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}");
  assert.equal(ommlToTex(m(`<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr><m:e>${matrix}</m:e></m:d>`)), "\\begin{cases} a & b \\\\ c & d \\end{cases}");
  assert.equal(ommlToTex(m(matrix)), "\\begin{matrix} a & b \\\\ c & d \\end{matrix}");
});

test("字體、文字、顏色", () => {
  assert.equal(ommlToTex(m(r("R", '<m:scr m:val="double-struck"/><m:sty m:val="p"/>'))), "\\mathbb{R}");
  assert.equal(ommlToTex(m(r("v", '<m:sty m:val="b"/>'))), "\\mathbf{v}");
  assert.equal(ommlToTex(m(r("d", '<m:sty m:val="p"/>') + r("x"))), "\\mathrm{d}x");
  assert.equal(ommlToTex(m(r("最大值 50%", '<m:sty m:val="p"/>'))), "\\text{最大值 50\\%}");
  assert.equal(ommlToTex(m(`<m:r><w:rPr><w:color w:val="FF0000"/></w:rPr><m:t>x</m:t></m:r>`)), "\\textcolor{#ff0000}{x}");
});

test("方程式段落、不是方程式的內容", () => {
  assert.equal(ommlToTex(`<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>${m(r("x"))}</m:oMathPara>`), "x");
  assert.equal(ommlToTex(`<m:oMathPara>${m(r("a"))}${m(r("b"))}</m:oMathPara>`), "\\begin{gathered} a \\\\ b \\end{gathered}");
  assert.equal(ommlToTex(m("")), null);
  assert.equal(ommlToTex("<w:p>不是方程式</w:p>"), null);
  assert.equal(ommlToTex("<m:oMath><m:r>"), null);
});

test("oMarker 匯出的再讀回來：KaTeX 都能再畫出來，常見的寫法一樣", () => {
  assert.equal(roundTrip("E = mc^2"), "E=mc^2");
  assert.equal(roundTrip("\\frac{a}{b} + \\sqrt{x^2 + y^2} = \\sum_{i=1}^{n} i"), "\\frac{a}{b}+\\sqrt{x^2+y^2}=\\sum_{i=1}^{n} i");
  assert.equal(roundTrip("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}"), "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}");
  assert.equal(roundTrip("\\binom{n}{k}"), "\\binom{n}{k}");
  assert.equal(roundTrip("\\sin x \\le \\text{最大值}"), "\\sin x\\le\\text{最大值}");
  for (const tex of ["\\int_0^1 x\\,dx", "\\left( \\frac{1}{2} \\right)", "\\hat{x} + \\vec{v}", "\\sqrt[3]{x}", "\\lim_{x \\to 0} f(x)", "\\alpha x + \\beta", "a \\& b \\% c", "\\overline{AB}", "\\sqrt{".repeat(100) + "x" + "}".repeat(100)]) {
    const back = roundTrip(tex)!;
    assert.doesNotThrow(() => katex.renderToString(back, { throwOnError: true, strict: "ignore" }), back);
  }
});

test("記號換回公式：自己一行的方程式段落是區塊，其他是行內", () => {
  const eqs = [
    { tex: "a", display: false },
    { tex: "b", display: true },
    { tex: "c", display: true },
  ];
  const mark = (i: number) => `\ue000${i}\ue001`;
  assert.equal(restoreEquations(`前 ${mark(0)} 後\n\n${mark(1)}\n\n- 清單 ${mark(2)}\n  ${mark(1)}\n${mark(9)}`, eqs), "前 $a$ 後\n\n$$\nb\n$$\n\n- 清單 $c$\n  $$\n  b\n  $$\n");
  assert.equal(restoreEquations("沒有公式", []), "沒有公式");
});
