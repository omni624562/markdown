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
  assert.match(omml("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}")!, /<m:mcs>(<m:mc><m:mcPr><m:count m:val="1"\/><m:mcJc m:val="center"\/><\/m:mcPr><\/m:mc>){2}<\/m:mcs>.*<m:mr><m:e>.*a.*<\/m:e><m:e>.*b.*<\/m:e><\/m:mr><m:mr>/);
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

/** 一個字的 run：`props` 是字體的設定。 */
const styled = (text: string, props: string) => `<m:r><m:rPr>${props}</m:rPr><m:t>${text}</m:t></m:r>`;

test("指定的字體：雙線體、粗體、書寫體…", () => {
  assert.equal(omml("\\mathbb{R}"), `<m:oMath>${styled("R", '<m:scr m:val="double-struck"/><m:sty m:val="p"/>')}</m:oMath>`);
  assert.equal(omml("\\mathbf{v}"), `<m:oMath>${styled("v", '<m:sty m:val="b"/>')}</m:oMath>`);
  assert.equal(omml("\\mathcal{L}"), `<m:oMath>${styled("L", '<m:scr m:val="script"/><m:sty m:val="p"/>')}</m:oMath>`);
  assert.equal(omml("\\mathfrak{g}"), `<m:oMath>${styled("g", '<m:scr m:val="fraktur"/><m:sty m:val="p"/>')}</m:oMath>`);
  assert.equal(omml("\\boldsymbol{\\alpha}"), `<m:oMath>${styled("α", '<m:sty m:val="bi"/>')}</m:oMath>`);
  assert.equal(omml("\\mathbf{1}"), `<m:oMath>${styled("1", '<m:sty m:val="b"/>')}</m:oMath>`);
  // 沒指定的照舊：一個字母是斜體的變數。
  assert.equal(omml("x"), `<m:oMath>${r("x")}</m:oMath>`);
});

test("分段函數：左邊的大括號包住整個表格，每一欄靠左", () => {
  const out = omml("\\begin{cases} x & x>0 \\\\ -x & x \\le 0 \\end{cases}")!;
  assert.match(out, /^<m:oMath><m:d><m:dPr><m:begChr m:val="\{"\/><m:endChr m:val=""\/><\/m:dPr><m:e><m:m>/);
  assert.equal(out.match(/<m:mcJc m:val="left"\/>/g)?.length, 2);
  assert.doesNotMatch(out, /<m:t>\{<\/m:t>/);
});

test("對齊的多行算式：左欄靠右、右欄靠左，中間不留空隙", () => {
  const out = omml("\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}")!;
  assert.match(out, /<m:mPr><m:cGpRule m:val="3"\/><m:cGp m:val="0"\/><m:mcs>.*<m:mcJc m:val="right"\/>.*<m:mcJc m:val="left"\/>.*<\/m:mcs>/);
});

test("有編號的公式：公式後面接編號，不是表格", () => {
  const out = omml("x \\tag{1}")!;
  assert.doesNotMatch(out, /<m:m>/);
  assert.match(out, /^<m:oMath><m:r><m:t>x<\/m:t><\/m:r>.*<m:t>\(1\)<\/m:t><\/m:r><\/m:oMath>$/);
});

test("顏色只套用在指定的範圍；認不得的顏色不套用", () => {
  const colored = (tex: string) => mathmlToOmml(katex.renderToString(tex, { output: "mathml" }))!;
  const out = colored("\\textcolor{red}{x} + \\textcolor{#0a5}{y} + z");
  assert.match(out, /<w:color w:val="FF0000"\/><\/w:rPr><m:t[^>]*>x</);
  assert.match(out, /<w:color w:val="00AA55"\/><\/w:rPr><m:t[^>]*>y</);
  assert.equal(out.match(/<w:color/g)?.length, 2);
  assert.doesNotMatch(colored("\\textcolor{rebeccapurple}{x}"), /<w:color/);
  // 上一個公式的顏色不會帶到下一個。
  assert.doesNotMatch(colored("x"), /<w:color/);
});

test("刪除線、外框、上下的橫線與大括號", () => {
  assert.equal(
    omml("\\cancel{x}"),
    `<m:oMath><m:borderBox><m:borderBoxPr><m:hideTop m:val="1"/><m:hideBot m:val="1"/><m:hideLeft m:val="1"/><m:hideRight m:val="1"/><m:strikeBLTR m:val="1"/></m:borderBoxPr><m:e>${r("x")}</m:e></m:borderBox></m:oMath>`,
  );
  assert.equal(omml("\\boxed{x}"), `<m:oMath><m:borderBox><m:e>${r("x")}</m:e></m:borderBox></m:oMath>`);
  assert.equal(omml("\\overline{AB}"), `<m:oMath><m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${r("A")}${r("B")}</m:e></m:bar></m:oMath>`);
  assert.equal(omml("\\underline{x}"), `<m:oMath><m:bar><m:barPr><m:pos m:val="bot"/></m:barPr><m:e>${r("x")}</m:e></m:bar></m:oMath>`);
  assert.match(omml("\\underbrace{a+b}_{n}")!, /^<m:oMath><m:limLow><m:e><m:groupChr><m:groupChrPr><m:chr m:val="⏟"\/><m:pos m:val="bot"\/><m:vertJc m:val="top"\/><\/m:groupChrPr><m:e>.*<\/m:e><\/m:groupChr><\/m:e><m:lim>/);
  assert.match(omml("\\overbrace{a}^{m}")!, /^<m:oMath><m:limUpp><m:e><m:groupChr><m:groupChrPr><m:chr m:val="⏞"\/><m:pos m:val="top"\/>/);
});

test("同一列有好幾對括號：各自成對，不會包成一大對", () => {
  const pair = (inner: string) => `<m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr><m:e>${inner}</m:e></m:d>`;
  assert.equal(omml("\\bigl( x \\bigr) + \\bigl( y \\bigr)"), `<m:oMath>${pair(r("x"))}${r("+")}${pair(r("y"))}</m:oMath>`);
  assert.equal(omml("\\bigl( \\bigl( x \\bigr) \\bigr)"), `<m:oMath>${pair(pair(r("x")))}</m:oMath>`);
  assert.match(omml("\\left| x \\right|")!, /<m:begChr m:val="\|"\/><m:endChr m:val="\|"\/>/);
  assert.match(omml("\\left. x \\right|")!, /<m:begChr m:val=""\/><m:endChr m:val="\|"\/>/);
  // 落單的括號照原樣寫出來。
  assert.equal(omml("\\bigr) x"), `<m:oMath>${r(")")}${r("x")}</m:oMath>`);
});
