import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyWorkItemLinks,
  hashQuery,
  indentLines,
  insertHash,
  insertLink,
  insertTable,
  insertTrigger,
  linkHashes,
  htmlForAdo,
  stripHeadingAnchors,
  toggleCode,
  toggleInline,
  toggleList,
  workItemLinksIn,
} from "./md-edit.ts";

/** 用 `[` `]` 標出選取範圍，方便看。 */
const show = (e: { text: string; start: number; end: number }) => e.text.slice(0, e.start) + "[" + e.text.slice(e.start, e.end) + "]" + e.text.slice(e.end);
const at = (marked: string): [string, number, number] => {
  const s = marked.indexOf("[");
  const e = marked.indexOf("]") - 1;
  return [marked.replace("[", "").replace("]", ""), s, e];
};

test("粗體：加上、再按一次拿掉；沒選取時插入提示文字並選取", () => {
  assert.equal(show(toggleInline(...at("首頁[圖片]太大"), "**", "粗體")), "首頁**[圖片]**太大");
  assert.equal(show(toggleInline(...at("首頁**[圖片]**太大"), "**", "粗體")), "首頁[圖片]太大");
  assert.equal(show(toggleInline(...at("首頁[**圖片**]太大"), "**", "粗體")), "首頁[圖片]太大");
  assert.equal(show(toggleInline(...at("首頁[]太大"), "**", "粗體")), "首頁**[粗體]**太大");
});

test("斜體不會把粗體的 ** 當成斜體拿掉", () => {
  assert.equal(show(toggleInline(...at("**[圖片]**"), "*", "斜體")), "***[圖片]***");
  assert.equal(show(toggleInline(...at("*[圖片]*"), "*", "斜體")), "[圖片]");
});

test("程式碼：一行以內是行內程式碼，好幾行是程式碼區塊（再按一次拿掉）", () => {
  assert.equal(show(toggleCode(...at("用 [WebP] 格式"), "程式碼")), "用 `[WebP]` 格式");
  const block = toggleCode(...at("[a = 1\nb = 2]"), "程式碼");
  assert.equal(block.text, "```\na = 1\nb = 2\n```");
  assert.equal(toggleCode(block.text, block.start, block.end, "程式碼").text, "a = 1\nb = 2");
});

test("清單：每一行加上記號，編號依序；都是同一種清單時拿掉；另一種清單換掉", () => {
  assert.equal(toggleList(...at("[圖片延遲載入\n壓縮輪播圖]"), "ul").text, "- 圖片延遲載入\n- 壓縮輪播圖");
  assert.equal(toggleList(...at("[圖片延遲載入\n\n壓縮輪播圖]"), "ol").text, "1. 圖片延遲載入\n\n2. 壓縮輪播圖");
  assert.equal(toggleList(...at("[- 圖片\n- 輪播]"), "ul").text, "圖片\n輪播");
  assert.equal(toggleList(...at("[- 圖片\n- 輪播]"), "ol").text, "1. 圖片\n2. 輪播");
  // 只有游標：游標留在同一個字前面。
  const e = toggleList(...at("說明\n圖片[]延遲"), "ul");
  assert.equal(show(e), "說明\n- 圖片[]延遲");
});

test("縮排：每一行加上、拿掉四個空白", () => {
  assert.equal(indentLines(...at("- 圖片\n[- 輪播\n- 量測]"), 1).text, "- 圖片\n    - 輪播\n    - 量測");
  assert.equal(indentLines(...at("- 圖片\n[    - 輪播]"), -1).text, "- 圖片\n- 輪播");
  assert.equal(show(indentLines(...at("- 輪[]播"), 1)), "    - 輪[]播");
  assert.equal(show(indentLines(...at("    - 輪[]播"), -1)), "- 輪[]播");
});

test("連結：選文字時選取網址的提示；選網址時選取連結文字的提示", () => {
  const labels = { text: "連結文字", url: "網址" };
  assert.equal(show(insertLink(...at("記在[版本規劃]"), labels)), "記在[版本規劃]([網址])");
  assert.equal(show(insertLink(...at("記在[https://ado.test/wiki]"), labels)), "記在[[連結文字]](https://ado.test/wiki)");
  assert.equal(show(insertLink(...at("記在[]"), labels)), "記在[[連結文字]](網址)");
});

test("表格：插在游標那一行下面，前後空一行，選取第一個欄位名稱", () => {
  const e = insertTable(...at("說明[]\n下一段"), (n) => `欄位 ${n}`);
  assert.equal(e.text, "說明\n\n| 欄位 1 | 欄位 2 |\n| --- | --- |\n|  |  |\n\n下一段");
  assert.equal(e.text.slice(e.start, e.end), "欄位 1");
  // 空白行：直接放在那一行。
  assert.equal(insertTable(...at("說明\n\n[]"), (n) => `欄位 ${n}`).text, "說明\n\n| 欄位 1 | 欄位 2 |\n| --- | --- |\n|  |  |");
});

test("插入 @、#：前面是英數字時先空一格", () => {
  assert.equal(show(insertTrigger(...at("請[]"), "@")), "請@[]");
  assert.equal(show(insertTrigger(...at("和 Bug[]"), "#")), "和 Bug #[]");
});

test("找出游標前面正在打的 #：行首還沒打字時不算（可能是標題），## 不算", () => {
  assert.deepEqual(hashQuery("和 #首頁", 5), { start: 2, query: "首頁" });
  assert.deepEqual(hashQuery("和 #", 3), { start: 2, query: "" });
  assert.deepEqual(hashQuery("（#42", 4), { start: 1, query: "42" });
  assert.equal(hashQuery("#", 1), null);
  assert.deepEqual(hashQuery("#42", 3), { start: 0, query: "42" });
  assert.equal(hashQuery("## 標題", 2), null);
  assert.equal(hashQuery("網址a#1", 5), null);
  // 中文緊接著 # 可以。
  assert.deepEqual(hashQuery("和#首頁", 4), { start: 1, query: "首頁" });
  assert.equal(hashQuery("和 #首頁 的", 8), null);
  assert.deepEqual(insertHash("和 #首頁 一起", 2, 5, 4302), { text: "和 #4302 一起", caret: 8 });
});

test("存回去時 #編號 換成工作項目連結：連結、程式碼裡的不換，沒選過的不換", () => {
  const links = [{ id: 4302, url: "https://ado.test/c/產品/_workitems/edit/4302" }];
  assert.equal(
    applyWorkItemLinks("<p>和 #4302 一起，#4303 不是</p>", links),
    '<p>和 <a href="https://ado.test/c/產品/_workitems/edit/4302" data-vss-mention="version:1.0">#4302</a> 一起，#4303 不是</p>',
  );
  assert.equal(applyWorkItemLinks("<p><code>#4302</code> a#4302 #43021</p>", links), "<p><code>#4302</code> a#4302 #43021</p>");
  assert.equal(applyWorkItemLinks("<p>#4302</p>", [{ id: 4302, url: "javascript:x" }]), "<p>#4302</p>");
  // 原本的連結讀回來，再存還是連結。
  const html = '<p><a href="https://ado.test/c/_workitems/edit/4302/" data-vss-mention="version:1.0">#4302</a> <a href="https://ado.test">文件</a></p>';
  assert.deepEqual(workItemLinksIn(html), [{ id: 4302, url: "https://ado.test/c/_workitems/edit/4302/" }]);
});

test("預覽：#編號 變成 Markdown 連結，程式碼裡的不換", () => {
  const links = [{ id: 4302, url: "https://ado.test/x/4302" }];
  assert.equal(linkHashes("和 #4302 一起\n`#4302`\n```\n#4302\n```", links), "和 [#4302](https://ado.test/x/4302) 一起\n`#4302`\n```\n#4302\n```");
});

test("# 清單：只看游標前面這一段；前面幾行的 `(#標題)` 連結、Markdown 連結的目標都不算", () => {
  const text = "## 背景[](#%e8%83%8c%e6%99%af)\n\n@王";
  assert.equal(hashQuery(text, text.length), null);
  const link = "看 [說明](#說";
  assert.equal(hashQuery(link, link.length), null);
  const ok = "請看 (#43";
  assert.deepEqual(hashQuery(ok, ok.length), { start: 4, query: "43" });
});

test("存回去之前拿掉標題旁邊的錨點", () => {
  const html = `<h2 id="要做的事">要做的事<a href="#要做的事" aria-label="Link to heading '要做的事'" data-heading-content="要做的事" class="anchor"></a></h2>\n<p><a href="https://ado.test/x">連結</a></p>`;
  assert.equal(stripHeadingAnchors(html), `<h2 id="要做的事">要做的事</h2>\n<p><a href="https://ado.test/x">連結</a></p>`);
});

test("存到 Azure DevOps：圖片的寬度寫成 width，說明文字去掉尺寸", () => {
  assert.equal(htmlForAdo('<p><img src="a.png" alt="圖|600" /></p>'), '<p><img src="a.png" alt="圖" width="600" /></p>');
  assert.equal(htmlForAdo('<img src="a.png" alt="圖 | 600x300">'), '<img src="a.png" alt="圖" width="600" height="300">');
  assert.equal(htmlForAdo('<p><img src="a.png" alt="甲|乙">圖|600</p>'), '<p><img src="a.png" alt="甲|乙">圖|600</p>');
});

test("網頁上提到的「Task 123: 標題」：編輯後存回去還是提及的連結", () => {
  const html = '<div>看 <a href="https://ado.test/c/_workitems/edit/4302" data-vss-mention="version:1.0">Task 4302: 設定白名單</a></div>';
  const links = workItemLinksIn(html);
  assert.deepEqual(links, [{ id: 4302, url: "https://ado.test/c/_workitems/edit/4302" }]);
  assert.equal(
    applyWorkItemLinks('<p>看 <a href="https://ado.test/c/_workitems/edit/4302">Task 4302: 設定白名單</a>、<a href="https://ado.test/x">文件</a></p>', links),
    '<p>看 <a href="https://ado.test/c/_workitems/edit/4302" data-vss-mention="version:1.0">Task 4302: 設定白名單</a>、<a href="https://ado.test/x">文件</a></p>',
  );
});
