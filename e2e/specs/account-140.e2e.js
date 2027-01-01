import { $, $$, expect, browser } from "@wdio/globals";
import { driveNotebookWindow, goNotebook, invoke } from "./support.js";

// 「账户」页(#140):几台、本月用了多少、到哪天、去付款、账户号、服务器、注销;首页与侧栏在快到期 / 用超时提一句;
// 账户在另一台上被注销了是哪一副样子。
// 状态照 devices.e2e.js 的形**经真事件总线喂**(生产里它的唯一输入通道就是 `sync-status`)。真注销、真换服务器在
// core 集成测(core/src/sync/transport/tests.rs 的 errand 那组)与真机走查里跑,不在这里重复。
// ⛔ 别点「去付款 / 再付一年」:它会在桌面上真开一个浏览器。

const ME = "01JQ8F0000AAAAAAAAAAAAAAAA";
const B = "01JQ8F0000BBBBBBBBBBBBBBBB";
const ACCOUNT = "01JQACCOUNT0000000000000000";
const MB = 1024 * 1024;
const DAY = 86_400_000;
const inDays = (n) => new Date(Date.now() + n * DAY).toISOString();

const ONLINE = {
  configured: true,
  state: "online",
  account_id: ACCOUNT,
  device_id: ME,
  server_url: "wss://sync.zhujian.app",
  peers_online: 1,
  error: null,
  frozen: [],
  suspended: 0,
  skew: false,
  clock_skew: false,
  boot_hint: null,
  roster: [{ device: ME, admin: true }, { device: B, admin: false }],
  account: null,
};
// 从没付过的那一形;付过的往上盖。
const FREE = { tier: null, expires_at: null, seat_quota: 2, used: 0.5 * MB, quota: 300 * MB, period_end: "2099-01-01T12:00:00Z" };
const PLUS = { ...FREE, tier: "plus", expires_at: inDays(200), seat_quota: 8, quota: 2048 * MB };
// 账户在另一台上被注销了:这台连上去,服务器就这么说。
const CLOSED = { state: "offline", peers_online: 0, roster: null, error: "这个账户已经注销了" };

const feed = (patch) => browser.execute((s) => window.__TAURI__.event.emit("sync-status", { space: "main", status: s }), { ...ONLINE, ...patch });
const click = (label) =>
  browser.execute((l) => {
    const b = [...document.querySelectorAll(".sync-panel button")].find((x) => x.textContent.trim() === l);
    if (!b) throw new Error(`面板里没有「${l}」`);
    b.click();
  }, label);
const esc = () => browser.execute(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
/** 面板此刻的样子:各行「是什么 → 多少」、钮(主钮带 *)、淡字那几句。 */
const read = () =>
  browser.execute(() => {
    const p = document.querySelector(".sync-panel");
    if (!p) return null;
    const rows = {};
    for (const k of p.querySelectorAll(".acct-k")) rows[k.textContent] = k.nextElementSibling.textContent;
    return {
      rows,
      buttons: [...p.querySelectorAll(".sync-body button")].map((b) => b.textContent.trim() + (b.classList.contains("primary") ? "*" : "")),
      notes: [...p.querySelectorAll(".sync-note, .dev-hint")].map((n) => n.textContent),
      wechat: p.querySelector(".acct-wechat b")?.textContent ?? null,
      side: document.getElementById("sync-word").hidden ? "" : document.getElementById("sync-word").textContent,
    };
  });
/** 喂一份、等页面真画成 `ok` 说的样子,交回那一份读数。 */
async function see(patch, ok, what) {
  await feed(patch);
  let got = null;
  await browser.waitUntil(async () => ((got = await read()), got !== null && ok(got)), { timeout: 5000, timeoutMsg: `喂进去的状态没画出来:${what}` });
  return got;
}

describe("「账户」页(#140)", () => {
  before(async () => {
    // 「已注销」那几格的账住 localStorage:随记页只许有一张活着,不然另一张先记了账、这一张就不重画(为什么 = driveNotebookWindow 头注;
    // 云端 Windows run 52289698535 上「正停在注销确认页时账户被另一台注销了」就是这样红的)。
    await driveNotebookWindow();
    await goNotebook("inbox");
    await browser.execute(() => document.getElementById("sync-entry").click());
    await $(".sync-panel").waitForExist({ timeout: 5000 });
  });

  after(async () => {
    // 把喂进去的假状态退回真值、面板收掉(别把「已配置」留给后面的 spec)。
    await browser.execute(() => {
      localStorage.removeItem("zhujian.sync-gone");
      document.querySelector(".sync-close")?.click();
    });
    const real = await invoke("sync_status");
    await browser.execute((s) => window.__TAURI__.event.emit("sync-status", { space: "main", status: s }), real);
  });

  it("首页平时一句不说;快到期、刚到期、用超了各提一句,侧栏跟着写", async () => {
    const calm = await see({ account: PLUS }, (g) => g.buttons.includes("账户"), "首页");
    expect(calm.notes).toEqual([]);
    expect(calm.side).toBe("");

    const soon = await see({ account: { ...PLUS, expires_at: inDays(12) } }, (g) => g.notes.length === 2, "快到期");
    expect(soon.notes[0]).toMatch(/^账户的有效期到\d{4}年\d+月\d+日。到期后能连的台数和每月流量会变少,笔记都在。$/);
    expect(soon.side).toBe("快到期");

    const past = await see(
      { account: { ...PLUS, expires_at: inDays(-5), seat_quota: 2, quota: 300 * MB, used: 412.3 * MB } },
      (g) => g.notes.length === 3,
      "已到期又用超",
    );
    expect(past.notes.at(-1)).toContain("加客服微信");
    expect(past.notes[0]).toMatch(/^账户的有效期\d{4}年\d+月\d+日到了,/);
    expect(past.notes[1]).toMatch(/^这个月用了 412\.3 MB,\d+月\d+日之前同步会慢一些,不会断。$/);
    expect(past.side).toBe("已到期");

    // 到期超过 30 天:不再提(不打算续的人别一直被催)。
    const long = await see({ account: { ...PLUS, expires_at: inDays(-40), seat_quota: 2 } }, (g) => g.notes.length === 0, "到期很久");
    expect(long.side).toBe("");
  });

  it("账户页:台数、用量、有效期;中文界面不给付款钮,到上限了才说加客服微信", async () => {
    await see({ account: FREE }, (g) => g.buttons.includes("账户"), "首页");
    await click("账户");
    const free = await see({ account: FREE }, (g) => "设备" in g.rows, "没付过");
    expect(free.rows["设备"]).toBe("2 台,最多 2 台");
    expect(free.rows["本月用量"]).toBe("0.5 MB(300 MB 以内不变慢,1月1日重新算)");
    expect("有效期" in free.rows).toBe(false);
    expect(free.rows["账户号"]).toBe(ACCOUNT);
    expect(free.rows["服务器"]).toBe("官网版(wss://sync.zhujian.app)");
    expect(free.wechat).toBe("zhujian-app"); // 2 台里连着 2 台:满了
    expect(free.buttons.join()).not.toContain("付");
    const room = await see({ account: { ...FREE, seat_quota: 4 } }, (g) => g.rows["设备"] === "2 台,最多 4 台", "还有空位");
    expect(room.wechat).toBe(null);
    const over = await see({ account: { ...FREE, seat_quota: 4, used: 301 * MB } }, (g) => g.rows["本月用量"].includes("超过"), "用超了");
    expect(over.wechat).toBe("zhujian-app");

    const plus = await see({ account: PLUS }, (g) => "有效期" in g.rows, "付过");
    expect(plus.rows["设备"]).toBe("2 台,最多 8 台");
    expect(plus.rows["本月用量"]).toContain("2 GB 以内不变慢");
    expect(plus.rows["有效期"]).toMatch(/^到\d{4}年\d+月\d+日$/);
    expect(plus.wechat).toBe(null);
    expect(plus.buttons.join()).not.toContain("付");

    const past = await see({ account: { ...PLUS, expires_at: inDays(-5), seat_quota: 2 } }, (g) => g.rows["有效期"]?.endsWith("到期了"), "已到期");
    expect(past.wechat).toBe("zhujian-app");
    expect(past.buttons.join()).not.toContain("付");
    // 自建服务器不归我们开,满了也不说。
    const own = await see({ account: FREE, server_url: "wss://sync.example.invalid" }, (g) => g.rows["服务器"] === "wss://sync.example.invalid", "自建服务器");
    expect(own.wechat).toBe(null);
  });

  it("英文界面:没开卖时哪一档都不给付款钮(shared/plan.ts 的 SELLING);不说客服微信", async () => {
    const was = await browser.execute(() => localStorage.getItem("zhujian.lang"));
    const reopen = async (lang) => {
      await browser.execute((l) => {
        if (l === null) localStorage.removeItem("zhujian.lang");
        else localStorage.setItem("zhujian.lang", l);
        location.reload();
      }, lang);
      await driveNotebookWindow();
      await goNotebook("inbox");
      await browser.execute(() => document.getElementById("sync-entry").click());
      await $(".sync-panel").waitForExist({ timeout: 5000 });
    };
    await reopen("en");
    try {
      await see({ account: FREE }, (g) => g.buttons.includes("Account"), "首页");
      await click("Account");
      const free = await see({ account: FREE }, (g) => g.rows["Devices"] === "2, up to 2", "没付过");
      expect(free.buttons.join()).not.toMatch(/pay/i); // 开卖后:toContain("Go to payment*")
      expect(free.wechat).toBe(null);
      const plus = await see({ account: PLUS }, (g) => g.rows["Devices"] === "2, up to 8", "付过");
      expect(plus.buttons.join()).not.toMatch(/pay/i); // 开卖后:toContain("Pay for another year"),能付,但不是主钮
      const past = await see({ account: { ...PLUS, expires_at: inDays(-5), seat_quota: 2 } }, (g) => g.rows["Devices"] === "2, up to 2", "已到期");
      expect(past.buttons.join()).not.toMatch(/pay/i); // 开卖后:toContain("Pay for another year*")
      // 自建服务器:不收钱。
      const own = await see({ account: FREE, server_url: "wss://sync.example.invalid" }, (g) => Object.values(g.rows).includes("wss://sync.example.invalid"), "自建服务器");
      expect(own.buttons.join()).not.toMatch(/pay/i);
      // 人手工设的档:付款小服务不动那种,付了也不生效。
      const hand = await see({ account: { ...FREE, tier: "owner", seat_quota: 8 } }, (g) => g.rows["Devices"] === "2, up to 8", "手工设的档");
      expect(hand.buttons.join()).not.toMatch(/pay/i);
      // 国内那台官方服务器上的账户照样能在网页上付。
      const cool = await see({ account: FREE, server_url: "wss://sync.zhujian.cool" }, (g) => Object.values(g.rows).some((v) => v.includes("sync.zhujian.cool")), "国内那台");
      expect(cool.buttons.join()).not.toMatch(/pay/i); // 开卖后:toContain("Go to payment*")
    } finally {
      await reopen(was);
      await see({ account: FREE }, (g) => g.buttons.includes("账户"), "换回中文");
      await click("账户");
      await see({ account: FREE }, (g) => "设备" in g.rows, "账户页");
    }
  });

  it("看不到台数用量时说为什么;注销只给管理设备,做不了的也说为什么", async () => {
    const off = await see({ state: "offline", peers_online: 0, roster: null }, (g) => !("设备" in g.rows), "没连着");
    expect(off.notes).toEqual(["连上服务器才看得到台数和用量。", "想注销账户,得先连着服务器。"]);
    expect(off.buttons).toEqual(["‹ 返回", "复制", "更改…"]);
    const old = await see({}, (g) => g.notes[0] === "这台服务器的版本旧,看不到台数和用量。", "服务器旧");
    expect(old.buttons).toContain("注销账户…");
    const member = await see(
      { account: FREE, roster: [{ device: ME, admin: false }, { device: B, admin: true }] },
      (g) => g.notes.some((n) => n.includes("徽章")),
      "不是管理设备",
    );
    expect(member.buttons).not.toContain("注销账户…");
  });

  it("注销另起一页:焦点在「取消」、付过的多说一句退款,Esc 一层一层退", async () => {
    await see({ account: FREE }, (g) => g.buttons.includes("注销账户…"), "管理设备");
    await click("注销账户…");
    const page = () =>
      browser.execute(() => ({
        q: document.querySelector(".sync-panel .dev-confirm-q")?.textContent ?? null,
        lines: [...document.querySelectorAll(".sync-panel .dev-confirm-list li")].map((l) => l.textContent),
        focus: document.activeElement?.textContent,
      }));
    const free = await page();
    expect(free.q).toBe("注销这个账户?");
    expect(free.focus).toBe("取消");
    expect(free.lines.length).toBe(2);
    expect(free.lines.join()).toContain("笔记一条不少");
    await esc();
    await browser.waitUntil(async () => (await read()).buttons.includes("注销账户…"), { timeout: 5000, timeoutMsg: "确认页按 Esc 没回账户页" });
    // 状态事件一来,确认页不被重画掉;付过的那一形多一句。
    await see({ account: PLUS }, (g) => "有效期" in g.rows, "付过");
    await click("注销账户…");
    await feed({ account: PLUS });
    await browser.pause(200);
    const paid = await page();
    expect(paid.lines.length).toBe(3);
    expect(paid.lines[2]).toContain("不到 14 天");
    await click("取消");
    await browser.waitUntil(async () => (await read()).buttons.includes("注销账户…"), { timeout: 5000, timeoutMsg: "点「取消」没回账户页" });
    await esc();
    await browser.waitUntil(async () => (await read()).buttons.includes("账户"), { timeout: 5000, timeoutMsg: "账户页按 Esc 没回首页" });
  });

  it("账户在另一台上被注销了:说明白、给「关掉同步」,不叫人去重置;服务器又认这台时自己收", async () => {
    const closed = await see(CLOSED, (g) => g.buttons.includes("关掉同步"), "账户已注销");
    expect(await $(".sync-panel .sync-stateline b").getText()).toBe("这个账户已注销");
    expect(closed.notes).toEqual(["这台上的内容都还在。以后在这台记的,也只留在这台。", "想再同步的话,先关掉同步,再重新创建一个账户。"]);
    expect(closed.buttons).toEqual(["关掉同步", "账户"]);
    expect(closed.side).toBe("已不再同步");
    // 被移出 / 被停用那一形不给「关掉同步」:它们还可能回得来。
    await browser.execute(() => localStorage.removeItem("zhujian.sync-gone"));
    const revoked = await see(
      { state: "offline", peers_online: 0, roster: null, error: "鉴权失败:账户被封禁,或本设备未注册/已吊销" },
      (g) => g.notes.some((n) => n.includes("重置当前空间")),
      "被移出",
    );
    expect(revoked.buttons).toEqual(["空间…", "账户"]);
    const back = await see({ account: FREE }, (g) => g.buttons.includes("添加设备*"), "服务器又认这台");
    expect(back.side).toBe("");
    expect((await $$(".sync-panel .sync-err")).length).toBe(0);
  });

  it("正停在账户页或注销确认页时账户被另一台注销了:自己回到写明原因的那一页", async () => {
    for (const deep of [false, true]) {
      await see({ account: FREE }, (g) => g.buttons.includes("账户"), "首页");
      await click("账户");
      await see({ account: FREE }, (g) => g.buttons.includes("注销账户…"), "账户页");
      if (deep) await click("注销账户…");
      const home = await see(CLOSED, (g) => g.buttons.includes("关掉同步"), deep ? "从注销确认页回来" : "从账户页回来");
      expect(home.notes[0]).toBe("这台上的内容都还在。以后在这台记的,也只留在这台。");
    }
  });
});
