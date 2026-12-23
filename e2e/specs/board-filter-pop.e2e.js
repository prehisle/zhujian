import { browser, $, expect } from "@wdio/globals";
import { boardFilter, boardGo, boardMoreRows, boardPickTopicPill, goNotebook, invoke, typeText } from "./support.js";

// #116(用户 2026-12-23 看图拍板)看板页头收成四枚:到期 · 筛选 · 新建卡片 · ⋯。这支守的是那次收起来的东西还够得着、读得出:
//  ① 第一张卡片之前能点的不超过 8 个(改前 22 个);空看板上没有「筛选」与「到期」;
//  ② 「筛选」弹层:开 / 关(再点一下、点别处、Esc —— 过滤框里有字时先清字)、不出窗、标签多就在里面滚;
//  ③ 在筛什么由标题旁的小块说,点一下去掉那一条;弹层开着时点小块,弹层不收;
//  ④ 「⋯」里的「顺序 ▸」:进一层、← 与 Esc 退一层;R / G 两枚字母直达;选了非手动 ⇒ 标题旁多一枚中性小块;
//  ⑤ 拖起一张卡片 ⇒ 页头换成一条标签(收在父标签里的也摆出来),拖上去 = 打上;放下就收回;拖的是标签自己时不出;
//  ⑥ 列头「复制 / 全部归档」平时看不见,键盘焦点进列头就显出来。
// 引擎真起不起拖不在这里(合成事件只证处理器);那一半用 CDP 真按真拖验过,见 #116 的提交说明。
// 阴性对照:① 把 board.ts 里 `setHidden(filterBtn, visible.length === 0)` 拔掉;② 拔 filter-pop.ts 的 escClears;
// ③ 把 conds 的 off 换成空函数;④ 拔菜单 keydown 里 .hk-back 那一支;⑤ 拔 dragstart 里的 strip(true);⑥ 拔 board.css 的 :focus-within。

const P = "筛选块-";
const TAG_A = `${P}甲`;
const TAG_B = `${P}乙`;
const KID = `${TAG_A}/孩子`; // `父/子` 前缀 = 收在父标签里的那种
const CARD_A = `${P}挂甲的卡`;
const CARD_B = `${P}挂乙的卡`;
const CARD_0 = `${P}没标签的卡`;

const pop = () =>
  browser.execute(() => {
    const p = document.querySelector("#board-filter-pop");
    const b = document.querySelector("#board-filter-btn");
    const r = p.getBoundingClientRect();
    return {
      open: !p.hidden && !p.classList.contains("as-strip"),
      strip: !p.hidden && p.classList.contains("as-strip"),
      expanded: b.getAttribute("aria-expanded"),
      inWindow: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
      scrolls: p.scrollHeight > p.clientHeight + 1,
      focus: document.activeElement?.id ?? "",
      text: document.querySelector("#board-filter").value,
    };
  });
const chips = () => browser.execute(() => [...document.querySelectorAll("#head-chips .hchip")].map((c) => c.querySelector(".flabel").textContent));
const cards = () => browser.execute(() => [...document.querySelectorAll(".v-board .tcard .ttitle")].map((t) => t.textContent.trim()).sort());
const count = () =>
  browser.execute(() => {
    const c = document.querySelector("#board-filter-count");
    return c.hidden ? null : c.textContent;
  });
const until = async (read, want, msg) => {
  let got;
  try {
    await browser.waitUntil(async () => JSON.stringify((got = await read())) === JSON.stringify(want), { timeout: 8000 });
  } catch {
    throw new Error(`${msg}\n  要:${JSON.stringify(want)}\n  得:${JSON.stringify(got)}`);
  }
};
const key = (k) =>
  browser.execute((kk) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: kk, bubbles: true, cancelable: true })), k);
/** 「⋯」菜单此刻摆着什么(不开不关)。 */
const menu = () =>
  browser.execute(() => {
    const m = document.querySelector(".board-more-menu");
    return m && [...m.querySelectorAll(".hk-item")].map((x) => x.id || "back");
  });
const focusId = () => browser.execute(() => document.activeElement?.id ?? "");
const drag = (type, sel, title) =>
  browser.execute(
    (ty, s, t) => {
      const n = [...document.querySelectorAll(s)].find((x) => x.textContent.includes(t));
      if (!n) throw new Error(`没有「${t}」(${s})`);
      if (ty === "dragstart") window.__fpdt = new DataTransfer();
      n.dispatchEvent(new DragEvent(ty, { bubbles: true, cancelable: true, dataTransfer: window.__fpdt }));
    },
    type,
    sel,
    title,
  );

/** 这块看板上的卡全清掉(别的 spec 留下的也算):计数与「空看板」都要它真空。 */
async function clearTasks() {
  for (const t of await invoke("list_tasks")) {
    await invoke("archive_task", { id: t.id });
    await invoke("purge_task", { id: t.id });
  }
}

async function purgeMine() {
  await clearTasks();
  for (const t of await invoke("list_archived_tasks")) if (t.title.startsWith(P)) await invoke("purge_task", { id: t.id });
  const mine = (await invoke("list_topics")).filter((t) => t.title.startsWith(P));
  for (const t of mine.filter((x) => x.title === KID)) await invoke("delete_topic", { id: t.id }); // 先删孩子
  for (const t of mine.filter((x) => x.title !== KID)) await invoke("delete_topic", { id: t.id });
  await browser.execute(() => localStorage.removeItem("zhujian.board-sort"));
}

describe("看板页头:「筛选」弹层、标题旁的小块、「⋯」与标签条(#116)", () => {
  let cardA;

  before(async () => {
    await goNotebook("board");
    await purgeMine();
    await goNotebook("board");
  });
  after(async () => {
    await purgeMine();
  });

  it("① 空看板:页头只有「+ 新建卡片」与「⋯」", async () => {
    await $("#board .col-empty-big").waitForExist({ timeout: 8000 });
    const shown = await browser.execute(() => [...document.querySelectorAll(".v-board .head-tools .hbtn")].filter((b) => !b.hidden).map((b) => b.id));
    expect(shown).toEqual(["add-task", "board-more"]);
  });

  it("① 有卡有标签:第一张卡片之前能点的不超过 8 个", async () => {
    const idA = await invoke("create_topic", { title: TAG_A });
    const idB = await invoke("create_topic", { title: TAG_B });
    await invoke("create_topic", { title: KID }); // 一张卡都没有的孩子:整族有内容就连它一起画(499)
    cardA = await invoke("create_task", { title: CARD_A, dueOn: null, priority: null, topicId: idA });
    await invoke("create_task", { title: CARD_B, dueOn: null, priority: null, topicId: idB });
    await invoke("create_task", { title: CARD_0, dueOn: null, priority: null, topicId: null });
    await goNotebook("board");
    await until(cards, [CARD_0, CARD_A, CARD_B].sort(), "三张卡没画出来");
    const before = await browser.execute(() => {
      const top = document.querySelector(".v-board .tcard").getBoundingClientRect().top;
      const seen = (n) => {
        for (let x = n; x; x = x.parentElement) if (Number(getComputedStyle(x).opacity) < 0.05) return false;
        return n.offsetParent !== null || getComputedStyle(n).position === "fixed";
      };
      return [...document.querySelectorAll(".v-board button, .v-board input, .v-board textarea, .v-board a")]
        .filter((n) => seen(n) && n.getBoundingClientRect().height > 0 && n.getBoundingClientRect().bottom <= top)
        .map((n) => n.id || n.className);
    });
    expect(before).toEqual(["board-filter-btn", "add-task", "board-more"]);
  });

  it("② 点「筛选」⇒ 弹层出来、焦点进过滤框、不出窗;再点一下收起、焦点还给它", async () => {
    await $("#board-filter-btn").click();
    let g = await pop();
    expect({ open: g.open, expanded: g.expanded, inWindow: g.inWindow, focus: g.focus }).toEqual({ open: true, expanded: "true", inWindow: true, focus: "board-filter" });
    await $("#board-filter-btn").click();
    g = await pop();
    expect({ open: g.open, expanded: g.expanded, focus: g.focus }).toEqual({ open: false, expanded: "false", focus: "board-filter-btn" });
  });

  it("② 过滤框里有字:第一下 Esc 只清字,第二下才收起;点别处也收起", async () => {
    await $("#board-filter-btn").click();
    await typeText("挂甲");
    await until(cards, [CARD_A], "打字之后没筛");
    expect(await chips()).toEqual(["「挂甲」"]);
    expect(await count()).toBe("筛出 1 张");
    await browser.keys("Escape");
    await until(cards, [CARD_0, CARD_A, CARD_B].sort(), "Esc 没清字");
    let g = await pop();
    expect({ open: g.open, text: g.text }).toEqual({ open: true, text: "" });
    await browser.keys("Escape");
    g = await pop();
    expect({ open: g.open, focus: g.focus }).toEqual({ open: false, focus: "board-filter-btn" });
    // 点别处
    await boardFilter(true);
    expect((await pop()).open).toBe(true);
    await browser.execute(() => document.querySelector(".v-board .tcard").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect((await pop()).open).toBe(false);
  });

  it("③ 挑一枚标签 ⇒ 标题旁一枚小块 + 「筛出 N 张」;弹层开着点小块 = 去掉那一条,弹层不收", async () => {
    await boardFilter(true);
    await boardPickTopicPill(TAG_A);
    await until(chips, [TAG_A], "标题旁没有那枚小块");
    await until(cards, [CARD_A], "没按标签筛");
    expect(await count()).toBe("筛出 1 张");
    expect((await pop()).open).toBe(true); // 挑着的时候不收:还要接着挑
    // 真点小块(它不算「点别处」)
    await $("#head-chips .hchip").click();
    await until(chips, [], "点了小块,那一条还在");
    await until(cards, [CARD_0, CARD_A, CARD_B].sort(), "去掉那一条之后卡没全回来");
    expect(await count()).toBe(null);
    expect((await pop()).open).toBe(true);
    await boardFilter(false);
  });

  it("③ 重画 pill 之后焦点还在刚才那一枚上(Esc 关得掉、N / R / G 不漏到看板)", async () => {
    await boardFilter(true);
    await browser.execute((t) => {
      const p = [...document.querySelectorAll("#topic-filter .tf-pill")].find((x) => x.textContent.includes(t));
      p.focus();
      p.click();
    }, TAG_B);
    await until(chips, [TAG_B], "没筛上");
    expect(await browser.execute(() => document.activeElement.closest("#topic-filter")?.id && document.activeElement.querySelector(".flabel")?.textContent)).toBe(TAG_B);
    const title = () => browser.execute(() => document.querySelector(".v-board header h1").textContent);
    const at = await title();
    for (const k of ["r", "g", "n"]) await key(k);
    expect({ title: await title(), open: (await pop()).open, composing: await $("#compose").isDisplayed() }).toEqual({ title: at, open: true, composing: false });
    await key("Escape");
    expect((await pop()).open).toBe(false);
    await $("#head-chips .hchip").click();
    await until(chips, [], "小块没去掉");
  });

  it("④ 「⋯」:顺序 / 归档 / 回收站 / 复制看板 / 管理看板;顺序进一层,← 与 Esc 退一层、再 Esc 才收", async () => {
    const rows = await boardMoreRows();
    expect(rows.map((r) => r.id)).toEqual(["board-sort", "seal-toggle", "trash-toggle", "copy-board", "manage-cols"]);
    expect(rows[0].now).toBe("手动 ▸");
    expect(rows.map((r) => r.key)).toEqual([null, "G", "R", null, null]);
    await $("#board-more").click();
    await browser.execute(() => document.querySelector("#board-sort").focus());
    await key("ArrowRight");
    expect(await menu()).toEqual(["back", "sort-manual", "sort-newest", "sort-oldest"]);
    expect(await focusId()).toBe("sort-manual"); // 落在此刻那一档上
    await key("ArrowLeft");
    expect(await focusId()).toBe("board-sort");
    await key("ArrowRight");
    await key("Escape");
    expect(await focusId()).toBe("board-sort");
    await key("Escape");
    expect(await menu()).toBe(null);
    expect(await focusId()).toBe("board-more");
  });

  it("④ 选「最新在前」⇒ 标题旁一枚中性小块(不算筛选、不写条数),点它回手动;菜单里按 G / R 直达那一页", async () => {
    await $("#board-more").click();
    await browser.execute(() => document.querySelector("#board-sort").click());
    await browser.execute(() => document.querySelector("#sort-newest").click());
    await until(chips, ["最新在前"], "标题旁没有「最新在前」");
    expect(await browser.execute(() => document.querySelector("#head-chips .hchip").classList.contains("neutral"))).toBe(true);
    expect(await count()).toBe(null);
    await $("#head-chips .hchip").click();
    await until(chips, [], "点了小块没回手动");
    expect((await boardMoreRows())[0].now).toBe("手动 ▸");
    for (const [k, title] of [
      ["g", "归档"],
      ["r", "回收站"],
    ]) {
      await $("#board-more").click();
      await browser.keys(k);
      await until(() => browser.execute(() => document.querySelector(".v-board header h1").textContent), title, `菜单里按 ${k} 没到「${title}」`);
      expect(await menu()).toBe(null);
      await boardGo("board");
    }
  });

  it("⑤ 拖起一张卡片 ⇒ 页头换成一条标签(含收着的子标签),拖上去打上;放下收回。拖的是标签时不出", async () => {
    await drag("dragstart", ".v-board .tcard", CARD_0);
    await browser.waitUntil(async () => (await pop()).strip, { timeout: 5000, timeoutMsg: "拖起卡片,标签条没出来" });
    const g = await browser.execute(() => {
      const p = document.querySelector("#board-filter-pop").getBoundingClientRect();
      const h = document.querySelector(".v-board header").getBoundingClientRect();
      const shown = [...document.querySelectorAll("#board-filter-pop button, #board-filter-pop input")].filter((n) => n.offsetParent !== null || n.getBoundingClientRect().width > 0);
      return {
        covers: Math.abs(p.top - h.top) < 1 && Math.abs(p.left - h.left) < 1 && Math.abs(p.width - h.width) < 1 && p.height >= h.height - 1,
        pills: shown.map((n) => n.querySelector(".flabel")?.textContent ?? n.id),
      };
    });
    expect(g.covers).toBe(true);
    expect(g.pills.sort()).toEqual([TAG_A, "孩子", TAG_B].sort()); // 只有标签:过滤框、类型、记于、「所有 / 无标签」都不在
    await drag("dragover", "#topic-filter .tf-pill[data-topic-id]", TAG_B);
    await drag("drop", "#topic-filter .tf-pill[data-topic-id]", TAG_B);
    await drag("dragend", ".v-board .tcard", CARD_0);
    await browser.waitUntil(async () => !(await pop()).strip, { timeout: 5000, timeoutMsg: "放下之后标签条没收" });
    await browser.waitUntil(
      async () => (await invoke("list_tasks")).find((t) => t.title === CARD_0).topics.some((tp) => tp.title === TAG_B),
      { timeout: 5000, timeoutMsg: "拖到标签上没打上" },
    );
    // 从弹层里拖一枚标签出去:弹层让开(还在 DOM 里、看不见),标签条不出
    await boardFilter(true);
    await drag("dragstart", "#topic-filter .tf-pill[data-topic-id]", TAG_A);
    await browser.waitUntil(() => browser.execute(() => document.querySelector("#board-filter-pop").classList.contains("lifted")), {
      timeout: 5000,
      timeoutMsg: "拖标签时弹层没让开",
    });
    expect((await pop()).strip).toBe(false);
    await drag("dragend", "#topic-filter .tf-pill[data-topic-id]", TAG_A);
    await browser.waitUntil(() => browser.execute(() => !document.querySelector("#board-filter-pop").classList.contains("lifted")), {
      timeout: 5000,
      timeoutMsg: "放下之后弹层没回来",
    });
    await boardFilter(false);
  });

  it("⑥ 列头「复制」平时看不见;键盘焦点进了列头就显", async () => {
    const op = () => browser.execute(() => Number(getComputedStyle(document.querySelector('.v-board .col[data-col="todo"] .col-copy')).opacity));
    await browser.execute(() => document.activeElement?.blur());
    await until(op, 0, "没碰列头,「复制」却显着(指针停在列头上?)");
    await browser.execute(() => document.querySelector('.v-board .col[data-col="todo"] .col-copy').focus());
    await until(op, 1, "焦点到了「复制」上,它还是看不见");
    await browser.execute(() => document.activeElement.blur());
  });

  it("② 标签很多:弹层不出窗,在里面滚", async () => {
    for (let i = 0; i < 60; i++) {
      const id = await invoke("create_topic", { title: `${P}多-${String(i).padStart(2, "0")}-abcdefgh` });
      await invoke("add_task_topic", { id: cardA, topicId: id });
    }
    await goNotebook("board");
    await until(() => browser.execute(() => document.querySelectorAll("#topic-filter .tf-pill[data-topic-id]").length >= 60), true, "六十枚标签没画出来");
    await boardFilter(true);
    const g = await pop();
    expect({ open: g.open, inWindow: g.inWindow, scrolls: g.scrolls }).toEqual({ open: true, inWindow: true, scrolls: true });
    await boardFilter(false);
  });
});
