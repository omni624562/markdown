/**
 * 設定「流程圖的連線」「心智圖的方向」（plugins/mermaid.ts）：預設是直角轉彎、左右展開；在設定裡改成曲線、
 * 往下展開之後馬上重畫，改回來也一樣；圖裡自己寫的設定優先。深色模式的圓餅圖每一塊顏色分得清楚；
 * 甘特圖的字不會被縮得比內文小很多。先執行 `npm run build`，再 `npm run test:e2e`。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { open, runCommand, setText } from "./helpers.mjs";

const fence = (...lines) => ["```mermaid", ...lines, "```", ""];
const DOC = [
  ...fence("flowchart LR", "  A[資料來源] --> B[控制器]", "  B --> C[結果]", "  C --> A"),
  ...fence("mindmap", "  root((產品))", "    編輯", "      即時預覽", "    整合", "      Git", "      Wiki"),
  ...fence("---", "config:", "  curve: basis", "---", "flowchart LR", "  甲 --> 乙", "  乙 --> 丙", "  丙 --> 甲"),
].join("\n");

/** 每張圖：有幾條曲線的連線；`down` 是第二個標籤在第一個的正下方（心智圖往下展開時，子節點在根的下面）。 */
const look = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#preview figure.mermaid-diagram > svg")].map((svg) => {
      const [root, child] = [...svg.querySelectorAll("text")].map((x) => x.getBoundingClientRect());
      return { curved: [...svg.querySelectorAll(".edge path:not(.marker)")].filter((p) => /C/.test(p.getAttribute("d"))).length, down: child.top > root.bottom };
    }),
  );
const drawn = (page) => page.waitForFunction(() => document.querySelectorAll("#preview figure.mermaid-diagram > svg").length === 3, null, { timeout: 30000 });
/** 在設定裡搜尋 `word` 找到那一項，再選 `value`。 */
const choose = async (page, word, key, value) => {
  await page.locator("dialog[open] input.settings-search").fill(word);
  await page.locator(`dialog[open] select[data-key=${key}]`).selectOption(value);
};

test("預設：直角轉彎、心智圖左右展開；圖裡自己寫曲線的照圖裡的", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  await page.click('button[data-view="split"]');
  await drawn(page);
  const [flow, mind, own] = await look(page);
  assert.equal(flow.curved, 0);
  assert.equal(mind.down, false);
  assert.ok(own.curved > 0, "圖裡寫了 curve: basis");
  assert.deepEqual(errors, []);
  await context.close();
});

test("在設定裡改成曲線、往下展開：馬上重畫；改回預設也一樣", async () => {
  const { page, context, errors } = await open();
  await setText(page, DOC);
  await page.click('button[data-view="split"]');
  await drawn(page);
  await runCommand(page, "設定");
  await choose(page, "心智圖", "mindmapLayout", "layered");
  await choose(page, "流程圖的連線", "diagramCurve", "basis");
  await page.waitForFunction(() => /C/.test(document.querySelector("#preview figure.mermaid-diagram > svg .edge path:not(.marker)")?.getAttribute("d") ?? ""), null, { timeout: 15000 });
  await drawn(page);
  let [flow, mind] = await look(page);
  assert.ok(flow.curved > 0);
  assert.equal(mind.down, true);

  await choose(page, "心智圖", "mindmapLayout", "tree");
  await choose(page, "流程圖的連線", "diagramCurve", "rounded");
  await page.waitForFunction(() => !/C/.test(document.querySelector("#preview figure.mermaid-diagram > svg .edge path:not(.marker)")?.getAttribute("d") ?? "C"), null, { timeout: 15000 });
  await drawn(page);
  [flow, mind] = await look(page);
  assert.equal(flow.curved, 0);
  assert.equal(mind.down, false);
  assert.deepEqual(errors, []);
  await context.close();
});

test("深色模式的圓餅圖：每一塊都不是接近黑色，彼此顏色不同；甘特圖的字至少 13px", async () => {
  const { page, context, errors } = await open();
  await page.emulateMedia({ colorScheme: "dark" });
  await setText(
    page,
    [
      ...fence("pie title 工作項目", '  "完成" : 12', '  "進行中" : 5', '  "還沒開始" : 3'),
      ...fence("gantt", "  title 產品時程", "  dateFormat YYYY-MM-DD", "  section 設計", "  示意圖 :a1, 2026-01-05, 5d", "  section 開發", "  前端 :after a1, 10d"),
    ].join("\n"),
  );
  await page.click('button[data-view="split"]');
  await page.waitForFunction(() => document.querySelectorAll("#preview figure.mermaid-diagram > svg").length === 2, null, { timeout: 30000 });
  const { slices, sizes } = await page.evaluate(() => {
    const [pie, gantt] = document.querySelectorAll("#preview figure.mermaid-diagram > svg");
    // 圓餅圖的每一塊：有填色、面積夠大的 path（圖例的小方塊是 rect）。
    const slices = [...pie.querySelectorAll("path")]
      .filter((p) => p.getBBox().width > 40 && getComputedStyle(p).fill !== "none")
      .map((p) => getComputedStyle(p).fill);
    // 文字實際顯示的大小：字級乘上 SVG 縮放的比例。
    const scale = gantt.getBoundingClientRect().width / gantt.viewBox.baseVal.width;
    const sizes = [...gantt.querySelectorAll("text")].filter((x) => /示意圖|前端|設計|開發/.test(x.textContent)).map((x) => parseFloat(getComputedStyle(x).fontSize) * scale);
    return { slices, sizes };
  });
  assert.equal(slices.length, 3);
  assert.equal(new Set(slices).size, 3, `顏色要不同：${slices.join("、")}`);
  for (const fill of slices) {
    const [r, g, b] = fill.match(/[\d.]+/g).map(Number);
    assert.ok(Math.max(r, g, b) >= 120, `太暗：${fill}`);
  }
  assert.equal(sizes.length, 4);
  for (const size of sizes) assert.ok(size >= 13, `甘特圖的字只有 ${size}px`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("甘特圖的日期：預覽窄的時候只寫月日、不重疊；預覽變寬就重畫成完整的日期", async () => {
  const { page, context, errors } = await open();
  await setText(
    page,
    fence("gantt", "  title 產品時程", "  dateFormat YYYY-MM-DD", "  section 設計", "  示意圖 :a1, 2026-01-05, 5d", "  section 開發", "  前端 :after a1, 10d", "  後端 :2026-01-08, 12d").join("\n"),
  );
  await page.click('button[data-view="split"]');
  const axis = () =>
    page.evaluate(() => {
      const svg = document.querySelector("#preview figure.mermaid-diagram > svg");
      if (!svg) return null;
      const dates = [...svg.querySelectorAll(".tick text")].map((x) => ({ text: x.textContent, box: x.getBoundingClientRect(), size: parseFloat(getComputedStyle(x).fontSize) }));
      dates.sort((a, b) => a.box.left - b.box.left);
      let overlap = 0;
      for (let i = 1; i < dates.length; i++) if (dates[i].box.left < dates[i - 1].box.right + 2) overlap++;
      return { texts: dates.map((d) => d.text), overlap, size: dates[0]?.size, width: svg.viewBox.baseVal.width, host: svg.parentElement.getBoundingClientRect().width };
    });
  await page.waitForFunction(() => document.querySelector("#preview figure.mermaid-diagram > svg .tick text"), null, { timeout: 30000 });
  const narrow = await axis();
  assert.ok(narrow.host < 600, JSON.stringify(narrow));
  assert.ok(narrow.texts.length >= 4 && narrow.texts.every((x) => /^\d\d-\d\d$/.test(x)), `窄的時候只寫月日：${narrow.texts.join("、")}`);
  assert.equal(narrow.overlap, 0, "日期不重疊");
  assert.ok(narrow.size >= 12, `日期的字只有 ${narrow.size}px`);

  // 只看預覽：變寬了，圖照新的寬度重畫，放得下完整的日期。
  await page.click('button[data-view="preview"]');
  await page.waitForFunction(() => /^\d{4}-\d\d-\d\d$/.test(document.querySelector("#preview figure.mermaid-diagram > svg .tick text")?.textContent ?? ""), null, { timeout: 15000 });
  const wide = await axis();
  assert.ok(wide.width > narrow.width + 200, JSON.stringify({ narrow: narrow.width, wide: wide.width }));
  assert.equal(wide.overlap, 0, "完整的日期也不重疊");
  // 重畫之後工具列還在，點圖還是放大現在這張。
  assert.equal(await page.locator("#preview figure.mermaid-diagram .diagram-tools").count(), 1);

  // 圖裡自己寫了日期格式的照圖裡的。
  await page.click('button[data-view="split"]');
  await setText(page, fence("gantt", "  dateFormat YYYY-MM-DD", "  axisFormat %d", "  section 設計", "  示意圖 :a1, 2026-01-05, 5d").join("\n"));
  await page.waitForFunction(() => /^\d\d$/.test(document.querySelector("#preview figure.mermaid-diagram > svg .tick text")?.textContent ?? ""), null, { timeout: 15000 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("深色模式的心智圖：分支的顏色不是接近黑色，各分支顏色不同", async () => {
  const { page, context, errors } = await open();
  await page.emulateMedia({ colorScheme: "dark" });
  await setText(page, fence("mindmap", "  root((oMarker))", "    編輯", "      即時預覽", "    整合", "      Git", "    匯出", "      Word").join("\n"));
  await page.click('button[data-view="split"]');
  await page.waitForFunction(() => document.querySelector("#preview figure.mermaid-diagram > svg text"), null, { timeout: 30000 });
  // 每個分支節點的底色：文字所在的那一塊（找包住文字、有填色的最小圖形）。
  const fills = await page.evaluate(() => {
    const svg = document.querySelector("#preview figure.mermaid-diagram > svg");
    const shapes = [...svg.querySelectorAll("rect, path, polygon")].filter((s) => !/^(none|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(s).fill));
    return ["編輯", "整合", "匯出"].map((label) => {
      const text = [...svg.querySelectorAll("text")].find((x) => x.textContent.trim() === label).getBoundingClientRect();
      const around = shapes
        .map((s) => ({ s, r: s.getBoundingClientRect() }))
        .filter(({ r }) => r.left <= text.left + 1 && r.right >= text.right - 1 && r.top <= text.top + 1 && r.bottom >= text.bottom - 1)
        .sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height)[0];
      return around ? getComputedStyle(around.s).fill : "";
    });
  });
  assert.equal(new Set(fills).size, 3, `各分支顏色要不同：${fills.join("、")}`);
  for (const fill of fills) {
    const [r, g, b] = fill.match(/[\d.]+/g).map(Number);
    assert.ok(Math.max(r, g, b) >= 120, `太暗：${fill}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("圖表的顏色跟著配色：方塊是淡淡的強調色，換強調色就重畫；設定可以改回 Mermaid 原本的顏色", async () => {
  const { page, context, errors } = await open();
  await setText(page, fence("flowchart LR", "  A[資料來源] --> B[處理]").join("\n"));
  await page.click('button[data-view="split"]');
  const node = "#preview figure.mermaid-diagram > svg .node rect";
  await page.waitForSelector(node, { timeout: 30000 });
  // 方塊的底色、框線，和介面的強調色、背景。
  const colors = () =>
    page.evaluate((sel) => {
      const rgb = (v) => {
        const c = document.createElement("canvas").getContext("2d");
        const probe = document.createElement("i");
        probe.style.color = v;
        document.body.append(probe);
        c.fillStyle = getComputedStyle(probe).color;
        probe.remove();
        return c.fillStyle;
      };
      const rect = document.querySelector(sel);
      const style = getComputedStyle(rect);
      return { fill: rgb(style.fill), stroke: rgb(style.stroke), accent: rgb("var(--accent)"), bg: rgb("var(--bg)") };
    }, node);
  const hue = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return r >= g && r >= b ? "r" : g >= b ? "g" : "b";
  };
  const CLASSIC = "#ececff";
  const first = await colors();
  assert.notEqual(first.fill, CLASSIC, "不是 Mermaid 的淡紫色");
  assert.equal(hue(first.stroke), hue(first.accent), `框線跟著強調色：${JSON.stringify(first)}`);

  // 換強調色（預設是綠的，換成藍）：圖馬上重畫。
  await runCommand(page, "設定");
  await page.locator("dialog[open] input.settings-search").fill("強調色");
  const before = await page.locator(node).first().evaluate((r) => getComputedStyle(r).stroke);
  await page.locator('dialog[open] .accent-swatch[data-value="blue"]').click();
  await page.waitForFunction(
    ([sel, old]) => {
      const rect = document.querySelector(sel);
      return rect && getComputedStyle(rect).stroke !== old;
    },
    [node, before],
    { timeout: 15000 },
  );
  const blue = await colors();
  assert.equal(hue(blue.accent), "b");
  assert.equal(hue(blue.stroke), "b", JSON.stringify(blue));

  // 改回 Mermaid 原本的顏色。
  await choose(page, "圖表的顏色", "diagramColors", "classic");
  await page.waitForFunction((sel) => getComputedStyle(document.querySelector(sel)).fill === "rgb(236, 236, 255)", node, { timeout: 15000 });
  await choose(page, "圖表的顏色", "diagramColors", "palette");
  await page.waitForFunction((sel) => getComputedStyle(document.querySelector(sel)).fill !== "rgb(236, 236, 255)", node, { timeout: 15000 });
  assert.deepEqual(errors, []);
  await context.close();
});
