import { test } from "node:test";
import assert from "node:assert/strict";
import { moveFormula, shiftFormula, shiftRef, shiftSqref } from "./sheet-refs.ts";

const insert = (at: number, count = 1) => ({ at, count });
const remove = (at: number, count = 1) => ({ at, count: -count });

test("插入列：插入位置以下的參照往下移，範圍跨過時變大；絕對參照也移動", () => {
  assert.equal(shiftRef("A1", insert(3)), "A1");
  assert.equal(shiftRef("A3", insert(3)), "A4");
  assert.equal(shiftRef("$B$5", insert(3, 2)), "$B$7");
  assert.equal(shiftRef("A2:C4", insert(3)), "A2:C5");
  assert.equal(shiftRef("A3:C4", insert(3)), "A4:C5");
  assert.equal(shiftRef("2:4", insert(3)), "2:5");
  assert.equal(shiftRef("A:C", insert(3)), "A:C");
});

test("刪除列：刪掉的單一格子是 null，範圍縮小，整個刪掉是 null", () => {
  assert.equal(shiftRef("A3", remove(3)), null);
  assert.equal(shiftRef("A5", remove(3)), "A4");
  assert.equal(shiftRef("A2", remove(3)), "A2");
  assert.equal(shiftRef("A2:A6", remove(3, 2)), "A2:A4");
  assert.equal(shiftRef("A3:A6", remove(3, 2)), "A3:A4");
  assert.equal(shiftRef("A1:A4", remove(3, 2)), "A1:A2");
  assert.equal(shiftRef("A3:B4", remove(3, 2)), null);
});

test("公式：只動指到這個工作表的參照，字串、函數名稱、別的工作表、外部活頁簿不動；刪掉的變成 #REF!", () => {
  const f = `SUM(B2:B5)+LOG10(A3)+庫存!C3+'其他 表'!C3+"A3"+[1]庫存!A3`;
  assert.equal(shiftFormula(f, "庫存", true, insert(3)), `SUM(B2:B6)+LOG10(A4)+庫存!C4+'其他 表'!C3+"A3"+[1]庫存!A3`);
  // 在別的工作表上：只動寫了「庫存!」的。
  assert.equal(shiftFormula(f, "庫存", false, insert(3)), `SUM(B2:B5)+LOG10(A3)+庫存!C4+'其他 表'!C3+"A3"+[1]庫存!A3`);
  assert.equal(shiftFormula("'其他 表'!C3*2", "其他 表", false, insert(1)), "'其他 表'!C4*2");
  assert.equal(shiftFormula("A3+A4", "庫存", true, remove(3)), "#REF!+A3");
  assert.equal(shiftFormula("庫存!A3", "庫存", false, remove(3)), "庫存!#REF!");
  // 表格參照、名稱不動。
  assert.equal(shiftFormula("SUM(表格1[數量])+合計", "庫存", true, insert(1)), "SUM(表格1[數量])+合計");
});

test("範圍清單：跟著移動，整個刪掉的拿掉", () => {
  assert.equal(shiftSqref("A1:B2 D5", insert(2)), "A1:B3 D6");
  assert.equal(shiftSqref("A3 D5:D6", remove(3)), "D4:D5");
  assert.equal(shiftSqref("A3", remove(3)), "");
});

test("共用公式搬到別的格子：相對參照位移，絕對參照不變", () => {
  assert.equal(moveFormula("B2*$C$1+C2", 2, 0), "B4*$C$1+C4");
  assert.equal(moveFormula("SUM(A2:A3)", 0, 1), "SUM(B2:B3)");
  assert.equal(moveFormula("$A2+A$2", 1, 1), "$A3+B$2");
  assert.equal(moveFormula(`"A1"&A1`, 1, 0), `"A1"&A2`);
});
