import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTint, borderCss, colorOf, formatDate, formatNumber, sheetFontPixels, themeOrder } from "./sheet-style.ts";

test("sheetFontPixels：11 點是 13px，太小、太大的字限制在 12～32px", () => {
  assert.equal(sheetFontPixels(11), 13);
  assert.equal(sheetFontPixels(14), 17);
  assert.equal(sheetFontPixels(8), 12);
  assert.equal(sheetFontPixels(20), 24);
  assert.equal(sheetFontPixels(36), 32);
});

test("colorOf：RGB、佈景主題色、索引色、自動", () => {
  assert.equal(colorOf({ rgb: "FFC00000" }), "#C00000");
  assert.equal(colorOf({ rgb: "1f4e79" }), "#1F4E79");
  assert.equal(colorOf({ theme: "4" }), "#4472C4");
  assert.equal(colorOf({ theme: "1" }), "#000000");
  assert.equal(colorOf({ indexed: "10" }), "#FF0000");
  assert.equal(colorOf({ indexed: "64" }), undefined);
  assert.equal(colorOf({ auto: "1" }), undefined);
  assert.equal(colorOf({ rgb: "red;background:url(x)" }), undefined);
});

test("applyTint：正數變淺、負數加深（和 Excel 一樣）", () => {
  assert.equal(applyTint("4472C4", 0.7999816888943144).toUpperCase(), "DAE3F3");
  assert.equal(applyTint("FFFFFF", -0.249977111117893).toUpperCase(), "BFBFBF");
  assert.equal(colorOf({ theme: "0", tint: "-0.1499984740745262" }), "#D9D9D9");
});

test("themeOrder：dk1、lt1、dk2、lt2 對調成 Excel 的編號順序", () => {
  assert.deepEqual(themeOrder(["000000", "FFFFFF", "44546A", "E7E6E6", "A"]), ["FFFFFF", "000000", "E7E6E6", "44546A", "A"]);
});

test("borderCss：框線樣式", () => {
  assert.equal(borderCss("thin", "#FF0000"), "1px solid #FF0000");
  assert.equal(borderCss("medium"), "2px solid #000000");
  assert.equal(borderCss("double"), "3px double #000000");
  assert.equal(borderCss("none"), undefined);
  assert.equal(borderCss(null), undefined);
});

test("formatNumber：千分位、小數位數、百分比、貨幣、負數、科學記號", () => {
  const f = (n: number, code: string) => formatNumber(n, code)?.text;
  assert.equal(f(1234567.891, "#,##0"), "1,234,568");
  assert.equal(f(1234.5, "#,##0.00"), "1,234.50");
  assert.equal(f(0.256, "0%"), "26%");
  assert.equal(f(0.256, "0.0%"), "25.6%");
  assert.equal(f(1500, '[$NT$-404]#,##0'), "NT$1,500");
  assert.equal(f(1500, '"$"#,##0_);\\("$"#,##0\\)'), "$1,500 ");
  assert.equal(f(-1500, '"$"#,##0_);\\("$"#,##0\\)'), "($1,500)");
  assert.equal(f(-3, "0.00"), "-3.00");
  assert.equal(f(0.5, "#.##"), ".5");
  assert.equal(f(12, "0.0#"), "12.0");
  assert.equal(f(7, "000"), "007");
  assert.equal(f(12345, "0.00E+00"), "1.23E+04");
  assert.equal(f(12, '0" 件"'), "12 件");
  assert.equal(f(1234567, "#,##0,"), "1,235");
  assert.deepEqual(formatNumber(-5, "#,##0;[Red]-#,##0"), { text: "-5", color: "#FF0000" });
  assert.equal(formatNumber(5, "General"), null);
  assert.equal(formatNumber(5, "@"), null);
  assert.equal(formatNumber(0.5, "# ?/?"), null);
});

test("formatDate：照格式代碼顯示日期與時間", () => {
  const day = 46224; // 2026/07/21（星期二）
  assert.equal(formatDate(day, "yyyy/m/d"), "2026/7/21");
  assert.equal(formatDate(day, "yyyy-mm-dd"), "2026-07-21");
  assert.equal(formatDate(day, 'm"月"d"日"'), "7月21日");
  assert.equal(formatDate(day, "yyyy/mm/dd (aaa)"), "2026/07/21 (二)");
  assert.equal(formatDate(day, "ddd, mmm d"), "Tue, Jul 21");
  assert.equal(formatDate(day + 0.5625, "hh:mm"), "13:30");
  assert.equal(formatDate(day + 0.5625, "h:mm AM/PM"), "1:30 PM");
  assert.equal(formatDate(day + 0.5625, "上午/下午 hh:mm"), "下午 01:30");
  assert.equal(formatDate(day + 0.5625, "yyyy/m/d h:mm:ss"), "2026/7/21 13:30:00");
  assert.equal(formatDate(day, "[$-404]e/m/d"), "2026/7/21");
});
