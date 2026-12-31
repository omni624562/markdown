import assert from "node:assert/strict";
import { test } from "node:test";
import { excludePlan, ignoreChoices } from "./git-exclude.ts";

const ROOT = "C:\\Users\\me\\Documents\\產品";
const p = (rel: string) => `${ROOT}\\${rel.replace(/\//g, "\\")}`;
const changes = [
  { path: p("docs/規格.md"), status: "modified" },
  { path: p(".tools/settings.json"), status: "untracked" },
  { path: p(".tools/agent.json"), status: "untracked" },
  { path: p("notes/個人筆記.md"), status: "untracked" },
  { path: p("notes/會議紀錄.md"), status: "untracked" },
  { path: p("tmp/a/輸出.log"), status: "untracked" },
  { path: p("tmp/b/輸出.log"), status: "untracked" },
  { path: p("AGENTS.md"), status: "untracked" },
];

test("排除：資料夾裡的新檔案全選了就排除整個資料夾（最上層的），其餘一個一個排除；已追蹤的略過", () => {
  const picked = new Set([".tools/settings.json", ".tools/agent.json", "notes/個人筆記.md", "tmp/a/輸出.log", "tmp/b/輸出.log", "docs/規格.md"].map(p));
  const plan = excludePlan(changes, picked, ROOT);
  assert.deepEqual(
    plan.items.map((i) => [i.label, i.kind, i.count, i.path]),
    [
      [".tools/", "dir", 2, p(".tools")],
      ["notes/個人筆記.md", "file", 1, p("notes/個人筆記.md")],
      ["tmp/", "dir", 2, p("tmp")],
    ],
  );
  assert.equal(plan.skipped, 1);
});

test("排除：根目錄的檔案全選了也不會排除整個專案；只選了子資料夾的一部分時排除那個子資料夾", () => {
  const all = new Set(changes.map((c) => c.path));
  assert.deepEqual(excludePlan(changes, all, ROOT).items.map((i) => i.label), [".tools/", "AGENTS.md", "notes/", "tmp/"]);
  assert.deepEqual(excludePlan(changes, new Set([p("tmp/a/輸出.log")]), ROOT).items.map((i) => i.label), ["tmp/a/"]);
  // POSIX 路徑。
  const posix = [{ path: "/notes/tmp/a.log", status: "untracked" }];
  assert.deepEqual(excludePlan(posix, new Set(["/notes/tmp/a.log"]), "/notes").items, [{ path: "/notes/tmp", kind: "dir", label: "tmp/", count: 1 }]);
});

test("加到 .gitignore 的範圍：這個檔案、資料夾、同類型", () => {
  const c = ignoreChoices(p("tmp/a/輸出.log"), ROOT);
  assert.deepEqual(c.file, { path: p("tmp/a/輸出.log"), kind: "file" });
  assert.deepEqual(c.dir, { path: p("tmp/a"), kind: "dir", label: "tmp/a/" });
  assert.deepEqual(c.ext, { path: p("tmp/a/輸出.log"), kind: "ext", label: "*.log" });
  const top = ignoreChoices(p(".env"), ROOT);
  assert.equal(top.dir, null);
  assert.equal(top.ext, null);
});
