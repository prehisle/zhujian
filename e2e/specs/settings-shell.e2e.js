import { $, expect, browser } from "@wdio/globals";
import { goNotebook, invoke } from "./support.js";

// 设置面板的「壳」三格(2026-08-31 用户当面点名的那轮):
// ①切分类面板几何一格不动(此前 `max-height` 只是上限、实高随内容 ⇒ 切类跳变);
// ②标题行有看得见的 ✕(此前只能 Esc / 点面板外 —— 没有任何可见入口);
// ③「说明」折叠默认收起、点开全文(「收纳不删」:backup-plan §9 那几段边界仍逐字在)。
//
// ⚠ 只测壳的形,不碰备份的行为面(那些在 backup.e2e.js / zz-backup-auto.e2e.js)。

async function openPanel() {
  await goNotebook("inbox");
  await browser.execute(() => document.getElementById("settings-entry").click());
  await $(".settings-panel").waitForExist({ timeout: 5000 });
}

async function closeByOverlay() {
  await browser.execute(() => {
    document.querySelector(".settings-overlay").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  await browser.waitUntil(async () => !(await $(".settings-overlay").isExisting()), {
    timeout: 5000,
    timeoutMsg: "点面板外该关掉设置面板",
  });
}

describe("设置面板壳:定高 · ✕ · 说明折叠", () => {
  it("切各类,面板几何一格不动(高度差全由右栏滚动吸收)", async () => {
    await openPanel();
    const rectNow = () =>
      browser.execute(() => {
        const r = document.querySelector(".settings-panel").getBoundingClientRect();
        return { top: r.top, height: r.height, width: r.width };
      });
    const base = await rectNow();
    // 定高必须真的比内容说了算:高度是钉死的数(560 或矮窗上的 100vh-48),不是 0。
    expect(base.height).toBeGreaterThan(300);
    for (const cat of ["hotkeys", "backup", "about", "general"]) {
      await browser.execute((c) => document.querySelector(`.settings-cat[data-cat="${c}"]`).click(), cat);
      expect(await rectNow()).toEqual(base);
    }
    await closeByOverlay();
  });

  it("标题行的 ✕ 看得见、点了真关面板", async () => {
    await openPanel();
    const close = await $(".settings-close");
    expect(await close.isDisplayed()).toBe(true);
    await browser.execute(() => document.querySelector(".settings-close").click());
    await browser.waitUntil(async () => !(await $(".settings-overlay").isExisting()), {
      timeout: 5000,
      timeoutMsg: "点 ✕ 该关掉设置面板",
    });
  });

  it("「说明」折叠:设置过备份默认收起、还没设置默认摊开;摊开后 §9 那几段边界逐字还在", async () => {
    // 库是全套 spec 累积的(backup.e2e 会把备份设上)⇒ 照此刻的真状态判哪一态;两态各自的断言都在下面。
    const st = await invoke("backup_status");
    const wantOpen = !st.configured && !st.problem && !st.blocked;
    await openPanel();
    await browser.execute(() => document.querySelector('.settings-cat[data-cat="backup"]').click());
    const notes = await $(".settings-pane[data-cat='backup'] .settings-notes");
    await notes.waitForExist({ timeout: 5000 });
    // 开不开是读到备份状态那一刻定的 ⇒ 等那一节画完(「读取中…」换成真内容)再看。
    await $(".settings-pane[data-cat='backup'] .bkup-body .hkset-row").waitForExist({ timeout: 8000 });
    const para = await $(".settings-pane[data-cat='backup'] .settings-notes .settings-sub");
    expect(await para.isExisting()).toBe(true); // 收纳不删:段落恒在 DOM
    expect(await browser.execute(() => document.querySelector(".settings-pane[data-cat='backup'] .settings-notes").open)).toBe(wantOpen);
    expect(await para.isDisplayed()).toBe(wantOpen);
    // 收着就点 summary 摊开:三段全可见,且 §9 那两段边界的关键词逐字在(⛔ 这三格是「收纳
    // 不删」的网 —— 谁哪天把段落真删了,这里先红)。
    if (!wantOpen) {
      await browser.execute(() =>
        document.querySelector(".settings-pane[data-cat='backup'] .settings-notes summary").click(),
      );
    }
    await browser.waitUntil(async () => para.isDisplayed(), { timeout: 3000 });
    const texts = await browser.execute(() =>
      [...document.querySelectorAll(".settings-pane[data-cat='backup'] .settings-notes .settings-sub")].map((n) =>
        n.textContent.trim(),
      ),
    );
    expect(texts.some((x) => x.includes("要靠你自己保管好"))).toBe(true);
    // W4 Q11 / WD-38 换了白话(「同步身份与账户密钥」→「登录同步账户用的钥匙」、「备份钥」→「备份密钥」),边界一句没少。
    expect(texts.some((x) => x.includes("登录同步账户用的钥匙"))).toBe(true);
    expect(texts.some((x) => x.includes("能看、也能改这个账户里的全部内容"))).toBe(true);
    expect(texts.some((x) => x.includes("备份密钥和数据文件夹还留在电脑上"))).toBe(true);
    await closeByOverlay();
  });

  // 盈利准备 C7 + C10:「关于」一类。只证三条命令真接上了(版本 / 本机库 / 网络自检),
  // ⛔ 不点「打开日志文件夹」—— 那一下会在跑测的桌面上弹资源管理器;它在真机验收里走过。
  it("「关于」:版本与构建戳在、本机库读得出、网络自检对不通的地址逐项报红", async () => {
    await openPanel();
    await browser.execute(() => document.querySelector('.settings-cat[data-cat="about"]').click());
    const pane = ".settings-pane[data-cat='about']";
    await browser.waitUntil(
      async () => /^v\d+\.\d+\.\d+$/.test(await browser.execute((p) => document.querySelector(`${p} .hkset-name`).textContent, pane)),
      { timeout: 5000, timeoutMsg: "版本号没填上" },
    );
    await browser.waitUntil(
      async () => (await browser.execute((p) => document.querySelectorAll(`${p} .about-kv dd`).length, pane)) === 6,
      { timeout: 5000, timeoutMsg: "本机库那六格没读出来" },
    );
    const kv = await browser.execute((p) => [...document.querySelectorAll(`${p} .about-kv dd`)].map((n) => n.textContent), pane);
    expect(kv[2]).toMatch(/^\d+$/); // 迁移版本
    // 自检:本机 1 号口没人听 ⇒ 本地五项绿、连服务器那项红(六项不短路,红哪项报哪项)。
    await browser.execute((p) => {
      const input = document.querySelector(`${p} .about-url`);
      input.value = "ws://127.0.0.1:1";
      input.closest(".hkset-row").querySelector("button").click();
    }, pane);
    await browser.waitUntil(
      async () => (await browser.execute((p) => document.querySelectorAll(`${p} .about-step`).length, pane)) === 6,
      { timeout: 20000, timeoutMsg: "网络自检没回六项" },
    );
    const steps = await browser.execute(
      (p) => [...document.querySelectorAll(`${p} .about-step`)].map((n) => n.classList.contains("ok")),
      pane,
    );
    expect(steps).toEqual([true, true, true, true, true, false]);
    await closeByOverlay();
  });
});
