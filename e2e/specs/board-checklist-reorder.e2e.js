import { browser, expect } from "@wdio/globals";
import { invoke, goNotebook } from "./support.js";

// 看板卡里的待办项按住把手拖动换位置(2026-12-05,用户拍「先只做桌面、悬停出把手」)。
//
// 文本怎么挪由 `scripts/test-markdown.mjs` 的单测 + `knives-markdown.mjs` 四把刀守;本支守的是
// **接线**:把手在、真指针拖得动(pointer 事件 + 指针捕获,⛔ 不是合成事件 —— 合成 PointerEvent
// 的 pointerId 不是活指针,setPointerCapture 会抛,测到的就不是用户那条路)、写回走的是真编辑
// (历史 +1)、整张卡没被当成拖卡挪走(没换列、没进归档)。
// 「按把手时 Blink 真不起卡片的原生拖」是引擎判定,WebDriver 证不了 —— 那格走 skill
// zhujian-desktop-verify 手法 B(本轮读数在 progress-log 同号条目)。

const HEAD = "拖序甲-准备号";
const TITLE = [
  HEAD,
  "- [ ] 拖序甲一",
  "  - [ ] 拖序甲一的子项",
  "- [ ] 拖序甲二",
  "- [ ] 拖序甲三",
].join("\n");

/** 卡里各待办项的文字,按屏上顺序。 */
async function shownOrder() {
  return browser.execute((h) => {
    const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(h));
    return card ? [...card.querySelectorAll(".ckline .cktext")].map((e) => e.textContent.trim()) : null;
  }, HEAD);
}

/** 第 `line` 行那一项的行框与把手中心(视口坐标)。 */
async function geom(line) {
  return browser.execute(
    (h, l) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(h));
      const row = card.querySelector(`.ckline[data-line="${l}"]`);
      const r = row.getBoundingClientRect();
      const g = row.querySelector(".ckgrip").getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, gx: g.left + g.width / 2, gy: g.top + g.height / 2 };
    },
    HEAD,
    line,
  );
}

describe("任务看板 · 待办项拖动换位置", () => {
  let id;
  before(async () => {
    id = await invoke("create_task", { title: TITLE });
    await goNotebook("board");
    await browser.waitUntil(async () => (await shownOrder())?.length === 4, {
      timeout: 10000,
      timeoutMsg: "看板上没等到那张四项清单卡",
    });
  });

  it("每个待办项都有把手,不悬停时看不见", async () => {
    const r = await browser.execute((h) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(h));
      const grips = [...card.querySelectorAll(".ckline > .ckgrip")];
      return { n: grips.length, label: grips[0]?.getAttribute("aria-label"), op: grips.map((g) => getComputedStyle(g).opacity) };
    }, HEAD);
    expect(r.n).toBe(4);
    expect(r.label).toBe("按住拖动换位置");
    // 指针停在别处(顶栏左上角)时一枚都不显
    await browser.action("pointer").move({ x: 3, y: 3, duration: 0 }).perform();
    const op = await browser.execute((h) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(h));
      return [...card.querySelectorAll(".ckgrip")].map((g) => getComputedStyle(g).opacity);
    }, HEAD);
    expect(op.every((o) => o === "0")).toBe(true);
  });

  it("把「甲三」拖到「甲一」(连同它的子项)前面:顺序变了、留一版历史、卡没挪窝", async () => {
    const before = await invoke("list_tasks", {});
    const status0 = before.find((t) => t.id === id).status;
    const revs0 = (await invoke("list_revisions", { id, before: null })).total;

    const src = await geom(4); // 甲三
    const dst = await geom(1); // 甲一
    const ty = Math.round(dst.top + 3); // 甲一那一块的上半 ⇒ 落在它前面
    const a = browser.action("pointer");
    a.move({ x: Math.round(src.left + 60), y: Math.round(src.gy), duration: 0 }); // 先悬停这一行,把手现身
    a.move({ x: Math.round(src.gx), y: Math.round(src.gy), duration: 0 });
    a.down({ button: 0 });
    for (let k = 1; k <= 8; k++) {
      a.move({ x: Math.round(src.gx), y: Math.round(src.gy + ((ty - src.gy) * k) / 8), duration: 30 });
    }
    a.up({ button: 0 });
    await a.perform();

    const want = ["拖序甲三", "拖序甲一", "拖序甲一的子项", "拖序甲二"];
    await browser.waitUntil(async () => JSON.stringify(await shownOrder()) === JSON.stringify(want), {
      timeout: 8000,
      timeoutMsg: `拖完屏上顺序不对:${JSON.stringify(await shownOrder())}`,
    });
    // 落盘的正文:整块搬走,子项缩进原样
    await browser.waitUntil(
      async () =>
        (await invoke("list_tasks", {})).find((t) => t.id === id).title ===
        [HEAD, "- [ ] 拖序甲三", "- [ ] 拖序甲一", "  - [ ] 拖序甲一的子项", "- [ ] 拖序甲二"].join("\n"),
      { timeout: 8000, timeoutMsg: "后端那份正文没变成挪过之后的样子" },
    );
    // 挪位置是真编辑 ⇒ 历史 +1(⛔ 不走「纯勾选不留版」那条豁免)
    expect((await invoke("list_revisions", { id, before: null })).total).toBe(revs0 + 1);
    // 整张卡没被当成拖卡:还在原列
    expect((await invoke("list_tasks", {})).find((t) => t.id === id).status).toBe(status0);
    // 拖动中的样式全收干净
    const leftover = await browser.execute(
      () => document.querySelectorAll(".ck-dragging, .ck-drop-before, .ck-drop-after").length,
    );
    expect(leftover).toBe(0);
  });
});
