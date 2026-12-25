import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, type Settings } from "../settings.ts";
import { resetLosses } from "./settings-reset.ts";

const template: Settings["templates"][number] = { name: "週報", body: "# 週報\n" };

test("恢復預設值前列出會清掉的自訂內容：只列實際有的，並寫出數量", () => {
  assert.deepEqual(resetLosses({ ...DEFAULTS }), []);
  assert.deepEqual(
    resetLosses({
      ...DEFAULTS,
      templates: [template, { ...template, name: "站立會議" }],
      keybindings: { save: "Mod-Alt-s", palette: "F2", "toggle-sidebar": "" },
      spellIgnore: ["oMarker"],
      termIgnore: ["視頻", "質量"],
      adoDefaultProject: "產品",
      localModelUrl: "http://localhost:11434",
    }),
    ["自訂範本 2 個", "自訂快速鍵 3 個", "個人字典裡的字 1 個", "不再提示的詞 2 個", "Azure DevOps 的預設專案與團隊", "地端模型的位址與名稱"],
  );
  // 只改了一般的選項（字型大小、開關）：沒有自己加的東西，不用列。
  assert.deepEqual(resetLosses({ ...DEFAULTS, editorFontSize: 18, autoSave: !DEFAULTS.autoSave }), []);
});
