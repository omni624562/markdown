import assert from "node:assert/strict";
import { test } from "node:test";
import { hasStructure, htmlToMarkdown, pasteAsMarkdown } from "./html-paste.ts";

test("標題、清單、粗體、連結", () => {
  const md = htmlToMarkdown(
    '<h2>會議記錄</h2><p>這是<strong>重點</strong>，詳見<a href="https://example.com">網站</a>。</p><ul><li>第一項</li><li>第二項</li></ul>',
  );
  assert.equal(md, "## 會議記錄\n\n這是**重點**，詳見[網站](https://example.com)。\n\n- 第一項\n- 第二項");
});

test("Google 文件：外層的 <b> 不是粗體，粗體在 span 的樣式裡", () => {
  const html =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-123"><p dir="ltr"><span style="font-weight:400;">一般</span><span style="font-weight:700;">粗體</span><span style="font-style:italic;">斜體</span></p></b>';
  assert.equal(htmlToMarkdown(html), "一般**粗體***斜體*");
});

test("表格轉成 GFM，第一列當標題列，儲存格中的 | 會跳脫", () => {
  const html =
    "<table><tbody><tr><td>品項</td><td>數量</td></tr><tr><td>蘋果 | 紅</td><td>3</td></tr><tr><td colspan=\"2\">合計</td></tr></tbody></table>";
  assert.equal(htmlToMarkdown(html), "| 品項 | 數量 |\n| --- | --- |\n| 蘋果 \\| 紅 | 3 |\n| 合計 | |");
});

test("腳本、樣式、表單與危險連結一律移除", () => {
  const md = htmlToMarkdown(
    '<p>安全</p><script>alert(1)</script><style>p{}</style><form><input value="x"></form><p><a href="javascript:alert(1)">點我</a></p><img src="file:///C:/tmp/a.png" alt="截圖"><img src="https://example.com/a.png" alt="圖">',
  );
  assert.ok(!md.includes("alert"));
  assert.ok(!md.includes("javascript"));
  assert.ok(!md.includes("file:"));
  assert.match(md, /點我/);
  assert.match(md, /截圖/);
  assert.match(md, /!\[圖\]\(https:\/\/example\.com\/a\.png\)/);
});

test("網路圖片少了 // 的寫法存成標準網址；不是網路圖片的只留替代文字", () => {
  const md = htmlToMarkdown(
    '<p>圖</p><img src="https:evil.example/p.png" alt="甲"><img src="HTTPS://evil.example/q.png" alt="乙"><img src="//evil.example/r.png" alt="丙"><img src="\\\\evil.example\\s.png" alt="丁">',
  );
  assert.match(md, /!\[甲\]\(https:\/\/evil\.example\/p\.png\)/);
  assert.match(md, /!\[乙\]\(https:\/\/evil\.example\/q\.png\)/i);
  assert.ok(!md.includes("r.png") && !md.includes("s.png"), md);
  assert.match(md, /丙/);
  assert.match(md, /丁/);
});

test("Word 清單：拿掉寫死的項目符號", () => {
  const html =
    "<p class=MsoListParagraphCxSpFirst><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp;</span></span>甲</p><p class=MsoListParagraphCxSpLast><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>乙</p>";
  assert.equal(htmlToMarkdown(html), "- 甲\n- 乙");
});

test("編號清單與巢狀清單", () => {
  assert.equal(
    htmlToMarkdown('<ol start="3"><li>甲<ul><li>子項</li></ul></li><li>乙</li></ol>'),
    "3. 甲\n   - 子項\n4. 乙",
  );
});

test("程式碼區塊保留內容與語言", () => {
  assert.equal(
    htmlToMarkdown('<pre><code class="language-js">const a = 1;\n</code></pre>'),
    "```js\nconst a = 1;\n```",
  );
  assert.equal(htmlToMarkdown("<pre>a  b\n  c</pre>"), "```\na  b\n  c\n```");
});

test("只有純文字時不轉換，保留原本的空白", () => {
  assert.equal(hasStructure("<p>只是文字</p>"), false);
  assert.equal(pasteAsMarkdown("<p>只是  文字</p>", "只是  文字"), null);
  assert.equal(pasteAsMarkdown("", "x"), null);
  assert.equal(pasteAsMarkdown("<p><b>粗</b></p>", "粗"), "**粗**");
});

test("可收合區塊保留 <details>／<summary>，裡面照常轉成 Markdown", () => {
  const md = htmlToMarkdown(
    "<p>前面</p><details><summary>本次差異<b>技術</b>追溯 A&amp;B &lt;x&gt;</summary><ul><li>Story：修改前</li></ul></details><p>後面</p>",
  );
  assert.equal(
    md,
    "前面\n\n<details>\n<summary>本次差異技術追溯 A&amp;B &lt;x&gt;</summary>\n\n- Story：修改前\n\n</details>\n\n後面",
  );
  assert.match(htmlToMarkdown('<details open><summary>x</summary><p>y</p></details>'), /^<details open>\n<summary>x<\/summary>\n\ny\n\n<\/details>$/);
});

test("文字裡的網址照原樣留著（不跳脫 _），連結才不會壞掉", () => {
  const url = "https://ado.test/tfs/DC/0a1b/_apis/wit/attachments/9f8e?fileName=COMET_1953533_shared-report_r1.md";
  const md = htmlToMarkdown(`<div>報告已發布：${url}</div>`);
  assert.equal(md, `報告已發布：${url}`);
  // 網址以外的文字照常跳脫。
  assert.equal(htmlToMarkdown("<div>a_b_c *星號*</div>"), "a\\_b\\_c \\*星號\\*");
});

test("沒有文字的連結（標題旁的錨點）拿掉，不會變成 [](#…)", () => {
  const html = '<h2>要做的事<a href="#%e8%a6%81" class="anchor"></a><a href="#%e8%a6%81"></a></h2><p><a href="https://ado.test/x"><img src="https://ado.test/a.png" alt="圖"></a></p>';
  assert.equal(htmlToMarkdown(html, { keepImages: true }), "## 要做的事\n\n[![圖](https://ado.test/a.png)](https://ado.test/x)");
});

test("圖片設定過寬度（TFS 網頁上拖小的）：keepImages 時記在說明文字後面；百分比與貼上時不記", () => {
  const md = (img: string, keepImages = true) => htmlToMarkdown(`<p>${img}</p>`, { keepImages });
  const src = 'src="https://ado.test/a.png"';
  assert.equal(md(`<img ${src} alt="圖" width="600">`), "![圖|600](https://ado.test/a.png)");
  assert.equal(md(`<img ${src} alt="圖" style="height:auto; width:480.4px;">`), "![圖|480](https://ado.test/a.png)");
  assert.equal(md(`<img ${src} style="max-width:300px">`), "![](https://ado.test/a.png)");
  assert.equal(md(`<img ${src} alt="圖" width="50%">`), "![圖](https://ado.test/a.png)");
  assert.equal(md(`<img ${src} alt="圖" width="600">`, false), "![圖](https://ado.test/a.png)");
  assert.equal(md('<img src="file:///C:/a.png" alt="圖" width="600">'), "圖");
});

test("Azure DevOps 的提及：@人名只留文字，工作項目保留連結，只有 #編號 的留文字", () => {
  const url = "https://ado.test/c/_workitems/edit/4302";
  assert.equal(htmlToMarkdown('<a href="#" data-vss-mention="version:2.0,id-2">@李大同</a> 好'), "@李大同 好");
  assert.equal(htmlToMarkdown(`<a href="${url}" data-vss-mention="version:1.0">Task 4302: 設定白名單</a>`), `[Task 4302: 設定白名單](${url})`);
  assert.equal(htmlToMarkdown(`<a href="${url}" data-vss-mention="version:1.0">#4302</a>`), "#4302");
});
