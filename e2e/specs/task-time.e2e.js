import { browser, $, expect } from "@wdio/globals";
import { invoke, goNotebook, boardAction, dropColFloor } from "./support.js";

// A local calendar day `YYYY-MM-DD`, offset by N days from today — built from
// local date parts to match the frontend's localToday() (no UTC shift).
function ymd(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const taskByTitle = async (title) =>
  (await invoke("list_tasks")).find((t) => t.title === title) ?? null;

describe("任务时间维度 · 看板设置截止/优先级", () => {
  const T = "时间甲-缴水电费";

  before(async () => {
    // Create the task first, then mount the board so it renders on load().
    await invoke("create_task", { title: T });
    await goNotebook("board");
    await $(`.tcard*=${T}`).waitForExist({ timeout: 8000 });
  });

  it("⋯ 菜单截止 → 选日期 → 落库 due_on,卡片高亮今天", async () => {
    const today = ymd(0);
    // ㊺: the on-card chip is pure display now; open the date editor from the ⋯ menu's 截止.
    await boardAction(T, "截止");
    await $(`.tcard*=${T}`).$(".due-input").waitForExist({ timeout: 5000 });
    await browser.execute(
      (title, val) => {
        const card = [...document.querySelectorAll(".tcard")].find((c) =>
          c.textContent.includes(title),
        );
        const input = card.querySelector(".due-input");
        input.value = val;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
      T,
      today,
    );

    await browser.waitUntil(async () => (await taskByTitle(T))?.due_on === today, {
      timeout: 8000,
      timeoutMsg: "due_on 未写入库",
    });
    // 上一句等的是**库**,这一句看的是 **DOM** —— 中间必须有一次等重渲,不能靠"应该已经好了"。
    // 旧形是一次性 `browser.execute` + 一句 `expect`,而应用侧落账之后还要再走一趟 `list_tasks`
    // 才重渲整卡(`src/tasktime.ts::call` → `refresh`)⇒ 库满足的那一刻卡片往往还是**改之前**
    // 那张。旧注释「The card reloaded」是**假设**不是等待,529 那趟公开仓 CI(run 33225838969)
    // 上它真红过一次。⛔ 修法不是加 sleep(那是把判据错误当成时间不够治)。
    //
    // ⭐ 读数刻意做成**三态**:旧形那个 `?? false` 把「卡片还不在 DOM 上」和「卡片在、但没有
    // 那个类」压成同一个 false —— 前者是抖动、后者才是真缺陷,红了却分不出是哪一种。
    const readAccent = () =>
      browser.execute((title) => {
        const card = [...document.querySelectorAll(".tcard")].find((c) =>
          c.textContent.includes(title),
        );
        if (!card) return "absent";
        return card.classList.contains("due-today") ? "accent" : "no-accent";
      }, T);
    let seen = "never-read";
    await browser
      .waitUntil(async () => (seen = await readAccent()) === "accent", {
        timeout: 8000,
        timeoutMsg: "卡片没等到 due-today",
      })
      // `timeoutMsg` 是**调用那一刻**就定死的字符串,带不进最后一眼的读数 ⇒ 在这儿分岔。
      .catch((e) => {
        // ⛔ **别把「一次都没读成」也改写成「没等到那个类」** —— `readAccent` 自己抛(会话断了 /
        // execute 失败)时 `seen` 还是初值,照下面那两支写出来的话,消息会**指着一个没出问题的
        // 地方**,而那正是这条账本身在治的病。原样抛。⭐ 这条有刀:摘掉它之后,一次
        // `javascript error` 被改写成「卡片一直在 DOM 上⋯这是真缺陷」(读数在 progress-log 533)。
        if (seen === "never-read") throw e;
        throw new Error(
          seen === "absent"
            ? "8s 内卡片一直不在 DOM 上 —— 这是重渲/驱动那一侧的事,不是 due-today 没上"
            : seen === "accent"
              ? "恰在超时边界上才读到 due-today(条件已满足但 waitUntil 已判超时)"
              : `8s 内卡片一直在 DOM 上、却始终没有 due-today(最后一眼:${seen})—— 这是真缺陷`,
        );
      });
  });

  it("⋯ 菜单优先级 → 选「高」→ 落库 priority=3", async () => {
    // ㊺: open the priority picker from the ⋯ menu's 优先级, then pick 高 (.choice.p3;
    // 库里是 3 —— 点选走类名;屏上的词另断:903 起四枚钮读作「高 / 中 / 低 / 清除」、章读作「优先级·高」)。
    await boardAction(T, "优先级");
    await $(`.tcard*=${T}`).$(".choice.p3").waitForExist({ timeout: 5000 });
    const words = await browser.execute((title) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
      return [...card.querySelectorAll(".pri-slot .choice")].map((b) => b.textContent);
    }, T);
    expect(words).toEqual(["高", "中", "低", "清除"]);
    await browser.execute((title) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) =>
        c.textContent.includes(title),
      );
      card.querySelector(".choice.p3").click();
    }, T);

    await browser.waitUntil(async () => (await taskByTitle(T))?.priority === 3, {
      timeout: 8000,
      timeoutMsg: "priority 未写入库",
    });
    // Chained $(...).$(...) is fine; only combined `descendant *=text` is not.
    await expect($(`.tcard*=${T}`).$(".chip.pri.set.p3")).toExist();
    expect(await $(`.tcard*=${T}`).$(".chip.pri.set.p3").getText()).toBe("优先级·高");
  });
});

// 502:到期汇总(顶栏「逾期 M · 今天 N」+ 点开只看到期)。这是「截止时间提醒」的最小
// 可用形——不加通知插件、不动数据模型,只把已经在库里的 due_on 汇总到一处。
// **60-A 起再挂一段「N 天内 K」**(快到期提前预警,窗口 = 前端 DUE_SOON_DAYS = 3):
// ⛔ 那一段刻意**不进每日提醒通知**(通知仍只说逾期/今天,见 due-reminder.e2e.js)。
//
// ⚠ 计数按**整块看板**算,而看板上还有别的 describe / 别的 spec 留下的卡 ⇒ 断言一律走
// **基线 + 增量**,不写死绝对数(首版写死「今天 1」,同文件上一个 describe 那张「今天」
// 截止的卡当场把它打成「今天 2」)。
describe("任务时间维度 · 到期汇总", () => {
  const SOON_DAYS = 3; // 与前端 src/tasktime.ts 的 DUE_SOON_DAYS 同值(两处都改才算改窗口)
  const NOW = "到期甲-今天交的";
  const LATE = "到期乙-早该做的";
  const FREE = "到期丙-没截止";
  const SOON = "到期丁-后天要的"; // 落在窗口内(+2)
  const FAR = "到期己-下周才要"; // 落在窗口外(+SOON_DAYS+1),⭐ 这一张是边界的阴性对照
  const ids = [];
  let base = { now: 0, late: 0, soon: 0 };

  /** 库里此刻有多少张「今天到期 / 已逾期 / 快到期」(与前端 dueAttentionState + isDueSoon
   *  同口径:纯日历日字符串比 + 完成的任务不算——做完的不该继续占计数,即使截止日已过去)。 */
  async function dueCounts() {
    const today = ymd(0);
    const edge = ymd(SOON_DAYS); // 窗口最后一天(含),再往后不算
    const all = (await invoke("list_tasks")).filter((t) => t.status !== "done");
    return {
      now: all.filter((t) => t.due_on === today).length,
      late: all.filter((t) => t.due_on && t.due_on < today).length,
      soon: all.filter((t) => t.due_on && t.due_on > today && t.due_on <= edge).length,
    };
  }
  const chip = () =>
    browser.execute(() => {
      const b = document.querySelector("#due-soon");
      return {
        shown: !b.hidden,
        text: b.querySelector(".lbl").textContent,
        late: b.classList.contains("late"),
        active: b.classList.contains("active"),
      };
    });
  /** 汇总钮此刻该说什么(三者皆零 = 整枚藏起)。四种组合各有自己的句子,⛔ 别只测有逾期那种。 */
  async function expectChip(now, late, soon) {
    const c = await chip();
    if (now + late + soon === 0) {
      expect(c.shown).toBe(false);
      return;
    }
    expect(c.shown).toBe(true);
    const head = late > 0 ? `逾期 ${late} · 今天 ${now}` : `今天到期 ${now}`;
    const tail = ` · ${SOON_DAYS} 天内 ${soon}`;
    expect(c.text).toBe(
      late + now === 0 ? `${SOON_DAYS} 天内到期 ${soon}` : soon === 0 ? head : head + tail,
    );
    // ⛔ 那个颜色只跟着逾期走:快到期不是坏消息,不该抢眼。
    expect(c.late).toBe(late > 0);
  }
  const cardTitles = () =>
    browser.execute(() => [...document.querySelectorAll(".tcard .ttitle")].map((p) => p.textContent));

  before(async () => {
    base = await dueCounts(); // 先取基线,再种自己的五张
    for (const [title, due] of [
      [NOW, ymd(0)],
      [LATE, ymd(-3)],
      [FREE, null],
      [SOON, ymd(2)],
      [FAR, ymd(SOON_DAYS + 1)],
    ]) {
      const id = await invoke("create_task", { title });
      ids.push(id);
      if (due) await invoke("set_task_due", { id, dueOn: due });
    }
    await goNotebook("board");
    await $(`.tcard*=${FREE}`).waitForExist({ timeout: 8000 });
  });

  after(async () => {
    await browser.execute(() => {
      const b = document.querySelector("#due-soon");
      if (b && b.classList.contains("active")) b.click(); // ⛔ 别把「只看到期」泄漏给后面
    });
    for (const id of ids) {
      await invoke("archive_task", { id });
      await invoke("purge_task", { id });
    }
  });

  it("有逾期 → 顶栏报出逾期与今天各几条,只有「逾期 N」那一截上颜色;那张卡不挂彩条", async () => {
    await expectChip(base.now + 1, base.late + 1, base.soon + 1);
    expect((await chip()).active).toBe(false);
    // #163:有颜色的只有「逾期 N」那一截字和卡上那枚日期;整张卡和别的卡一个样 —— 没有左边彩条、没有描边、没有投影。
    const look = await browser.execute(([late, free]) => {
      const card = (t) => [...document.querySelectorAll(".v-board .tcard")].find((c) => c.textContent.includes(t));
      const tok = (v) => {
        const d = document.createElement("i");
        d.style.color = `var(${v})`;
        document.body.append(d);
        const c = getComputedStyle(d).color;
        d.remove();
        return c;
      };
      const plain = (c) => {
        const s = getComputedStyle(c);
        return { w: [s.borderLeftWidth, s.borderRightWidth], edge: s.borderLeftColor === s.borderRightColor, before: getComputedStyle(c, "::before").content, img: s.backgroundImage, bg: s.backgroundColor, shadow: s.boxShadow };
      };
      const btn = document.querySelector("#due-soon");
      const chip = getComputedStyle(card(late).querySelector(".chip.due"));
      return {
        due: tok("--due"),
        soft: tok("--ink-soft"),
        lateText: btn.querySelector(".due-late").textContent,
        late: getComputedStyle(btn.querySelector(".due-late")).color,
        rest: getComputedStyle(btn).color,
        chip: { color: chip.color, bg: chip.backgroundColor, edge: chip.borderTopColor },
        lateCard: plain(card(late)),
        freeCard: plain(card(free)),
      };
    }, [LATE, FREE]);
    expect(look.lateText).toBe(`逾期 ${base.late + 1}`);
    expect(look.late).toBe(look.due);
    expect(look.rest).toBe(look.soft);
    expect(look.chip).toEqual({ color: look.due, bg: "rgba(0, 0, 0, 0)", edge: "rgba(0, 0, 0, 0)" });
    expect(look.lateCard).toEqual(look.freeCard);
    expect(look.lateCard).toEqual({ w: ["1px", "1px"], edge: true, before: "none", img: "none", bg: look.lateCard.bg, shadow: "none" });
  });

  // 60-A 的边界:窗口是「今天之后 SOON_DAYS 天内(含)」。⭐ **判据要能证伪** —— 只断言
  // 「FAR 没被算进去」证不出边界画在哪儿(把窗口改成 0 天它照样绿)。这里改成一次问两句:
  // SOON(+2,窗口内)必须被算上,FAR(+SOON_DAYS+1,窗口外)必须没有 ⇒ 边界真的落在
  // SOON_DAYS 与 SOON_DAYS+1 之间;并且现算一遍「若窗口无上界会是什么样」再断言 ≠ 它。
  it(`只算窗口内的:+2 天的算进来、+${SOON_DAYS + 1} 天的不算(边界两侧各一张)`, async () => {
    const c = await dueCounts();
    expect(c.soon).toBe(base.soon + 1); // SOON 进来了,FAR 没有
    const noCeiling = (await invoke("list_tasks")).filter(
      (t) => t.status !== "done" && t.due_on && t.due_on > ymd(0),
    ).length;
    // 前置自证:这两个数必须真的不同,否则「有上界」这件事本身没被这批数据考验到。
    expect(noCeiling).toBeGreaterThan(c.soon);
    await expectChip(base.now + 1, base.late + 1, base.soon + 1);
  });

  it("点一下 → 只剩到期/逾期/快到期的卡、按最近到期在前排;再点 → 全部回来", async () => {
    await browser.execute(() => document.querySelector("#due-soon").click());
    await browser.waitUntil(async () => !(await cardTitles()).includes(FREE), {
      timeout: 8000,
      timeoutMsg: "点「到期」后没截止的卡还在",
    });
    const titles = await cardTitles();
    expect(titles).toContain(NOW);
    expect(titles).toContain(LATE);
    expect(titles).toContain(SOON); // 60-A:快到期的也要留在视野里
    expect(titles).not.toContain(FAR); // 窗口外的仍被筛掉(⇒ 上面那句不是「筛选整个失灵」)
    expect((await chip()).active).toBe(true);

    // B:列内序变成按截止日 —— LATE(逾期 3 天)该排在 NOW(今天到期)前面、NOW 又该排在
    // SOON(+2 天)前面,尽管创建顺序是 NOW → LATE → SOON(手动/创建时间序都会把 NOW 排
    // 最前,能把两种排序分辨出来)。三张都在默认落点 todo 列,故直接在该列内比相对顺序,
    // 不受别的 spec 遗留卡干扰。
    const todoOrder = await browser.execute(() =>
      [...document.querySelectorAll(".col.todo .tcard .ttitle")].map((p) => p.textContent),
    );
    expect(todoOrder.indexOf(LATE)).toBeLessThan(todoOrder.indexOf(NOW));
    expect(todoOrder.indexOf(NOW)).toBeLessThan(todoOrder.indexOf(SOON));

    await browser.execute(() => document.querySelector("#due-soon").click());
    await browser.waitUntil(async () => (await cardTitles()).includes(FREE), {
      timeout: 8000,
      timeoutMsg: "再点一次没回到全部",
    });
  });

  // 60-A 的核心价值那一格:今天什么事都没有、但后天有 —— 钮**仍要在**,只说快到期那一段,
  // 且**不上颜色**。⛔ 这一例正是「按 late+now 藏起」那个旧条件的阴性对照:不改 paintDueSoon
  // 的隐藏条件,这一例必红(钮会整枚藏起)。
  it("今天与逾期都为零、只有快到期 → 钮仍在,只说「N 天内到期 K」且不上颜色", async () => {
    const today = ymd(0);
    // 把全库「今天到期 / 已逾期」的那些临时摘掉截止(含基线那几张),只留窗口内的。
    const others = (await invoke("list_tasks")).filter(
      (t) => t.due_on && t.due_on <= today && !ids.includes(t.id),
    );
    try {
      for (const t of others) await invoke("set_task_due", { id: t.id, dueOn: null });
      for (const id of [ids[0], ids[1]]) await invoke("set_task_due", { id, dueOn: null }); // NOW / LATE
      await goNotebook("board");
      await $(`.tcard*=${FREE}`).waitForExist({ timeout: 8000 });
      const c = await dueCounts();
      expect(c.now + c.late).toBe(0); // 前置真的成立了(否则下面那句在验别的东西)
      expect(c.soon).toBeGreaterThan(0);
      await browser.waitUntil(async () => (await chip()).text === `${SOON_DAYS} 天内到期 ${c.soon}`, {
        timeout: 8000,
        timeoutMsg: "只剩快到期时,汇总钮没说「N 天内到期 K」",
      });
      const shown = await chip();
      expect(shown.shown).toBe(true);
      expect(shown.late).toBe(false);
    } finally {
      for (const t of others) await invoke("set_task_due", { id: t.id, dueOn: t.due_on });
      await invoke("set_task_due", { id: ids[0], dueOn: ymd(0) });
      await invoke("set_task_due", { id: ids[1], dueOn: ymd(-3) });
    }
  });

  it("一条到期都没有时整枚藏起(不摆一个恒亮的 0)", async () => {
    // 这一格要的是「真的一条都没有」,故连基线那几张也临时摘掉截止 —— 记下原值,
    // finally 里逐条还回去(⛔ 别留下改过的别人的数据)。
    // ⚠ 60-A 起摘的面从「due_on <= today」放宽到**所有有截止日的**:窗口内那些如今也
    // 会把钮点亮,只摘到期那半的话这一例永远等不到「藏起」。
    const others = (await invoke("list_tasks")).filter((t) => t.due_on && !ids.includes(t.id));
    try {
      for (const t of others) await invoke("set_task_due", { id: t.id, dueOn: null });
      for (const id of ids) await invoke("set_task_due", { id, dueOn: null });
      await goNotebook("board");
      await $(`.tcard*=${FREE}`).waitForExist({ timeout: 8000 });
      await browser.waitUntil(async () => (await chip()).shown === false, {
        timeout: 8000,
        timeoutMsg: "一条到期都没有了,汇总钮还挂着",
      });
    } finally {
      for (const t of others) await invoke("set_task_due", { id: t.id, dueOn: t.due_on });
    }
  });

  it("完成的任务不再计入逾期/今天,卡片也不再带逾期记号(G)", async () => {
    const DONE_LATE = "到期戊-已完成但曾逾期";
    const before = await dueCounts(); // dueCounts() 已排除 done,这是「加一张 done 卡不该变」的基线
    const id = await invoke("create_task", { title: DONE_LATE });
    try {
      await invoke("set_task_due", { id, dueOn: ymd(-5) });
      await invoke("update_task_status", { id, to: "done" });
      await goNotebook("board");
      await $(".col.done").$(`.tcard*=${DONE_LATE}`).waitForExist({ timeout: 8000 });
      // 顶栏汇总:done 卡不该把逾期数顶上去(数字不变,或本就该藏起的仍然藏着)。
      await expectChip(before.now, before.late, before.soon);
      // 卡片本身:done 列里那张不该再带 due-overdue。
      // ⚠ 这一句要求卡的截止日**此刻仍是过去的**,否则它恒真 ⇒ ⛔ 下面那格挪截止日的动作
      // 必须排在它后面,别图顺手往上搬。
      const accent = await browser.execute((title) => {
        const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
        return card ? card.classList.contains("due-overdue") : "absent";
      }, DONE_LATE);
      expect(accent).toBe(false);
      // 60-A 把同一条裁决延到新那一档:把这张 done 卡的截止挪进快到期窗口,`soon` 也不许动
      // (isDueSoon 走的是 dueAttentionState ⇒ 完成的恒不算)。
      await invoke("set_task_due", { id, dueOn: ymd(2) });
      await goNotebook("board");
      await $(".col.done").$(`.tcard*=${DONE_LATE}`).waitForExist({ timeout: 8000 });
      await expectChip(before.now, before.late, before.soon);
    } finally {
      await invoke("archive_task", { id });
      await invoke("purge_task", { id });
    }
  });
});

// 510:窄列里 `.task-meta` 的两个行内编辑器,文字不许排成两行、卡片不许被撑破。
//
// ⚠ **判据走「这段文字排了几行」,不看高度** —— 拿 Range 量 client rects,数**不同的 y** 有几个。
// 高度会随字号档 / 行高 / padding 漂,而「排了几行」是那件事本身。
// ⛔ **别退回「数 rect 个数」**(510 那版就是这么写的,522 在 WebView2 138 上实测证伪):
// 同一行上可以有多个 rect(实测同 `y` 同高、宽 288 与 96 的两个)⇒ 那把尺答的是「这段文字被
// 切成了几段」,不是「排了几行」。它在这两例上今天恰好还绿,是因为 高/中/低/清除 都是固定短词
// 不触发分段 —— 那是运气不是判据,失效方向是**假红**。字据与复现见 e2e/probes/tagpick-long.e2e.js 头注。
// ⚠ 新尺仍假定「同一行上各段 rect 的顶边相同」:哪天这几枚钮里混进**不同字号的段**(加图标那种),
// 同一行也可能落进两个 y ⇒ 假红会以更窄的形回来。⛔ 这是推理不是字据(没造过混合字号的输入)。
// ⚠ **窗宽 950 是量出来的,别改成 1100**:1100 那档卡宽 198,改前改后都不折
// ⇒ 在那儿断言等于什么都没断言(改前的实测:折行只在 1000 及以下出现)。
// ⚠ 四条断言**缺一不可**,它们盯的是两个不同的患:`lines` 盯钮在自己内部折(屏上读作
// 「清 / 除」),两条 `overflow` 盯「只加 nowrap 不让整枚换行」那个替代患 —— 钮缩到
// min-content 就顶住不动,整行撑破卡片、列体长出横滚条。
describe("任务时间维度 · 窄列里行内编辑器不折行也不撑破卡片", () => {
  const T = "窄列甲-缴水电费";
  let id;

  before(async () => {
    id = await invoke("create_task", { title: T });
    await invoke("set_task_due", { id, dueOn: ymd(0) });
    await goNotebook("board"); // 它自己会把窗摆回 1100,故窄窗必须在它之后设
    await $(`.tcard*=${T}`).waitForExist({ timeout: 8000 });
    await browser.setWindowSize(950, 700);
    await dropColFloor();
    await browser.pause(250);
  });

  after(async () => {
    await browser.setWindowSize(1260, 700); // ⛔ 别把窄窗泄漏给后面的 spec
    await invoke("archive_task", { id });
    await invoke("purge_task", { id });
  });

  /** slot 里每个**有文字**的孩子各排了几行(`.due-input` 是 input,没有文字节点,自然落选)
      + 卡片与列体的横向溢出。 */
  const measure = (title, slotSel) =>
    browser.execute(
      (t, sel) => {
        const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(t));
        const slot = card.querySelector(sel);
        const body = card.closest(".col-body") ?? card.parentElement;
        const lines = (elm) => {
          const r = document.createRange();
          r.selectNodeContents(elm);
          return new Set([...r.getClientRects()].map((rc) => Math.round(rc.y))).size;
        };
        return {
          cardW: card.clientWidth,
          cardOverflow: card.scrollWidth - card.clientWidth,
          bodyOverflow: body.scrollWidth - body.clientWidth,
          lines: [...slot.children].filter((b) => b.textContent.trim()).map(lines),
        };
      },
      title,
      slotSel,
    );

  it("优先级选择器:四枚钮各排一行,卡片与列体都不横向溢出", async () => {
    await boardAction(T, "优先级");
    await $(`.tcard*=${T}`).$(".pri-slot .choice").waitForExist({ timeout: 5000 });
    const m = await measure(T, ".pri-slot");
    // 前置断言:确认真的在窄列里量。⛔ 少了它,窗宽哪天被别处改宽,上面三条会安静地恒绿。
    expect(m.cardW).toBeLessThan(180);
    expect(m.lines).toEqual([1, 1, 1, 1]);
    expect(m.cardOverflow).toBe(0);
    expect(m.bodyOverflow).toBe(0);
  });

  it("截止编辑器:「清除」链接排一行,卡片与列体都不横向溢出", async () => {
    await boardAction(T, "截止");
    await $(`.tcard*=${T}`).$(".due-slot .due-input").waitForExist({ timeout: 5000 });
    const m = await measure(T, ".due-slot");
    expect(m.cardW).toBeLessThan(180);
    expect(m.lines).toEqual([1]);
    expect(m.cardOverflow).toBe(0);
    expect(m.bodyOverflow).toBe(0);
  });

  // 903:三档改叫「高 / 中 / 低」(en High / Medium / Low)—— 章从「优先级·P1」变成带汉字 / 英文长词的一枚。
  // 窄列里:章自己不折行、不撑破卡片与列体,截止那枚章还在(没被挤掉)。英文档最长的那组(「Priority · Medium」
  // 与四枚钮 High / Medium / Low / Clear)本套件是中文档、切语言要整窗重载 ⇒ 把**字典里的英文原文**直接写进同一批
  // 节点上量(量的是 CSS 装不装得下这几个词,词从 locales 来不来由 i18n 门禁守)。
  it("优先级的章与选择器换成词之后:窄列里不折行、不撑破、不挤掉截止章(中文与英文最长词)", async () => {
    await boardAction(T, "优先级");
    await $(`.tcard*=${T}`).$(".choice.p2").waitForExist({ timeout: 5000 });
    await browser.execute((title) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
      card.querySelector(".choice.p2").click();
    }, T);
    await $(`.tcard*=${T}`).$(".chip.pri.set.p2").waitForExist({ timeout: 8000 });
    const read = (title, chipText) =>
      browser.execute(
        (t, text) => {
          const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(t));
          const body = card.closest(".col-body") ?? card.parentElement;
          const pri = card.querySelector(".chip.pri.set");
          const due = card.querySelector(".chip.due.set");
          if (text !== null) pri.textContent = text;
          const lines = (elm) => {
            const r = document.createRange();
            r.selectNodeContents(elm);
            return new Set([...r.getClientRects()].map((rc) => Math.round(rc.y))).size;
          };
          const cr = card.getBoundingClientRect();
          const dr = due.getBoundingClientRect();
          const pr = pri.getBoundingClientRect();
          return {
            text: pri.textContent,
            cardW: card.clientWidth,
            cardOverflow: card.scrollWidth - card.clientWidth,
            bodyOverflow: body.scrollWidth - body.clientWidth,
            priLines: lines(pri),
            dueLines: lines(due),
            dueShown: dr.width > 0 && dr.left >= cr.left && dr.right <= cr.right,
            priInside: pr.left >= cr.left && pr.right <= cr.right,
            // 两枚章不许叠在一起:要么各占一行,要么同一行上左右不相交(slot 被挤瘪时章会溢出自己的 slot、盖到截止章上,
            // 而卡片的 scrollWidth 不长 —— 阴性对照量出来的形,光看溢出逮不到)。
            apart: Math.abs(pr.top - dr.top) > 4 || pr.left >= dr.right || dr.left >= pr.right,
          };
        },
        title,
        chipText,
      );
    const fit = { cardOverflow: 0, bodyOverflow: 0, priLines: 1, dueLines: 1, dueShown: true, priInside: true, apart: true };
    const zh = await read(T, null);
    expect(zh.cardW).toBeLessThan(180); // 前置:真在窄列里
    expect(zh.text).toBe("优先级·中");
    expect(zh).toMatchObject(fit);
    const en = await read(T, "Priority · Medium");
    expect(en).toMatchObject(fit);
    // 选择器那一排:英文四个词,各一行、不撑破
    await boardAction(T, "优先级");
    await $(`.tcard*=${T}`).$(".pri-slot .choice").waitForExist({ timeout: 5000 });
    await browser.execute((title) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(title));
      [...card.querySelectorAll(".pri-slot .choice")].forEach((b, i) => (b.textContent = ["High", "Medium", "Low", "Clear"][i]));
    }, T);
    const m = await measure(T, ".pri-slot");
    expect(m.lines).toEqual([1, 1, 1, 1]);
    expect(m.cardOverflow).toBe(0);
    expect(m.bodyOverflow).toBe(0);
    await browser.keys("Escape"); // 收起选择器(没写库),别把展开态留给下一例
  });

  // 566(用户面 61):顶栏字母态里「到期汇总」只有 .lbl、没有 +/计数/键帽 ⇒ 隐掉文字就塌成一个空椭圆
  // (559 截图照出来的,实测 27×11)。现在留一个记号:图标 + 三段合一的总数。这只只断「字母态下钮上有可见的字、且不是
  // 全名」;字母态由下面那只自己钉住(894),不靠窗宽。
  // ⛔ 前置断言(全名真的隐了)少不得:窗宽哪天被改回 1100,后面两条会安静地恒绿。
  // ⚠ 894:W4 A20 起页头按「这一刻装不装得下」挑档(board.ts::fitHeader),**窗 950 只在 Windows 的字宽下恰是字母态** ——
  // 893 起看板标题变短(看板名),Linux / WebKitGTK 在 950 装得下第 2 档,这只在公开 CI 上连红两趟(全名还在 ⇒ 可见 1 段)。
  // 这只验的是**字母态那组 CSS** 给这枚钮留了记号,不是「950 挑哪档」(挑档由 board.e2e「顶栏恒一行」守)
  // ⇒ 在同一次 execute 里把页头**钉进字母态**(= FIT_TIERS 末档)、量、再原样还回(同步完成,观察者插不进来)。
  it("顶栏字母态:「到期汇总」不是空椭圆", async () => {
    const m = await browser.execute(() => {
      const shown = (el) => [...el.querySelectorAll("span")].filter((s) => s.getClientRects().length > 0).map((s) => s.textContent.trim());
      const hdr = document.querySelector(".v-board header");
      const was = hdr.getAttribute("class") ?? "";
      hdr.classList.remove("hdr-nok", "hdr-letter");
      hdr.classList.add("hdr-letter");
      const due = document.querySelector("#due-soon");
      const out = { dueHidden: due.hidden, due: shown(due), dueW: Math.round(due.getBoundingClientRect().width) };
      hdr.setAttribute("class", was);
      return out;
    });
    expect(m.dueHidden).toBe(false); // 本 describe 造的那条今天到期 ⇒ 这枚钮必在
    // 158 G3 / Q13(WD-29):字母态里多一枚线稿图标(.ico,无文字)在总数前面 ⇒ 可见的是 ["", 总数]。
    expect(m.due.length).toBe(2); // 全名隐了,只剩图标 + 记号
    expect(m.due[0]).toBe(""); // 图标(svg,不带字)
    expect(m.due[1]).toMatch(/^\d+$/); // 记号是个纯数字(三段合一的总数)
    expect(Number(m.due[1])).toBeGreaterThanOrEqual(1);
    // 改前是 27px(纯 padding + 边框);记号上身后至少得比它宽。
    expect(m.dueW).toBeGreaterThan(30);
  });
});

// 524:更窄的一档 —— 原生 `<input type=date>` 有自己的最小内在宽度(实测恒 128px),
// 510 的 `flex-wrap` 治不了它(换行只在「两个以上的东西挤不下」时有用,这里是**一个东西
// 自己就太宽**)。修法 = 与 topic-slot/chip 同一套的**两层 `min-width: 0`**。
//
// ⚠ **窗宽 820 是量出来的,别改宽**:上面那只用的 950 → 卡宽 161,而这个患的门槛在**卡宽 138**
// ⇒ 在 950 那档断言等于什么都没断言(改前改后都是 0)。820 → 卡宽 **128**,改前 `card+13`
// / 列体横滚条 `body+8`,余量够大。
// ⚠ **只断言不溢出,不断言「日期读得全」**:原生 date 的内容在 UA shadow DOM 里,页内量不到;
// 逐档可读性是**截图**判的(探针 `pri-fold` 的 `out-due-*.png`),读数在 progress-log 524 ——
// ⭐ 卡宽 ≥128 日期完整,118 起裁成 `2026/08/`。**那是知情的取舍,不是这只测该管的事。**
describe("任务时间维度 · 更窄的列里截止编辑器也不撑破卡片", () => {
  const T = "窄列乙-缴水电费";
  let id;

  before(async () => {
    id = await invoke("create_task", { title: T });
    await invoke("set_task_due", { id, dueOn: ymd(0) });
    await goNotebook("board"); // 它自己会把窗摆回 1100,故窄窗必须在它之后设
    await $(`.tcard*=${T}`).waitForExist({ timeout: 8000 });
    await browser.setWindowSize(820, 700);
    await dropColFloor();
    await browser.pause(250);
  });

  after(async () => {
    await browser.setWindowSize(1260, 700); // ⛔ 别把窄窗泄漏给后面的 spec
    await invoke("archive_task", { id });
    await invoke("purge_task", { id });
  });

  it("卡宽 ~128 时:截止编辑器缩得下去,卡片与列体都不横向溢出", async () => {
    await boardAction(T, "截止");
    await $(`.tcard*=${T}`).$(".due-slot .due-input").waitForExist({ timeout: 5000 });
    const m = await browser.execute((t) => {
      const card = [...document.querySelectorAll(".tcard")].find((c) => c.textContent.includes(t));
      const body = card.closest(".col-body") ?? card.parentElement;
      const input = card.querySelector(".due-slot .due-input");
      return {
        cardW: card.clientWidth,
        inputW: Math.round(input.getBoundingClientRect().width),
        cardOverflow: card.scrollWidth - card.clientWidth,
        bodyOverflow: body.scrollWidth - body.clientWidth,
      };
    }, T);
    // 前置断言:确认真的在那一档量。⛔ 少了它,窗宽哪天被别处改宽,下面三条会安静地恒绿。
    expect(m.cardW).toBeLessThan(140);
    // ⭐ 承重的那一格:输入框**真的缩了**(改前它在任何窗宽下恒 128)。
    // ⛔ 只断言「不溢出」不够 —— 哪天有人把整个编辑器藏起来,那两格也会是 0。
    expect(m.inputW).toBeLessThan(120);
    expect(m.cardOverflow).toBe(0);
    expect(m.bodyOverflow).toBe(0);
  });
});
