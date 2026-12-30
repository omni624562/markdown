import assert from "node:assert/strict";
import { test } from "node:test";
import { movedPath } from "./session.ts";

test("movedPath：資料夾裡的路徑換到新資料夾，其他的不動", () => {
  const from = "C:\\Users\\me\\Documents\\筆記";
  const to = "C:\\Users\\me\\Documents\\工作筆記";
  assert.equal(movedPath(`${from}\\週報\\十月.md`, from, to), `${to}\\週報\\十月.md`);
  assert.equal(movedPath(from, from, to), to);
  // Windows 的路徑不分大小寫，兩種分隔字元都認。
  assert.equal(movedPath("c:/users/me/documents/筆記/a.md", from, to), `${to}/a.md`);
  // 名稱開頭一樣的另一個資料夾不算在裡面。
  assert.equal(movedPath(`${from}本\\a.md`, from, to), `${from}本\\a.md`);
  assert.equal(movedPath("D:\\別處\\a.md", from, to), "D:\\別處\\a.md");
  assert.equal(movedPath("/home/me/筆記/a.md", "/home/me/筆記/", "/home/me/新"), "/home/me/新/a.md");
});
