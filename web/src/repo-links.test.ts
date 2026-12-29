import assert from "node:assert/strict";
import { test } from "node:test";
import { codeBlock, looseJson, isDataFileName, fenceLanguage, isImageName, isReadableFileName, parseImageLink, parseRepoFileLink, repoFileUrl, resolveRepoPath } from "./repo-links.ts";

const base = "https://tfs.corp/tfs/DC";

test("儲存庫裡的 Markdown 檔：路徑、分支", () => {
  const link = parseRepoFileLink(`${base}/%E7%94%A2%E5%93%81/_git/docs?path=%2Fguide%2F%E5%AE%89%E8%A3%9D.md&version=GBrelease%2F1.0&_a=contents`, base);
  assert.deepEqual(link, {
    kind: "git",
    project: "產品",
    repo: "docs",
    path: "/guide/安裝.md",
    version: "release/1.0",
    versionType: "branch",
    name: "安裝.md",
  });
  assert.equal(parseRepoFileLink(`${base}/P/_git/docs?path=/a.md&version=GT v1`, base)?.kind, "git");
  const legacy = parseRepoFileLink(`${base}/_git/docs?path=/README.md`, base);
  assert.equal(legacy?.kind === "git" && legacy.project, "docs", "省略專案時和儲存庫同名");
});

test("不是可以閱讀的檔案或別的伺服器：null", () => {
  assert.equal(parseRepoFileLink(`${base}/P/_git/docs?path=/a.png`, base), null);
  assert.equal(parseRepoFileLink(`${base}/P/_git/docs`, base), null, "沒有 path 是儲存庫首頁");
  assert.equal(parseRepoFileLink(`https://other/tfs/DC/P/_git/docs?path=/a.md`, base), null);
  assert.equal(parseRepoFileLink(`${base}/P/_workitems/edit/1`, base), null);
});

test("工作項目的附件", () => {
  const url = `${base}/P/_apis/wit/attachments/1234-abcd?fileName=%E8%AA%AA%E6%98%8E.md`;
  assert.deepEqual(parseRepoFileLink(url, base), { kind: "attachment", url, name: "說明.md" });
  assert.equal(parseRepoFileLink(`${base}/_apis/wit/attachments/1234?fileName=a.zip`, base), null);
});

test("相對路徑與瀏覽器網址", () => {
  assert.equal(resolveRepoPath("/docs/guide/a.md", "../img/b.png"), "/docs/img/b.png");
  assert.equal(resolveRepoPath("/docs/a.md", "./c%20d.md#x"), "/docs/c d.md");
  assert.equal(resolveRepoPath("/docs/a.md", "https://x/y"), null);
  const link = parseRepoFileLink(`${base}/P/_git/docs?path=/a.md&version=GBmain`, base);
  assert.ok(link && link.kind === "git");
  assert.equal(repoFileUrl(base, link, "/b c.md"), `${base}/P/_git/docs?path=%2Fb%20c.md&version=GBmain`);
});

test("檔名與上色語言", () => {
  assert.ok(isReadableFileName("README"));
  assert.ok(isReadableFileName("config.yml"));
  assert.ok(!isReadableFileName("a.docx"));
  assert.equal(fenceLanguage("a.yml"), "yaml");
  assert.equal(fenceLanguage("a.txt"), "");
  assert.equal(fenceLanguage("a.py"), "py");
});

test("連到伺服器上的圖片：附件、Git 網頁網址、API 網址都認得；文字檔與別的伺服器不算", () => {
  assert.deepEqual(parseImageLink(`${base}/_apis/wit/attachments/1f2e?fileName=S07%20%E7%95%AB%E9%9D%A2.png`, base), {
    kind: "attachment",
    url: `${base}/_apis/wit/attachments/1f2e?fileName=S07%20%E7%95%AB%E9%9D%A2.png`,
    name: "S07 畫面.png",
  });
  assert.deepEqual(parseImageLink(`${base}/%E7%94%A2%E5%93%81/_git/docs?path=%2Fimg%2FS08.jpg&version=GBmain`, base), {
    kind: "git",
    project: "產品",
    repo: "docs",
    path: "/img/S08.jpg",
    version: "main",
    versionType: "branch",
    name: "S08.jpg",
  });
  assert.deepEqual(parseImageLink(`${base}/Contoso/_apis/git/repositories/9a8b/items?path=/.attachments/S07-123.png&download=false`, base), {
    kind: "git",
    project: "Contoso",
    repo: "9a8b",
    path: "/.attachments/S07-123.png",
    version: null,
    versionType: null,
    name: "S07-123.png",
  });
  // 附件網址前面帶專案的編號、檔名是中文（工作項目、Wiki 裡常見的寫法）。
  const named = parseImageLink(`http://tfs/tfs/DC/0a1b2c3d-0000-4000-8000-000000000001/_apis/wit/attachments/9f8e7d6c-0000-4000-8000-000000000002?fileName=%E9%A0%90%E6%9C%9F%E7%95%AB%E9%9D%A2_%E7%94%B3%E8%AB%8B%E4%B8%AD.png`, base);
  assert.equal(named?.kind, "attachment");
  assert.equal(named?.name, "預期畫面_申請中.png");
  assert.equal(parseImageLink(`${base}/P/_git/docs?path=/a.md`, base), null);
  assert.equal(parseImageLink(`${base}/P/_git/docs?path=/a.svg`, base), null, "SVG 不算");
  assert.equal(parseImageLink(`https://other/tfs/DC/P/_git/docs?path=/a.png`, base), null);
  assert.equal(parseRepoFileLink(`${base}/P/_apis/git/repositories/r/items?path=/a.png`, base), null);
  assert.equal(isImageName("S07.PNG"), true);
});

test("codeBlock：文字檔放進程式碼區塊；JSON 重新縮排、跳脫碼還原，不合法的照原樣", () => {
  assert.equal(codeBlock("a.yaml", "a: 1\n"), "```yaml\na: 1\n```");
  assert.equal(codeBlock("findings.json", '{"title":"\\u767b\\u5165","items":[1,2]}'), '```json\n{\n  "title": "登入",\n  "items": [\n    1,\n    2\n  ]\n}\n```');
  // 不是合法的 JSON：照原樣。
  assert.equal(codeBlock("a.json", "{ // 註解\n}"), "```json\n{ // 註解\n}\n```");
  // 內容裡有 ```：圍欄多一個。
  assert.equal(codeBlock("a.txt", "x ``` y"), "````\nx ``` y\n````");
});

test("looseJson：不合法但擠成一行的 JSON 照括號重新縮排；字串、註解原樣", () => {
  assert.equal(looseJson('{"a":1,"b":[1,2,],"c":{},"d":[],}'), '{\n  "a": 1,\n  "b": [\n    1,\n    2,\n    \n  ],\n  "c": {},\n  "d": [],\n  \n}');
  // 字串裡的括號、逗號、跳脫的引號不動。
  assert.equal(looseJson('{"a":"x,{y}[z]:\\"q\\"","b":"尾\\\\"}'), '{\n  "a": "x,{y}[z]:\\"q\\"",\n  "b": "尾\\\\"\n}');
  // 註解留著；沒關的字串、多出來的括號不會出錯。
  assert.equal(looseJson('{"a":1, // 說明\n"b":/* 值 */2}'), '{\n  "a": 1, // 說明\n  "b": /* 值 */\n  2\n}');
  assert.equal(looseJson('{"a":"沒關'), '{\n  "a": "沒關');
  assert.equal(looseJson("]]"), "\n]\n]");
  // 把空白拿掉後內容一樣（只動了空白）。
  const src = `{"items":[${Array.from({ length: 20 }, (_, i) => `{"id":"a-${i}","ok":true,"n":-1.5e3}`).join(",")}],,}`;
  assert.equal(looseJson(src).replace(/\s+/g, ""), src);
});

test("codeBlock：不合法的 JSON 擠成一行時重新縮排，本來分行的照原樣", () => {
  const src = `{"items":[${Array.from({ length: 40 }, (_, i) => `{"id":"a-${i}"}`).join(",")}],}`;
  const block = codeBlock("a.json", src);
  assert.ok(block.split("\n").length > 80, block.slice(0, 80));
  assert.equal(block.replace(/^```json\n|\n```$/g, "").replace(/\s+/g, ""), src);
  const lines = `{\n${Array.from({ length: 60 }, (_, i) => `  "k${i}": ${i}, // 註解`).join("\n")}\n}`;
  assert.equal(codeBlock("a.json", lines), "```json\n" + lines + "\n```");
});

test("isDataFileName：資料、設定檔才算；一般頁名裡常見的 .js、.NET 不算", () => {
  for (const name of ["findings.json", "設定.YAML", "a.yml", "report.xml", "清單.csv"]) assert.ok(isDataFileName(name), name);
  for (const name of ["Node.js", "ASP.NET", "v1.2", "readme.md", "部署說明", "json"]) assert.ok(!isDataFileName(name), name);
});
