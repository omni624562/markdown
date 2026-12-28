import assert from "node:assert/strict";
import { test } from "node:test";
import { opensInBrowser } from "./external-links.ts";

const base = "https://ado.test/tfs/DC";

test("外部網址用瀏覽器開", () => {
  assert.equal(opensInBrowser("https://contoso.sharepoint.com/sites/team/Shared%20Documents/report.xlsx", base), true);
  assert.equal(opensInBrowser("http://example.com/", base), true);
  assert.equal(opensInBrowser("HTTPS://example.com/a", base), true);
});

test("不是網址的不算：文件內的錨點、相對路徑、寄信", () => {
  assert.equal(opensInBrowser("#安裝", base), false);
  assert.equal(opensInBrowser("docs/guide.md", base), false);
  assert.equal(opensInBrowser("mailto:someone@example.com", base), false);
  assert.equal(opensInBrowser("", base), false);
});

test("連線中伺服器上 oMarker 自己會開的：不算", () => {
  assert.equal(opensInBrowser(`${base}/產品/_workitems/edit/42`, base), false);
  assert.equal(opensInBrowser(`${base}/P/_apis/wit/attachments/x1?fileName=report.xlsx`, base), false);
  assert.equal(opensInBrowser(`${base}/P/_git/docs?path=/a.md&version=GBmain`, base), false);
});

test("同一台伺服器上 oMarker 不會開的頁面、別台伺服器上長得像的網址：用瀏覽器開", () => {
  assert.equal(opensInBrowser(`${base}/P/_build/results?buildId=1`, base), true);
  assert.equal(opensInBrowser("https://other.test/tfs/DC/P/_workitems/edit/42", base), true);
  assert.equal(opensInBrowser("https://other.test/tfs/DC/P/_apis/wit/attachments/x1?fileName=a.xlsx", base), true);
});

test("沒有連線（或網頁版）：所有外部網址都用瀏覽器開", () => {
  assert.equal(opensInBrowser(`${base}/P/_workitems/edit/42`, null), true);
  assert.equal(opensInBrowser("#a", null), false);
});
