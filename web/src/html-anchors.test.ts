import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorsIn, stripTags } from "./html-anchors.ts";
import { hasStructure } from "./html-paste.ts";
import { workItemLinksIn } from "./md-edit.ts";
import { mentionsIn } from "./mentions.ts";

test("找出每個連結的屬性與內容；大小寫、換行、相鄰的都算，<abbr> 不算", () => {
  assert.deepEqual(anchorsIn('<p><A\nhref="x">甲</A><abbr>乙</abbr><a>丙<b>丁</b></a></p>'), [
    { attrs: '\nhref="x"', inner: "甲" },
    { attrs: "", inner: "丙<b>丁</b>" },
  ]);
  assert.deepEqual(anchorsIn("<a>沒有結尾"), []);
  assert.deepEqual(anchorsIn("<a href="), []);
  assert.equal(stripTags("a<b>粗</b> < c"), "a粗 < c");
});

test("很大又很特殊的 HTML 不會讓畫面停住", () => {
  const started = performance.now();
  for (const piece of ["<a>", "<a ", "<a>x", "<", "<a href='#'><"]) {
    const html = piece.repeat(Math.ceil(300_000 / piece.length));
    workItemLinksIn(html);
    mentionsIn(html);
    hasStructure(html);
  }
  const ms = performance.now() - started;
  assert.ok(ms < 3000, `花了 ${Math.round(ms)} 毫秒`);
});
