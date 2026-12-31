import { $, browser, expect } from "@wdio/globals";
import { boardAction, driveNotebookWindow, goNotebook, invoke, tryInvoke } from "./support.js";

// 反馈(#154,docs/feedback-plan.md)的电脑这一半。守的是对用户许下的那几句:
//   没点「发送」一个字都不出去、没发过的一处都不连 / 现场里没有人写的字 / 没送到时字和图都还在,再发不会变成两条 /
//   摆出来的图才发、发的就是摆出来的 / 有回信会说一声,今天问成过不再问 / 认不出的错后面有「去反馈」。
// ⛔⛔ **绝不往外发**:收信那两个口在页面里顶掉(`stub`)。页面一载入就可能去问回信(那时还没顶上)⇒ 每次换页**之前**先把
//   「发过的」清掉,要在等回信的那条顶好了再种。只留一张随记页活着(driveNotebookWindow),另一张页没人顶它的 fetch。
// 现场抹字用合成的 `unhandledrejection` 喂:走的是同一只监听、同一只 `scrub`,两个引擎都稳。
// 证不了、另走的:真发到付款小服务再收、回(work_data 里的本机台子跑过)、真手机。

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ID = "0123456789abcdef0123456789abcdef";

/** 顶掉收信的两个口。`mode`:"" 都成 / "off" 连不上 / "busy" 有点忙 / "hold" 先扣着,`window.__fbGo()` 才放行。 */
const stub = (mode, replies = {}) =>
  browser.execute(
    (m, r) => {
      window.__fbReal ??= window.fetch;
      window.__fbSent = [];
      window.fetch = async (u, o) => {
        const url = String(u?.url ?? u);
        if (!/\/feedback(\/replies)?$/.test(url)) return window.__fbReal.call(window, u, o);
        window.__fbSent.push({ url, body: JSON.parse(o.body) });
        if (m === "hold") await new Promise((go) => (window.__fbGo = go));
        if (m === "off") throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify(url.endsWith("/replies") ? r : {}), { status: m === "busy" ? 429 : 200 });
      };
    },
    mode,
    replies,
  );
const sent = () => browser.execute(() => window.__fbSent);
const asked = () => browser.execute(() => localStorage.getItem("zhujian.feedback-asked") === new Date().toDateString());
const forget = () => browser.execute(() => ["zhujian.feedback", "zhujian.feedback-asked"].forEach((k) => localStorage.removeItem(k)));

async function open() {
  await browser.execute(() => document.getElementById("feedback-entry").click());
  await $(".fb-overlay").waitForExist({ timeout: 5000 });
}
async function shut() {
  await browser.execute(() => document.querySelector(".fb-close").click());
  await $(".fb-overlay").waitForExist({ timeout: 5000, reverse: true });
}
const write = (text) =>
  browser.execute((v) => {
    const a = document.querySelector(".fb-text");
    a.value = v;
    a.dispatchEvent(new Event("input"));
  }, text);
const press = () => browser.execute(() => document.querySelector(".fb-foot .primary").click());
/** 框底下那句话等到变成 `cls` 那一类,回那句话。 */
async function said(cls) {
  let now = null;
  await browser.waitUntil(
    async () => {
      now = await browser.execute(() => { const p = document.querySelector(".fb-foot p"); return p && [p.className, p.textContent]; });
      return now?.[0] === cls;
    },
    { timeout: 8000, timeoutMsg: `框底下一直没说 ${cls} 那一类的话` },
  );
  return now[1];
}
/** 往写字框里贴一张图(合成的 paste,走真处理器);`reopen` = 同一口气把框关掉又开(图这会儿必定还没缩完)。回此刻摆着几张。 */
const paste = (reopen = false) =>
  browser.execute(
    (b64, again) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "a.png", { type: "image/png" }));
      document.querySelector(".fb-text").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      if (again) {
        document.querySelector(".fb-close").click();
        document.getElementById("feedback-entry").click();
      }
      return document.querySelectorAll(".fb-pic").length;
    },
    PNG,
    reopen,
  );
const shots = () => browser.execute(() => document.querySelectorAll(".fb-pic").length);
/** 眼前看得见的那条「修好了」回信(量的是那个点上真是它,不是 DOM 里有)。 */
const seenReply = () =>
  browser.execute(() => {
    const r = [...document.querySelectorAll(".fb-reply")].find((n) => n.textContent.includes("修好了"));
    const b = r.getBoundingClientRect();
    return r.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) ? r.textContent : `在 ${Math.round(b.top)},看不见`;
  });
const waitShots = (n, why) => browser.waitUntil(async () => (await shots()) === n, { timeout: 8000, timeoutMsg: why });

describe("反馈(#154)", () => {
  before(async () => {
    await driveNotebookWindow();
  });
  beforeEach(async () => {
    await forget();
    await goNotebook("inbox");
    await stub("");
  });
  after(async () => {
    await forget(); // 后面的 spec 开窗时不该去问回信
  });

  it("没发过的:回到前台、打开反馈都一处不连;入口后面不写「回信」", async () => {
    await browser.execute(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await open();
    expect(await browser.execute(() => document.getElementById("feedback-word").hidden)).toBe(true);
    expect(await browser.execute(() => document.querySelector(".fb-foot .primary").disabled)).toBe(true); // 没写字发不了
    await write("写了不点发送");
    await shut();
    await open(); // 关掉再开,写的还在
    expect(await browser.execute(() => document.querySelector(".fb-text").value)).toBe("写了不点发送");
    await shut();
    expect(await sent()).toEqual([]);
  });

  it("现场里没有人写的字:引号里的、路径、网址、IP、账户号都抹掉;系统错误码与 SQLite 那几句留着", async () => {
    const cases = [
      ["标签「甲」秘密」已存在", "标签「…」已存在"],
      ["列「甲」里还有卡「秘密", "列「…」里还有卡「…"],
      ["连接服务器超时:wss://private.example/sync", "连接服务器超时:wss://…"],
      ["局域网监听绑不上(10.0.0.5:0:permission denied)", "局域网监听绑不上(…:permission denied)"],
      ["设备 01MARTA8P6VPGMQNFYDNHW4X7F 已注册", "设备 …4X7F 已注册"],
      ["写不进 C:\\Users\\Alice\\秘密 项目\\a.md:系统找不到指定的路径。 (os error 3)", "写不进 … (os error 3)"],
      ["写不进 \\\\nas\\秘密\\备份:找不到网络路径。 (os error 53)", "写不进 … (os error 53)"],
      // 名字里带冒号的(macOS 访达里的「/」存成的就是它)
      ["打不开 /Users/alice/12:26 秘密/备份:Permission denied (os error 13)", "打不开 … (os error 13)"],
      ["读文件身份失败/home/alice/秘密/x.sqlite3:No such file or directory (os error 2)", "读文件身份失败… (os error 2)"],
      ["空间 main 的库打不开 C:\\Users\\Alice\\x.sqlite3:database disk image is malformed", "空间 main 的库打不开 … database disk image is malformed"],
      ["error sending request for url (https://zhujian.app/updates/latest.json)", "error sending request for url (https://…)"],
      ["这一轮 12/26 的 3/4 没做完", "这一轮 12/26 的 3/4 没做完"],
      // 名字自己就像错误码的:只留最后头那一处
      ["打不开 /home/alice/(os error 13800)(os error 138000)/备份:Permission denied (os error 13)", "打不开 … (os error 13)"],
    ];
    await browser.execute((words) => {
      for (const w of words) window.dispatchEvent(new PromiseRejectionEvent("unhandledrejection", { promise: Promise.resolve(), reason: w }));
    }, cases.map((c) => c[0]));
    await open();
    let scene = "";
    await browser.waitUntil(async () => (scene = await browser.execute(() => document.querySelector(".fb-scene pre").textContent)).includes("rejected"), {
      timeout: 8000,
      timeoutMsg: "现场一直没抄出来",
    });
    const lines = scene.split("\n").filter((l) => l.includes(" rejected ")).map((l) => l.replace(/^.* rejected /, ""));
    expect(lines).toEqual(cases.map((c) => c[1]));
    expect(scene).toMatch(/^app +\d+\.\d+\.\d+ \(/);
    expect(scene).toMatch(/^db +SQLite /m);
    // 系统那行要有真的系统版本:Linux 上页面自己说不出是哪家,由壳报
    expect(scene).toMatch(process.platform === "linux" ? /^system .*\| .+, (X11|Wayland) .+, installed, WebKit 2\.\d+/m : /^system .*\| Windows \d+/m);
    expect(scene).toContain("tap button"); // 点过侧栏那几下
    await shut();
  });

  it("没送到:字还在、再发编号不变;有点忙说的是另一句;送到了才清、列进「发过的」", async () => {
    await open();
    await write("把卡片往右拖,松手又弹回来了。\n试了两次。");
    await stub("off");
    await press();
    expect(await said("err")).toContain("连不上");
    const [first] = await sent();
    expect(first.url).toMatch(/^https:\/\/sync\.zhujian\.app\/feedback$/);
    expect(Object.keys(first.body).sort()).toEqual(["id", "pics", "scene", "text"]);
    expect(first.body.id).toMatch(/^[0-9a-f]{32}$/);
    expect(first.body.scene).toBe(await browser.execute(() => document.querySelector(".fb-scene pre").textContent)); // 发的就是摆出来的那份

    await stub("busy");
    await press();
    await browser.waitUntil(async () => (await said("err")).includes("有点忙"), { timeout: 5000, timeoutMsg: "有点忙时说的不是那一句" });

    await stub("");
    await write("把卡片往右拖,松手又弹回来了。\n重开就好了。");
    await browser.execute(() => document.querySelector(".fb-scene input").click()); // 不带这台电脑的情况
    await press();
    expect(await said("ok")).toBe("收到了,谢谢你。");
    const [again] = await sent();
    expect(again.body).toEqual({ id: first.body.id, text: "把卡片往右拖,松手又弹回来了。\n重开就好了。", scene: "", pics: [] });
    expect(
      await browser.execute(() => ({
        text: document.querySelector(".fb-text").value,
        scene: document.querySelector(".fb-scene input").checked,
        list: [...document.querySelectorAll(".fb-item")].map((n) => n.textContent.replace(/^\d+-\d+/, "").trim()),
      })),
    ).toEqual({ text: "", scene: true, list: ["把卡片往右拖,松手又弹回来了。 · 还没回"] });

    await write("另一件事");
    await press();
    await browser.waitUntil(async () => (await sent()).length === 2, { timeout: 5000 });
    expect((await sent())[1].body.id).not.toBe(first.body.id); // 发成了,下一条是新编号
    await shut();
  });

  it("图:没缩完就点发送,等它缩完一起走;缩着的时候关掉又开,摆在新开的那只里;发着才到的,发完再摆出来", async () => {
    await open();
    await write("两张图");
    // 一口气:选图、点发送。图这会儿一张都没缩好
    const at = await browser.execute((b64) => {
      const png = () => new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "a.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(png());
      dt.items.add(png());
      const f = document.querySelector(".fb-panel input[type=file]");
      f.files = dt.files;
      f.dispatchEvent(new Event("change"));
      document.querySelector(".fb-foot .primary").click();
      return [document.querySelectorAll(".fb-pic").length, document.querySelector(".fb-foot .primary").textContent, document.querySelector(".fb-pics").inert];
    }, PNG);
    expect(at).toEqual([0, "正在发…", true]);
    expect(await said("ok")).toBe("收到了,谢谢你。");
    const pics = (await sent())[0].body.pics;
    expect(pics.map((p) => p.slice(0, 4))).toEqual(["/9j/", "/9j/"]); // JPEG
    expect(await shots()).toBe(0);

    // 贴一张,当场关掉又开
    expect(await paste(true)).toBe(0);
    await waitShots(1, "缩完的图没摆进新开的那只框");

    // 发着时又贴一张:这一趟里没有它,发完它摆出来,跟着下一条
    await stub("hold");
    await write("先发这一张");
    await press();
    await browser.waitUntil(async () => (await sent()).length === 1, { timeout: 8000, timeoutMsg: "一直没发出去" });
    await paste();
    await browser.execute(() => window.__fbGo());
    expect(await said("ok")).toBe("收到了,谢谢你。");
    expect((await sent())[0].body.pics.length).toBe(1);
    await waitShots(1, "发着时贴的那张没摆出来");
    await browser.execute(() => document.querySelector(".fb-pic button").click());
    expect(await shots()).toBe(0);

    // 最多三张
    for (let i = 0; i < 4; i++) await paste();
    await waitShots(3, "该摆出三张");
    expect(await said("err")).toBe("最多贴 3 张图");
    // 三张一模一样的,点一张的 ✕ 只收那一张
    for (let left = 2; left >= 0; left--) {
      await browser.execute(() => document.querySelector(".fb-pic button").click());
      expect(await shots()).toBe(left);
    }
    await shut();
  });

  it("有回信:右下角说一声、入口写「回信」,「去看看」看得到;看过就收;今天问成过不再问", async () => {
    const back = () => browser.execute(() => window.dispatchEvent(new Event("focus")));
    await back(); // 这会儿一条在等的都没有:不算问过一趟,底下那趟不必隔一小时
    await stub("", { [ID]: { at: Date.now(), text: "修好了,下一版就有。" } });
    await browser.execute((id) => {
      // 要回的那条排在最底下、上头还有十来条:不挪过去就在框外
      const more = Array.from({ length: 12 }, (_, i) => ({ id: "f".repeat(30) + String(i).padStart(2, "0"), at: Date.now() - i * 1000, head: `第 ${i} 条`, reply: { at: 1, text: "看到了" }, seen: true }));
      localStorage.setItem("zhujian.feedback", JSON.stringify([...more, { id, at: Date.now() - 86_400_000, head: "拖不动" }]));
      localStorage.setItem("zhujian.feedback-asked", new Date().toDateString());
    }, ID);
    await back();
    expect(await sent()).toEqual([]); // 今天问过了

    await browser.execute(() => localStorage.removeItem("zhujian.feedback-asked"));
    await back();
    await $(".undo-toast").waitForExist({ timeout: 5000 });
    expect(await asked()).toBe(true);
    expect(await browser.execute(() => document.querySelector(".undo-toast .undo-text").textContent)).toBe("你发的反馈,我回了");
    expect(await browser.execute(() => document.getElementById("feedback-word").hidden)).toBe(false);
    expect((await sent()).map((s) => s.body)).toEqual([{ ids: [ID] }]);

    await browser.execute(() => document.querySelector(".undo-toast .undo-go").click());
    await $(".fb-reply").waitForExist({ timeout: 5000 });
    expect(await seenReply()).toBe("回信修好了,下一版就有。");
    expect(await browser.execute(() => document.getElementById("feedback-word").hidden)).toBe(true);
    await shut();
    await back();
    expect((await sent()).length).toBe(1); // 问成过、也没有在等的了
  });

  it("正写着字时来的回信:不挪他的屏、不算看过,入口写着「回信」;关掉再开就摆到眼前", async () => {
    await stub("hold", { [ID]: { at: Date.now(), text: "修好了,下一版就有。" } });
    await browser.execute((id) => {
      const more = Array.from({ length: 12 }, (_, i) => ({ id: "f".repeat(30) + String(i).padStart(2, "0"), at: Date.now() - i * 1000, head: `第 ${i} 条`, reply: { at: 1, text: "看到了" }, seen: true }));
      localStorage.setItem("zhujian.feedback", JSON.stringify([...more, { id, at: Date.now() - 86_400_000, head: "拖不动" }]));
    }, ID);
    await open(); // 打开就去问,先扣着
    await write("又想起一件事");
    await browser.execute(() => window.__fbGo());
    await browser.waitUntil(() => browser.execute(() => !!document.querySelector(".fb-reply[data-new]")), { timeout: 5000, timeoutMsg: "回信没添进来" });
    expect(await browser.execute(() => [document.querySelector(".fb-panel").scrollTop, document.getElementById("feedback-word").hidden])).toEqual([0, false]);
    await shut();
    await open();
    expect(await seenReply()).toBe("回信修好了,下一版就有。");
    expect(await browser.execute(() => document.getElementById("feedback-word").hidden)).toBe(true);
    await write("");
    await shut();
  });

  /** 让壳的那条命令回一句错(别的照走)。 */
  const failing = (cmd, why) =>
    browser.execute(
      (c, w) => {
        window.__fbIpc ??= window.fetch;
        window.fetch = (u, o) =>
          new RegExp(`/${c}(\\?|$)`).test(String(u?.url ?? u))
            ? Promise.resolve(new Response(JSON.stringify(w), { status: 200, headers: { "Tauri-Response": "error", "Content-Type": "application/json" } }))
            : window.__fbIpc.call(window, u, o);
      },
      cmd,
      why,
    );

  it("认不出的错后面有「去反馈」,点了开反馈框;认得出的没有", async () => {
    const fail = async (why) => {
      await failing("capture_note", why);
      await browser.execute(() => {
        document.querySelector(".v-inbox .compose-input").value = "随手一条";
        document.querySelector(".v-inbox .compose-add").click();
      });
    };
    const line = () => browser.execute(() => [...document.querySelectorAll(".v-inbox .err-next")].map((b) => b.textContent));

    await fail("Query returned no rows");
    await browser.waitUntil(() => browser.execute(() => document.querySelector(".v-inbox").textContent.includes("Query returned no rows")), {
      timeout: 5000,
      timeoutMsg: "认得出的那句错没显出来",
    });
    expect(await line()).toEqual([]);

    await fail("没见过的错「秘密」");
    await browser.waitUntil(async () => (await line()).length === 1, { timeout: 5000, timeoutMsg: "认不出的错后面没有那枚钮" });
    expect(await line()).toEqual(["去反馈"]);
    await browser.execute(() => document.querySelector(".v-inbox .err-next").click());
    await $(".fb-overlay").waitForExist({ timeout: 5000 });
    let scene = "";
    await browser.waitUntil(async () => (scene = await browser.execute(() => document.querySelector(".fb-scene pre").textContent)).length > 1, { timeout: 8000 });
    expect(scene).toContain("capture_note");
    expect(scene).toContain("没见过的错「…」");
    expect(scene).not.toContain("秘密");
    await shut();
    await browser.execute(() => (document.querySelector(".v-inbox .compose-input").value = ""));
  });

  it("叠在留言框上面打开:Esc 只收反馈框,留言框和没发出去的那句都还在", async () => {
    const title = "E2E-反馈-留言";
    await tryInvoke("create_task", { title });
    await goNotebook("board");
    await stub("");
    await boardAction(title, "留言");
    await $(".cm-overlay").waitForExist({ timeout: 5000 });
    await failing("add_item_comment", "没见过的错");
    await browser.execute(() => {
      document.querySelector(".cm-input").value = "写了一半";
      document.querySelector(".cm-send").click();
    });
    await $(".cm-err .err-next").waitForExist({ timeout: 5000 });
    await $(".cm-err .err-next").click();
    await $(".fb-overlay").waitForExist({ timeout: 5000 });
    expect(await browser.execute(() => document.activeElement.className)).toBe("fb-text");
    await browser.keys("Escape");
    await $(".fb-overlay").waitForExist({ timeout: 5000, reverse: true });
    expect(
      await browser.execute(() => ({ text: document.querySelector(".cm-overlay .cm-input")?.value, on: document.activeElement.textContent })),
    ).toEqual({ text: "写了一半", on: "去反馈" });
    await browser.keys("Escape");
    await $(".cm-overlay").waitForExist({ timeout: 5000, reverse: true });
    for (const c of await invoke("list_tasks")) {
      if (c.title !== title) continue;
      await invoke("archive_task", { id: c.id });
      await invoke("purge_task", { id: c.id });
    }
  });
});
