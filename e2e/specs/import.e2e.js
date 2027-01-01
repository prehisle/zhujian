import { $, browser, expect } from "@wdio/globals";
import { goNotebook, invoke, tryInvoke } from "./support.js";

// 「从别的软件导入」(#157,docs/import-plan.md)的电脑这一半。守的是界面自己管的那几件:
//   先看清楚再写 / 先后照原来的 / 再导一次不会变两份 / 整批撤得回、贴的字还给他 / 做完的他勾了才搬 /
//   多了自己分几趟、先后还是对的 / 半路关掉框也照写、写完说一声 / 读不了的文件说清楚。
// 认字的规则在 `scripts/test-import.mjs`,写库、撤回、跳过的规则在 core `import/tests.rs`,这里不重复。
//
// ⚠ 库是全套 spec 累积的 ⇒ 只看自己这一例种下的那几条(每例一个开头,前一例红了不连累后一例),末了撤回干净。
// ⚠ 那枚「各家怎么导出来 ↗」会开系统浏览器,⛔ 别点。

let nth = 0;
let P = "";

async function open() {
  await browser.execute(() => document.getElementById("settings-entry").click());
  await $(".settings-panel").waitForExist({ timeout: 5000 });
  await browser.execute(() => {
    document.querySelector('.settings-cat[data-cat="backup"]').click();
    document.getElementById("import-open").click();
  });
  await $(".im-panel").waitForExist({ timeout: 5000 });
}
const shut = () => browser.execute(() => document.querySelector(".im-panel .fb-head .fb-close").click());
/** 框里这会儿写着什么。 */
const look = () =>
  browser.execute(() => {
    const o = document.querySelector(".im-panel");
    const seen = (s) => [...o.querySelectorAll(s)].filter((e) => e.offsetParent !== null).map((e) => e.textContent.trim());
    const go = o.querySelector(".im-go");
    return {
      count: seen(".im-count")[0] ?? "",
      dest: seen(".im-out .seg-btn.on")[0] ?? "",
      notes: seen(".im-notes li"),
      rows: seen(".im-list .im-words"),
      go: go.textContent,
      off: go.disabled,
      say: o.querySelector(".fb-foot p").textContent,
      cls: o.querySelector(".fb-foot p").className,
      last: seen(".im-last p")[0] ?? "",
      text: o.querySelector(".im-text").value,
      file: seen(".im-file-name")[0] ?? "",
    };
  });
/** 等到框里 `ok` 了,回那一刻的样子;等不到就把样子印出来。 */
async function until(ok, what) {
  let now = null;
  try {
    await browser.waitUntil(async () => ok((now = await look())), { timeout: 10000 });
  } catch {
    throw new Error(`${what}:等不到。框里是 ${JSON.stringify(now)}`);
  }
  return now;
}
/** 回:打完这一刻「导入」是不是灰的。 */
const type = (text) =>
  browser.execute((v) => {
    const a = document.querySelector(".im-text");
    a.value = v;
    a.dispatchEvent(new Event("input"));
    return document.querySelector(".im-go").disabled;
  }, text);
const choose = (name, bytes) =>
  browser.execute(
    (n, b) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(b)], n));
      const input = document.querySelector(".im-panel input[type=file]");
      input.files = dt.files;
      input.dispatchEvent(new Event("change"));
    },
    name,
    [...bytes],
  );
const press = (sel) => browser.execute((s) => document.querySelector(s).click(), sel);
const mine = async (cmd) => (await invoke(cmd)).filter((r) => (r.content ?? r.title).startsWith(P));
const words = (rows) => rows.map((r) => (r.content ?? r.title).slice(P.length));
/** 框背后那一页(随记)上有没有这一条。 */
const behind = (text, want) =>
  browser.waitUntil(() => browser.execute((t, w) => [...document.querySelectorAll(".v-inbox .note")].some((n) => n.textContent.includes(t)) === w, text, want), {
    timeout: 8000,
    timeoutMsg: `框背后的随记页没跟上:「${text}」${want ? "没出来" : "还在"}`,
  });
/** 撤回这一批,等它说完。 */
async function undo() {
  await press(".im-undo");
  await press(".im-undo-yes");
  return until((s) => s.cls === "ok", "撤回");
}

describe("从别的软件导入", () => {
  beforeEach(async () => {
    P = `E2E-导入${++nth}-`;
    await goNotebook("inbox");
    await browser.execute(() => localStorage.removeItem("zhujian.import-last"));
    await open();
  });

  it("贴字:先看清单再写,先后照原来的;整批撤得回、贴的字还给他;再导一次一条都不重", async () => {
    const text = `# ${P}家\n- ${P}甲\n- [ ] ${P}乙\n${P}丙`;
    await type(text);
    const seen = await until((s) => !s.off, "认出来");
    expect(seen.rows).toEqual([`${P}甲`, `${P}乙`, `${P}丙`]);
    expect(seen.go).toBe("导入 3 条");
    expect(seen.dest).toContain("随记"); // 光是字,没有截止、没有做完的
    expect(seen.notes).toEqual([`会新建 1 个标签:${P}家`]);
    expect(await mine("list_ideas")).toEqual([]); // 点之前一条都没写

    await press(".im-go");
    const did = await until((s) => s.last !== "", "写完");
    expect(did.last).toContain("导入了 3 条");
    expect(did.text).toBe(""); // 导成了才清
    const rows = await mine("list_ideas");
    expect(words(rows)).toEqual(["甲", "乙", "丙"]); // 从新到旧排,第一行在最上面
    expect(new Set(rows.map((r) => r.created_at)).size).toBe(3); // 没写创建时间的各差一毫秒:同一刻的先后说不准
    expect(rows.map((r) => r.topics.map((t) => t.title))).toEqual([[`${P}家`], [`${P}家`], [`${P}家`]]);
    await behind(`${P}甲`, true);

    await press(".im-undo"); // 先问一句,焦点落在「取消」
    expect(await browser.execute(() => document.activeElement.className)).toContain("im-undo-no");
    expect((await look()).last).toContain("3 条都会进回收站");
    await press(".im-undo-yes");
    const back = await until((s) => s.cls === "ok" && !s.off, "撤回以后又认出来");
    expect(back.say).toBe("撤回了 3 条,都在回收站里。");
    expect(back.text).toBe(text);
    expect(back.last).toBe("");
    expect(await mine("list_ideas")).toEqual([]);
    await behind(`${P}甲`, false);
    expect(words(await mine("list_archived")).sort()).toEqual(["甲", "乙", "丙"].sort());
    expect((await invoke("list_topics")).some((t) => t.title === `${P}家`)).toBe(false); // 这次新建的标签也收走

    await press(".im-go"); // 在回收站里的不算「已经有了」
    await until((s) => s.last !== "", "又写一遍");
    await type(text);
    const again = await until((s) => s.count !== "" && s.notes.length > 0, "再贴同一份");
    expect(again.notes).toEqual(["3 条已经有了,跳过"]);
    expect([again.go, again.off]).toEqual(["导入 0 条", true]);
    await type("");
    await undo();
  });

  it("表格:截止、优先级、标签都带过来;做完的他勾了才搬,直接进归档、写着哪天做完;「去看看」落到那张卡", async () => {
    await choose(
      "todo.csv",
      Buffer.from(
        "Subject,Due Date,Priority,Status,Date Completed,Categories\r\n" +
          `${P}早做完的,,Normal,Completed,2026-05-01,\r\n` +
          `${P}交房租,2027-01-05,High,Not Started,,${P}家\r\n`,
      ),
    );
    const seen = await until((s) => !s.off, "认出来");
    expect([seen.file, seen.count, seen.go]).toEqual(["todo.csv", "认出 2 条", "导入 1 条"]);
    expect(seen.dest).toContain("看板");
    await browser.execute(() => document.querySelector(".im-done input").click());
    expect((await look()).go).toBe("导入 2 条");

    await press(".im-go");
    await until((s) => s.last !== "", "写完");
    const [card] = await mine("list_tasks");
    expect([card.due_on, card.priority, card.topics.map((t) => t.title)]).toEqual(["2027-01-05", 3, [`${P}家`]]);
    const [sealed] = await mine("list_sealed_tasks");
    expect(sealed.title).toBe(`${P}早做完的`);
    expect(new Date(sealed.done_at).toLocaleDateString("en-CA")).toBe("2026-05-01");

    await press(".im-see"); // 落到头一条没做完的,不是归档里那条
    await browser.waitUntil(
      () => browser.execute((t) => [...document.querySelectorAll(".v-board .tcard")].some((c) => c.textContent.includes(t)), `${P}交房租`),
      { timeout: 8000, timeoutMsg: "点了「去看看」,看板上没见到那张卡" },
    );
    expect(await $(".im-panel").isExisting()).toBe(false);
    await open();
    expect((await undo()).say).toBe("撤回了 2 条,都在回收站里。");
    expect(await mine("list_sealed_tasks")).toEqual([]);
    await press(".im-file .fb-close"); // 撤回把那份文件还回来了,放下它
  });

  it("多了自己分几趟写:先后还是对的,一份里自己重复的一条不少,一次撤回全部", async () => {
    // 真的一趟是 5000 条;这里把「一趟几条」改小。拦在 fetch 这一层,理由见 space-walk159-s2.e2e.js 头注。
    await browser.execute(() => {
      window.__imFetch = window.fetch;
      window.__imGoes = 0;
      window.fetch = async function (input, init) {
        const url = typeof input === "string" ? input : input.url;
        const base = ["http://ipc.localhost/", "https://ipc.localhost/", "ipc://localhost/"].find((p) => url.startsWith(p));
        const cmd = base === undefined ? "" : decodeURIComponent(url.slice(base.length).split("?")[0]);
        if (cmd === "import_items") window.__imGoes += 1;
        const r = await window.__imFetch.call(window, input, init);
        if (cmd !== "import_check") return r;
        const data = { ...(await r.clone().json()), max_items: 2 };
        const h = new Headers(r.headers);
        h.delete("content-length");
        return new Response(JSON.stringify(data), { status: r.status, headers: h });
      };
    });
    try {
      const order = ["一", "同样的", "三", "同样的", "五"];
      await type(order.map((w) => P + w).join("\n"));
      for (const [k, cmd] of [[0, "list_ideas"], [1, "list_tasks"]]) {
        expect((await until((s) => !s.off, "认出来")).go).toBe("导入 5 条");
        await browser.execute((i) => {
          window.__imGoes = 0;
          document.querySelectorAll(".im-out .seg-btn")[i].click(); // 头一枚是随记,第二枚是看板
          document.querySelector(".im-go").click();
        }, k);
        expect((await until((s) => s.last !== "" && s.go === "导入", "写完")).last).toContain("导入了 5 条");
        expect(await browser.execute(() => window.__imGoes)).toBe(3);
        expect(words(await mine(cmd))).toEqual(order);
        expect((await undo()).say).toBe("撤回了 5 条,都在回收站里。");
        expect(await mine(cmd)).toEqual([]);
      }
    } finally {
      await browser.execute(() => {
        window.fetch = window.__imFetch;
      });
      await type("");
    }
  });

  it("标签名长过一条的上限:带着它的那条先说不搬,不带标签就搬得了", async () => {
    const huge = "长".repeat(69_000); // 上限 200 KB,一个字 3 字节
    await type(`${P}没标签的\n# ${huge}\n${P}带着的`);
    const seen = await until((s) => !s.off, "认出来");
    expect([seen.go, seen.rows, seen.notes]).toEqual(["导入 1 条", [`${P}没标签的`], ["1 条太长,没有导入"]]);
    expect(await browser.execute(() => document.querySelector(".im-tags").textContent.length)).toBeLessThan(100); // 摆出来只给开头
    await browser.execute(() => document.querySelector(".im-tags input").click());
    const bare = await look();
    expect([bare.go, bare.off, bare.notes]).toEqual(["导入 2 条", false, []]);
    await press(".im-go");
    await until((s) => s.last !== "", "写完");
    expect(words(await mine("list_ideas"))).toEqual(["没标签的", "带着的"]);
    await undo();
    await type("");
  });

  it("写到一半把框关掉:照写完,右下角说一声;再打开还撤得回", async () => {
    await type(`${P}关了也写`);
    await until((s) => !s.off, "认出来");
    await browser.execute(() => {
      document.querySelector(".im-go").click();
      document.querySelector(".im-panel .fb-head .fb-close").click();
    });
    await browser.waitUntil(() => browser.execute(() => [...document.querySelectorAll(".undo-toast")].some((e) => e.textContent.includes("导入了 1 条"))), {
      timeout: 8000,
      timeoutMsg: "写完了没说一声",
    });
    expect(words(await mine("list_ideas"))).toEqual(["关了也写"]);
    await open();
    await undo();
    await type("");
  });

  it("读不了的文件说清楚是哪种,先前选的那只也放下;关了再开,贴的字还在", async () => {
    await type(`${P}先这样`);
    await until((s) => !s.off, "认出来");
    expect(await type(`${P}留着`)).toBe(true); // 改了还没重新认完,不许照旧的那份导
    await until((s) => s.rows[0] === `${P}留着` && !s.off, "重新认出来");
    await choose("a.csv", Buffer.from(`标题,创建时间\n${P}表里的,2026/03/04\n${P}另一条,03/04/2026\n`));
    const csv = await until((s) => s.file === "a.csv" && !s.off, "换成文件");
    expect(csv.rows).toEqual([`${P}表里的`, `${P}另一条`]);
    const off = await browser.execute(() => {
      document.querySelector(".im-slash").click();
      return document.querySelector(".im-go").disabled;
    });
    expect(off).toBe(true); // 换了日子的读法也一样
    expect((await until((s) => !s.off, "换个读法")).notes).not.toEqual(csv.notes);
    await choose("b.xlsx", [0x50, 0x4b, 3, 4, 20, 0]);
    const no = await until((s) => s.cls === "err" && !s.off, "说读不了");
    expect(no.say).toContain("Excel 自己的文件格式读不了");
    expect([no.file, no.rows]).toEqual(["", [`${P}留着`]]);
    await shut();
    await open();
    expect((await until((s) => !s.off, "再打开")).text).toBe(`${P}留着`);
    await type("");
    await shut();
    expect((await tryInvoke("import_items", { boardId: null, items: [], earlier: [] })).ok).toBe(false); // 空的一批壳那头也不收
  });
});
