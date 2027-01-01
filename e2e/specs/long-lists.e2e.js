import { browser, expect, $ } from "@wdio/globals";
import { boardAction, clearInbox, goNotebook, inboxCompose, invoke } from "./support.js";

// 长列表(#158):每一列靠前的几十张直接画,其余先占个位,快看到了才换真的(shared/lazy-cards.ts)。
// 省掉画的那些**占着真卡的位置**,按页面里的先后干活的那几样就不该察觉到它:滚到哪儿哪儿是真的、切走再回来还在原处、
// 跳转落点、移到最上面、拖放、键盘一张张走,标签页里点开一枚标签也是。这一支守的就是这几样 —— 别的 spec 种的都只有几张,一张占位都长不出来。
//
// ⚠ 库是全套 spec 累积的 ⇒ 种的都带 `P`,末了清干净。

const P = "长列表";
const TAG = `${P}标签`; // 种的每一条都挂着它
const N = 240;
const LIST = ".v-inbox #list";
const NOTE = `${LIST} .note[data-id]`;
const TODO = ".v-board .col.todo .col-body";
const CARD = `${TODO} .tcard`;
const TAGS = ".v-topics #list";
const ROW = `${TAGS} .tnote, ${TAGS} .dtask`;
let notes = null;
let cards = null;

/** 一次写进 N 条:第 k 条比第 k-1 条早一分钟。靠前的都是一行,第 50 条往后隔一条是三行 —— 没画过的按靠前那些的平均高占位,
 *  真画出来就高一截:「画过的记住多高」坏了,下面「还在原处」那一例才看得出来。 */
async function seed(what, boardId) {
  const now = Date.now();
  const items = Array.from({ length: N }, (_, k) => ({
    content: `${P}-${what}-${String(k).padStart(3, "0")}${k >= 50 && k % 2 === 0 ? "\n第二行\n第三行" : ""}`,
    tags: [TAG], due_on: null, priority: null, done: false, done_at: null,
    created_at: new Date(now - (k + 1) * 60_000).toISOString(),
  }));
  return invoke("import_items", { boardId, items, earlier: [] });
}

/** 页面里的先后:谁、是不是占位。 */
const order = (sel) =>
  browser.execute((s) => [...document.querySelectorAll(s)].map((c) => ({ id: c.dataset.id ?? c.dataset.taskId, blank: c.dataset.lazy !== undefined })), sel);
const ids = async (sel) => (await order(sel)).map((c) => c.id);

/** 滚动框里此刻看得见的那几张(从上到下):谁、离框顶多远、是不是占位、写着什么。 */
const seen = (box, sel) =>
  browser.execute((b, s) => {
    const r = document.querySelector(b).getBoundingClientRect();
    return [...document.querySelectorAll(s)]
      .map((c) => ({ c, q: c.getBoundingClientRect() }))
      .filter(({ q }) => q.bottom > r.top + 1 && q.top < r.bottom - 1)
      .map(({ c, q }) => ({ id: c.dataset.id ?? c.dataset.taskId, top: Math.round(q.top - r.top), blank: c.dataset.lazy !== undefined, text: c.textContent }));
  }, box, sel);

/** 等到停稳了、眼前没有占位的:入场动画演完、连着两眼一样才算(⚠ 光看两眼不够:标签页切回来那一下,Linux 上动画会在头一格 ——
 *  整页低 12 像素 —— 停上两三百毫秒)。 */
async function still(box, sel, what) {
  let was = "";
  let now = [];
  await browser.waitUntil(
    async () => {
      now = await seen(box, sel);
      const s = JSON.stringify(now.map((c) => [c.id, c.top]));
      const moving = await browser.execute((b) => document.querySelector(b).getAnimations({ subtree: true }).some((a) => a.playState === "running"), box);
      const ok = !moving && now.length > 0 && now.every((c) => !c.blank) && s === was;
      was = s;
      return ok;
    },
    { timeout: 8000, interval: 120, timeoutMsg: `${what}:眼前一直没停稳,或还有占位的` },
  );
  return now;
}
/** 滚到全程的几分之几处。 */
async function scrollTo(box, sel, share) {
  await browser.execute((b, k) => { const e = document.querySelector(b); e.scrollTop = (e.scrollHeight - e.clientHeight) * k; }, box, share);
  return still(box, sel, `滚到 ${share}`);
}
const nav = async (view) => {
  await browser.execute((v) => document.querySelector(`.sidebar nav button[data-view="${v}"]`).click(), view);
  await $(`.v-${view}`).waitForExist({ timeout: 5000 });
};
const key = (k) => browser.execute((x) => { document.dispatchEvent(new KeyboardEvent("keydown", { key: x, bubbles: true, cancelable: true })); }, k);
const todoInDb = async () => (await invoke("list_tasks")).filter((t) => t.status === "todo").map((t) => t.id);

/** 合成拖放:把 `id` 拖到 `body` 里、`y`(离视口顶)那一处松手。看板从自己的闭包里认拖的是谁,走的是真手势同一条路。 */
const drag = (id, body, y) =>
  browser.execute((i, sel, at) => {
    const card = document.querySelector(`.v-board .tcard[data-task-id="${i}"]`);
    const to = document.querySelector(sel);
    const dt = new DataTransfer();
    const send = (n, type) => n.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientY: at }));
    send(card, "dragstart");
    send(to, "dragover");
    send(to, "drop");
    send(card, "dragend");
  }, id, body, y);

describe("长列表:先占位、快看到了才画(#158)", () => {
  before(async () => {
    await goNotebook("inbox");
    await clearInbox();
    notes = await seed("随记", null);
    const boards = await invoke("list_boards");
    cards = await seed("卡片", boards.find((b) => b.is_default).id);
  });

  after(async () => {
    await invoke("import_undo", { ids: [...notes.ids, ...cards.ids], topics: notes.topics });
    await invoke("purge_archived");
    await invoke("purge_archived_tasks");
  });

  it("靠前的直接画,后面占着位;一条不少、先后不乱;滚到哪儿哪儿是真的", async () => {
    await goNotebook("inbox");
    await still(LIST, NOTE, "刚打开");
    const all = await order(NOTE);
    expect(all.map((c) => c.id)).toEqual((await invoke("list_ideas")).map((i) => i.id));
    expect(all.slice(0, 40).some((c) => c.blank)).toBe(false);
    expect(all.filter((c) => c.blank).length).toBeGreaterThan(N / 2); // 真省了大半没画,不然这一支什么也没守

    const text = new Map((await invoke("list_ideas")).map((i) => [i.id, i.content.split("\n")[0]]));
    for (const share of [0.5, 1, 0.2]) {
      for (const c of await scrollTo(LIST, NOTE, share)) expect(c.text).toContain(text.get(c.id));
    }
  });

  it("记一条:新的在最上面,后面的照旧占着位(⛔ 不许每记一条就把整串重画一遍)", async () => {
    await goNotebook("inbox");
    const mine = `${P}-刚记的`;
    await inboxCompose(mine);
    const id = (await invoke("list_ideas")).find((i) => i.content === mine).id;
    notes.ids.push(id);
    await browser.waitUntil(async () => (await ids(NOTE))[0] === id, { timeout: 5000, timeoutMsg: "新记的没到最上面" });
    const all = await order(NOTE);
    expect(all.length).toBe(N + 1);
    expect(all.filter((c) => c.blank).length).toBeGreaterThan(N / 2);
  });

  it("读到一半切走再回来:眼前还是那一张、还在那个高度", async () => {
    await goNotebook("inbox");
    await scrollTo(LIST, NOTE, 0.35);
    const was = await scrollTo(LIST, NOTE, 0.6);
    await nav("board");
    await nav("inbox");
    const now = await still(LIST, NOTE, "切回来");
    expect(now[1].id).toBe(was[1].id);
    expect(Math.abs(now[1].top - was[1].top)).toBeLessThanOrEqual(2);
  });

  /** 在搜索页打一个词,等够几条出来。 */
  async function search(q, n, what) {
    await browser.execute((x) => { const i = document.querySelector("#q"); i.value = x; i.dispatchEvent(new Event("input", { bubbles: true })); }, q);
    await browser.waitUntil(async () => { const k = (await ids(".v-search .hit")).length; return n === 1 ? k === 1 : k >= n; }, { timeout: 5000, timeoutMsg: what });
  }

  it("搜索结果里按住 ↓ 不放:一条条走,不停在还没画的那条跟前", async () => {
    await goNotebook("search");
    await search(`${P}-随记`, N, "没搜全");
    const all = await ids(".v-search .hit");
    const walked = await browser.execute(() => {
      const down = () => {
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        return document.activeElement.dataset.id;
      };
      document.querySelector("#q").focus();
      return Array.from({ length: 60 }, down);
    });
    expect(walked).toEqual(all.slice(0, 60));
  });

  it("搜到很靠后的一条,点它:落在那一条上,它在眼前、是真的", async () => {
    await goNotebook("search");
    const deep = notes.ids[N - 40];
    const word = `${P}-随记-${N - 40}`;
    await search(`${P}-随记`, N, "没搜全");
    // 占位的不演入场:三千张空卡各起一份动画,搜一下就卡 0.3 秒。
    expect(await browser.execute(() => [...new Set([...document.querySelectorAll(".v-search .hit[data-lazy]")].map((c) => getComputedStyle(c).animationName))])).toEqual(["none"]);
    await search(word, 1, "没搜到那一条");
    await browser.execute(() => document.querySelector(".v-search .hit").click());
    await $(".v-inbox").waitForExist({ timeout: 5000 });
    const now = await still(LIST, NOTE, "落点");
    const at = now.find((c) => c.id === deep);
    expect(at?.text).toContain(word);
    expect(await browser.execute((s) => document.querySelector(`${s}.just-located`)?.dataset.id, NOTE)).toBe(deep);
  });

  it("看板:列尾那张移到最上面,整列的先后一张不乱", async () => {
    await goNotebook("board");
    await still(TODO, CARD, "看板刚打开");
    const was = await ids(CARD);
    expect(was).toEqual(await todoInDb());
    expect((await order(CARD)).filter((c) => c.blank).length).toBeGreaterThan(N / 2);

    const tail = (await scrollTo(TODO, CARD, 1)).at(-1);
    expect(tail.id).toBe(was.at(-1));
    await boardAction(tail.text.match(new RegExp(`${P}-卡片-\\d+`))?.[0] ?? tail.text, "移到最上面");
    const want = [tail.id, ...was.slice(0, -1)];
    await browser.waitUntil(async () => (await todoInDb())[0] === tail.id, { timeout: 5000, timeoutMsg: "库里没挪到列首" });
    expect(await todoInDb()).toEqual(want);
    await browser.waitUntil(async () => JSON.stringify(await ids(CARD)) === JSON.stringify(want), { timeout: 5000, timeoutMsg: "页面上的先后和库里不一样" });
  });

  it("看板:在很深处往上拖两张,落在松手那一处;再拖去别的列,剩下的先后不变", async () => {
    await goNotebook("board");
    const view = await scrollTo(TODO, CARD, 0.7);
    const was = await ids(CARD);
    const [up, me] = [view[1], view[3]];
    const boxTop = await browser.execute((b) => document.querySelector(b).getBoundingClientRect().top, TODO);
    await drag(me.id, TODO, boxTop + up.top + 2); // 落在 up 的上半截 = 排到它前面
    const rest = was.filter((x) => x !== me.id);
    const want = [...rest.slice(0, rest.indexOf(up.id)), me.id, ...rest.slice(rest.indexOf(up.id))];
    await browser.waitUntil(async () => JSON.stringify(await todoInDb()) === JSON.stringify(want), { timeout: 5000, timeoutMsg: "列内拖完,库里的先后不对" });
    expect(await ids(CARD)).toEqual(want);

    await still(TODO, CARD, "列内拖完");
    await drag(me.id, ".v-board .col.doing .col-body", boxTop + 5);
    await browser.waitUntil(async () => (await invoke("list_tasks")).find((t) => t.id === me.id).status === "doing", { timeout: 5000, timeoutMsg: "没到「进行中」" });
    expect(await todoInDb()).toEqual(rest);
    await browser.waitUntil(async () => JSON.stringify(await ids(CARD)) === JSON.stringify(rest), { timeout: 5000, timeoutMsg: "拖走以后,页面上剩下的先后不对" });
  });

  it("键盘:↓ 一张张走过占位那条线,不跳号;没选中时按 ↑ 从真正的最后一条进来", async () => {
    await goNotebook("inbox");
    await still(LIST, NOTE, "刚打开");
    const all = await ids(NOTE);
    const active = () => browser.execute((s) => document.querySelector(`${s}.is-active`)?.dataset.id ?? null, NOTE);
    // 指针可能正停在某张卡上(悬停即选中)⇒ 先让它离开,从「一张都没选中」起步。
    const nobody = async () => {
      await browser.execute((s) => document.querySelector(`${s}.is-active`)?.dispatchEvent(new MouseEvent("mouseleave")), NOTE);
      expect(await active()).toBe(null);
    };
    await nobody();
    const walked = [];
    for (let k = 0; k < 60; k++) {
      await key("ArrowDown");
      walked.push(await active());
    }
    expect(walked).toEqual(all.slice(0, 60));

    await goNotebook("inbox");
    await still(LIST, NOTE, "重新打开");
    await nobody();
    await key("ArrowUp");
    expect(await active()).toBe(all.at(-1));
    const now = await still(LIST, NOTE, "从尾巴进来");
    expect(now.at(-1).id).toBe(all.at(-1));
    await key("ArrowUp");
    expect(await active()).toBe(all.at(-2));
  });

  it("键盘:按住 ↓ 不放,键跑在画的前头:照样一张张走,不停在原地、不跳到隔壁列", async () => {
    await goNotebook("board");
    await still(TODO, CARD, "刚打开");
    const all = await ids(CARD);
    // 60 下挤在同一拍里按完,中间一帧都不给它画。
    const walked = await browser.execute((s) => {
      document.querySelector(".v-board .tcard.is-active")?.dispatchEvent(new MouseEvent("mouseleave"));
      return Array.from({ length: 60 }, () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        const c = document.querySelector(".v-board .tcard.is-active");
        return c?.matches(s) ? c.dataset.taskId : (c?.textContent ?? "没有选中的");
      });
    }, CARD);
    expect(walked).toEqual(all.slice(0, 60));
  });

  it("真按键:End 到最后一条、Home 到顶;从半中间往上翻页,一下走一页的路", async () => {
    // 滚动由浏览器自己办,合成的 KeyboardEvent 滚不动 ⇒ 真按。它滚的是刚才点过的那只框 ⇒ 先在框里靠左的空处真点一下。
    // 按下去要过一会儿才动、画新卡那几十毫秒里又会顿一下 ⇒ 先等它动起来,再等它停够半秒。
    const press = async (box, sel, k) => {
      const y = () => browser.execute((b) => document.querySelector(b).scrollTop, box);
      const from = await y();
      await browser.keys(k);
      let was = from;
      let same = 0;
      await browser.waitUntil(
        async () => {
          const now = await y();
          same = now !== from && now === was ? same + 1 : 0;
          was = now;
          return same >= 4;
        },
        { timeout: 8000, interval: 120, timeoutMsg: `按了 ${k}:没动,或一直没停` },
      );
      return still(box, sel, `按了 ${k}`);
    };
    const at = (box) => browser.execute((b) => { const e = document.querySelector(b); return { y: Math.round(e.scrollTop), end: Math.round(e.scrollHeight - e.clientHeight), h: e.clientHeight }; }, box);
    for (const [view, box, sel] of [["inbox", LIST, NOTE], ["board", TODO, CARD]]) {
      await goNotebook(view);
      await still(box, sel, `打开 ${view}`);
      const all = await ids(sel);
      const p = await browser.execute((b) => { const r = document.querySelector(b).getBoundingClientRect(); return { x: Math.round(r.left + 3), y: Math.round(r.top + r.height / 2) }; }, box);
      await browser.action("pointer").move({ x: p.x, y: p.y, duration: 0 }).down().up().perform();
      expect((await press(box, sel, "End")).at(-1).id).toBe(all.at(-1));
      const bottom = await at(box);
      expect(bottom.end - bottom.y).toBeLessThanOrEqual(1);
      expect((await press(box, sel, "Home"))[0].id).toBe(all[0]);
      expect((await at(box)).y).toBe(0);

      const from = (await scrollTo(box, sel, 0.6))[0];
      for (let k = 0; k < 4; k++) await press(box, sel, "PageUp");
      const now = await browser.execute((b, s, id) => {
        const c = [...document.querySelectorAll(s)].find((x) => (x.dataset.id ?? x.dataset.taskId) === id);
        return Math.round(c.getBoundingClientRect().top - document.querySelector(b).getBoundingClientRect().top);
      }, box, sel, from.id);
      expect(now - from.top).toBeGreaterThan(4 * (0.8 * bottom.h - 2)); // 一下走框高的几成各家不一样,Linux 上最少:八成
    }
  });

  it("标签页:点开那枚标签,一条不少、只画眼前那几屏;别处来了一枚、切走再回来、收起再点开,都不乱", async () => {
    await goNotebook("topics");
    // ⚠ 先点再滚:库是全套累积的,标签攒多了这一枚排在列表最底下,没点开时滚不上去 ⇒ 点开的那些全在屏外,一张也「看」不到
    // (单台跑完整套时红过,run 52309550055;五台分着跑标签少,碰不上)。
    const click = () =>
      browser.execute((name) => {
        const head = [...document.querySelectorAll(".v-topics .topic-head")].find((h) => h.querySelector(".topic-title").textContent === name);
        head.click();
        head.scrollIntoView({ block: "start" });
      }, TAG);
    await $(`.topic-title=${TAG}`).waitForExist({ timeout: 5000 });
    await click();
    await still(TAGS, ROW, "刚点开");
    const mine = (await invoke("list_topics_full")).find((x) => x.title === TAG);
    const want = [...mine.notes, ...(await invoke("list_tasks")).filter((x) => x.topics.some((tp) => tp.id === mine.id))].map((x) => x.id);
    expect(want.length).toBe(N * 2);
    expect(await ids(ROW)).toEqual(want);
    expect((await order(ROW)).filter((c) => c.blank).length).toBeGreaterThan(N);

    await scrollTo(TAGS, ROW, 0.35);
    const was = await scrollTo(TAGS, ROW, 0.6);
    for (const c of was) expect(c.text).toContain(P);
    const there = async (what) => {
      const now = await still(TAGS, ROW, what);
      expect(now[1].id).toBe(was[1].id);
      expect(Math.abs(now[1].top - was[1].top)).toBeLessThanOrEqual(2);
    };
    const other = `${P}-别处来的标签`;
    notes.topics.push(await invoke("create_topic", { title: other }));
    await browser.execute(() => window.__TAURI__.event.emit("sync-changed", { space: "main" }));
    await $(`.topic-title=${other}`).waitForExist({ timeout: 5000 });
    await there("别处来了一枚");
    await nav("inbox");
    await nav("topics");
    await there("切回来");

    await click();
    await browser.waitUntil(async () => (await ids(ROW)).length === 0, { timeout: 5000, timeoutMsg: "没收起来" });
    await click();
    await still(TAGS, ROW, "再点开");
    expect(await ids(ROW)).toEqual(want);
  });
});
