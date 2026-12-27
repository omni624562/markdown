import assert from "node:assert/strict";
import { test } from "node:test";
import katex from "katex";
import { mathmlToOmml, parseXml } from "./math-omml.ts";

/** TeX → OMML，拿掉每個字都有的字型設定，比較好讀。 */
const omml = (tex: string) =>
  mathmlToOmml(katex.renderToString(tex, { output: "mathml", displayMode: true }))
    ?.replace(/<w:rPr>.*?<\/w:rPr>/g, "")
    .replace(/ xml:space="preserve"/g, "");
const r = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;

test("上標、分數、根號", () => {
  assert.equal(omml("c^2"), `<m:oMath><m:sSup><m:e>${r("c")}</m:e><m:sup>${r("2")}</m:sup></m:sSup></m:oMath>`);
  assert.equal(omml("\\frac{a}{b}"), `<m:oMath><m:f><m:num>${r("a")}</m:num><m:den>${r("b")}</m:den></m:f></m:oMath>`);
  assert.equal(omml("\\sqrt{x}"), `<m:oMath><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r("x")}</m:e></m:rad></m:oMath>`);
  assert.equal(omml("\\sqrt[3]{x}"), `<m:oMath><m:rad><m:deg>${r("3")}</m:deg><m:e>${r("x")}</m:e></m:rad></m:oMath>`);
});

test("總和、積分：上下限和後面的運算對象", () => {
  assert.equal(
    omml("\\sum_{i=1}^{n} i"),
    `<m:oMath><m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub>${r("i")}${r("=")}${r("1")}</m:sub><m:sup>${r("n")}</m:sup><m:e>${r("i")}</m:e></m:nary></m:oMath>`,
  );
  assert.match(omml("\\int_0^1 x")!, /<m:chr m:val="∫"\/><m:limLoc m:val="subSup"\/>/);
  // 沒有上下限的：不留空的格子。
  assert.match(omml("\\int f")!, /<m:subHide m:val="1"\/><m:supHide m:val="1"\/>/);
});

test("成對的括號、矩陣、二項式", () => {
  assert.match(omml("\\left( \\frac{1}{2} \\right)")!, /^<m:oMath><m:d><m:dPr><m:begChr m:val="\("\/><m:endChr m:val="\)"\/><\/m:dPr><m:e><m:f>/);
  assert.match(omml("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}")!, /<m:count m:val="2"\/>.*<m:mr><m:e>.*a.*<\/m:e><m:e>.*b.*<\/m:e><\/m:mr><m:mr>/);
  assert.match(omml("\\binom{n}{k}")!, /<m:fPr><m:type m:val="noBar"\/><\/m:fPr>/);
});

test("函數名稱和文字是正體，看不見的運算子不輸出，特殊字元跳脫", () => {
  assert.equal(omml("\\sin x"), `<m:oMath><m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>sin</m:t></m:r>${r("x")}</m:oMath>`);
  assert.match(omml("\\text{最大值}")!, /<m:sty m:val="p"\/><\/m:rPr><m:t>最大值<\/m:t>/);
  assert.equal(omml("a < b \\& c"), `<m:oMath>${r("a")}${r("&lt;")}${r("b")}<m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>&amp;</m:t></m:r>${r("c")}</m:oMath>`);
});

test("字上面的記號、極限", () => {
  assert.match(omml("\\hat{x}")!, /<m:acc><m:accPr><m:chr m:val="\u0302"\/><\/m:accPr><m:e>/);
  assert.match(omml("\\lim_{x \\to 0} f")!, /^<m:oMath><m:limLow><m:e>.*lim.*<\/m:e><m:lim>/);
});

test("不是 MathML、格式不對：回傳 null", () => {
  assert.equal(mathmlToOmml("<span>不是公式</span>"), null);
  assert.equal(mathmlToOmml("<math><mi>x</math>"), null);
  assert.equal(parseXml("<a><b></a>"), null);
});

test("套得很深的公式不會出錯", () => {
  const deep = "\\sqrt{".repeat(200) + "x" + "}".repeat(200);
  assert.ok(omml(deep)!.includes("x"));
});
