// 手机上正文清单的两件事:连着勾不丢(#139)、长按一项的方框拖着换位置(#27);外加点标题不被底下的 💬 抢走(#22)。
// 驱动形(要真触摸、要按着不放:CDP `Input.dispatchTouchEvent` 走原生输入管线,touch-action 与滚动识别都真生效)。
//
//   node scripts/android-cdp.mjs forward
//   node scripts/cdp-acceptance-checklist-touch.mjs     # 打印 {pass, steps, residue};--shots <目录> 拖到一半截真屏(只有安卓)
//   鸿蒙模拟器:… --port 9423(⛔ 不带就是连着 9222 的那台手机,会往它的库里播种)。5.0 与 7.0 都跑得过(12-25)。
//
// 逐格:
//  勾  同一刻连点两枚(第二下必落在第一下写库的当口),两勾都在;别的卡上开着没写完的标签名(重画一直延后)时连勾三枚都在,
//      屏上 = 库里。
//  拖  带孩子的一块挪到最后:只有那几行换了位置、历史多一版;松在原地不写库;按住不动就松,照样勾得上;没按住就划 = 滚页面;
//      折起来的长卡不落到夹线底下;伸出屏外的长清单拖到屏底会自动滚、能放到最后;随记面同样拖得动。
//  点  有留言的一行卡:点标题(正对着 💬 的上方)开的是这张卡,点 💬 开的是留言。
//
// 前置:devtools 包、app 在前台、没开任何面、没有草稿。自播种、自清场(彻底删),末了核库零残留。
// 诚实边界:CDP 触摸不是真手指(震动、手指盖住多少看不到);看板形(横放 / 平板)不在内。
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { openSession, pageTarget, sleep } from "./lib/cdp.mjs";
import { JS_CENSUS, censusDiff } from "./lib/cdp-assets.mjs";

const at = process.argv.indexOf("--shots");
const SHOTS = at < 0 ? null : process.argv[at + 1];
const port = process.argv.indexOf("--port");
const J = JSON.stringify;
const M = `CKTOUCH-${Date.now()}`;
const out = { pass: false, steps: [] };
const ok = (name, good, detail) => {
  out.steps.push({ name, ok: !!good, ...(good ? {} : { detail }) });
  console.error(`${good ? "ok  " : "RED "} ${name}`);
};

const s = await openSession((await pageTarget(port < 0 ? 9222 : Number(process.argv[port + 1]))).webSocketDebuggerUrl, { timeoutMs: 30000 });
const ev = (x) => s.evaluate(x);
const sp = (await ev(`localStorage.getItem("zhujian.last-space")`)) ?? "main";
const inv = (cmd, args = {}) => ev(`window.__TAURI__.core.invoke(${J(cmd)}, ${J({ spaceId: sp, ...args })})`);
const until = async (x, ms = 6000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (await ev(x).catch(() => false)) return true;
  throw new Error(`等不到:${x}`);
};
const card = (id) => `document.querySelector('#timeline article.card[data-id="${id}"]')`;
const box = (id, n) => `${card(id)}.querySelector('.content .ckbox[data-ck="${n}"]')`;
const content = async (id) => (await inv("list_timeline")).find((x) => x.id === id).content;
const lines = async (id) => (await content(id)).split("\n").slice(1);
const mode = async (m, id) => {
  // 已经在这一面时别再点:再点一次「随记」= 打开记一笔,把卡盖住。
  await ev(`(()=>{const b=document.querySelector('#bottombar [data-mode="${m}"]');if(!b.classList.contains("active"))b.click();return 1})()`);
  await until(`${card(id)}!==null`);
  await sleep(300);
};
const center = async (id, n) => {
  await ev(`(()=>{${box(id, n)}.scrollIntoView({block:"center"});return 1})()`);
  await sleep(250);
  return ev(`(()=>{const r=${box(id, n)}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
};
const touch = (type, p) => s.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [p] : [] });
/** 从 a 按下、按住 hold 毫秒、分十步挪到 y、停 stay 毫秒、抬手。回:拿起来了没有。 */
const press = async (a, y, { hold = 450, stay = 150, shot } = {}) => {
  await touch("touchStart", a);
  await sleep(hold);
  const lifted = await ev(`document.querySelector(".ck-ghost")!==null`);
  if (y !== a.y) for (let i = 1; i <= 10; i++, await sleep(16)) await touch("touchMove", { x: a.x + 3, y: a.y + ((y - a.y) * i) / 10 });
  await sleep(stay);
  if (shot && SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(`${SHOTS}/${shot}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 }));
  }
  await touch("touchEnd");
  await sleep(700);
  return lifted;
};

const tasks = [];
let idea = null;
out.census = { before: await ev(JS_CENSUS) };
try {
  const task = async (title) => {
    tasks.push(await inv("create_task", { title, dueOn: null, priority: null, topicId: null }));
    return tasks.at(-1);
  };
  const many = Array.from({ length: 24 }, (_, i) => `- [x] 第 ${i + 1} 项`); // 全勾上:夹线底下没有要点的框,长卡才会折
  const L = ["- [ ] 甲一", "- [ ] 甲二", "  - [ ] 乙一", "  - [ ] 乙二", "- [x] 甲三", "- [ ] 甲四"];
  const long = await task(`${M} 长\n${many.join("\n")}`);
  const other = await task(`${M} 旁边那张`);
  const t = await task(`${M}\n${L.join("\n")}`);
  idea = await inv("capture_idea", { content: `${M}\n- [ ] 丙一\n- [ ] 丙二\n- [ ] 丙三` });
  await ev(`(()=>{location.reload();return 1})()`);
  await sleep(2500);
  await mode("tasks", t);

  // ── 拖 ─────────────────────────────────────────────────────────────────────
  const midOf = (id, n) => ev(`(()=>{const r=${box(id, n)}.closest(".ckline").getBoundingClientRect();return r.top+r.height/2})()`);
  let a = await center(t, 2);
  const lifted = await press(a, (await midOf(t, 6)) + 8, { shot: "drag-block" });
  const moved = [L[0], L[4], L[5], L[1], L[2], L[3]];
  let now = await lines(t);
  ok("按住方框 0.45 秒拿得起来", lifted);
  ok("带孩子的一块挪到最后:只有那几行换了位置", J(now) === J(moved), now);
  ok("屏上的次序跟着变了", (await ev(`[...${card(t)}.querySelectorAll(".cktext")].map(x=>x.textContent.trim()).join()`)) === "甲一,甲三,甲四,甲二,乙一,乙二");
  ok("是真编辑:历史多一版", (await inv("list_revisions", { id: t, before: null })).total === 1);
  a = await center(t, 1);
  await press(a, a.y + 12);
  ok("拿起来又放回原处:不写库", J(await lines(t)) === J(moved));
  a = await center(t, 1);
  await press(a, a.y);
  ok("按住不动就松:照样勾上", (await lines(t))[0] === "- [x] 甲一", await lines(t));
  a = await center(t, 1);
  const y0 = await ev("scrollY");
  const quick = await press(a, a.y - 140, { hold: 0 });
  ok("没按住就划:没拿起来、页面滚了", !quick && (await ev("scrollY")) !== y0, { quick, y0, y: await ev("scrollY") });
  ok("划的那一下也没勾掉它", (await lines(t))[0] === "- [x] 甲一");

  // ── 长清单:折着 / 摊开 ───────────────────────────────────────────────────────
  const seen = await ev(`(()=>{const p=${card(long)}.querySelector(".content");p.scrollIntoView({block:"start"});scrollBy(0,-220);if(!p.classList.contains("clamped"))return 0;const lim=p.getBoundingClientRect().bottom+1;return [...p.querySelectorAll(".ckline")].filter(x=>x.getBoundingClientRect().bottom<=lim).length})()`);
  a = await center(long, 1);
  await press(a, (await ev(`${card(long)}.querySelector(".content").getBoundingClientRect().bottom`)) + 20);
  now = await lines(long);
  const bottom = await ev(`document.getElementById("bottombar").getBoundingClientRect().top`);
  ok("折着的长卡:落在看得见的最后一项后面,不钻到夹线底下", seen > 1 && now.indexOf(many[0]) === seen - 1, { seen, now });
  a = await center(long, 1);
  const y1 = await ev("scrollY");
  await press(a, bottom - 4, { stay: 1200 });
  ok("折着的长卡拖到屏底:页面不为藏起来的那几项一直滚", (await ev("scrollY")) - y1 < 400, { y1, y: await ev("scrollY") });
  const first = (await lines(long))[0];
  await ev(`(()=>{${card(long)}.querySelector(".fold-toggle").click();return 1})()`);
  await sleep(300);
  a = await center(long, 1);
  await press(a, bottom - 4, { stay: 2500, shot: "drag-scroll" });
  ok("摊开、伸出屏外:拖到屏底自动滚,能放到最后", (await lines(long)).at(-1) === first, await lines(long));

  // ── 勾 ─────────────────────────────────────────────────────────────────────
  const flips = async (id, fn) => {
    const before = await lines(id);
    await fn();
    const after = await lines(id);
    return after.map((x, i) => (x === before[i] ? "" : i + 1)).filter(Boolean).join();
  };
  const click = (n) => `${box(t, n)}.click()`;
  ok("同一刻连点两枚:两勾都在", (await flips(t, async () => { await ev(`(()=>{${click(2)};${click(4)};return 1})()`); await sleep(1000); })) === "2,4", await lines(t));
  await ev(`(()=>{${card(other)}.querySelector(".content").click();return 1})()`);
  await until(`document.querySelector('#timeline .panel [data-pact="tags"]')!==null`);
  await ev(`(()=>{document.querySelector('#timeline .panel [data-pact="tags"]').click();return 1})()`);
  await until(`document.querySelector('#timeline .panel .tagnew')!==null`);
  await ev(`(()=>{const i=document.querySelector('#timeline .panel .tagnew');i.value="半个";i.dispatchEvent(new Event("input",{bubbles:true}));return 1})()`);
  const three = await flips(t, async () => { for (const n of [1, 3, 5]) { await ev(`(()=>{${click(n)};return 1})()`); await sleep(700); } });
  ok("别处开着没写完的标签名时连勾三枚:都在", three === "1,3,5", { three, now: await lines(t) });
  const on = await ev(`[...${card(t)}.querySelectorAll(".ckline")].map(x=>x.classList.contains("on"))`);
  ok("屏上 = 库里", J(on) === J((await lines(t)).map((x) => x.includes("[x]"))), on);

  // ── 随记面 ──────────────────────────────────────────────────────────────────
  await inv("add_item_comment", { itemId: other, content: "一条留言" });
  await ev(`(()=>{location.reload();return 1})()`);
  await sleep(2500);

  // ── 点标题 / 点 💬(指肚按 10 算,浏览器会在这一圈里挑「点得动的」)──────────────────
  await mode("tasks", other);
  await until(`${card(other)}.querySelector(".cm-badge")!==null`);
  const poke = async (y) => {
    await ev(`(()=>{for(let i=0;i<3;i++) window.__zhujianHandleBack();${card(other)}.scrollIntoView({block:"center"});return 1})()`);
    await sleep(500);
    const p = await ev(`(()=>{const c=${card(other)},b=c.querySelector(".cm-badge").getBoundingClientRect(),g=document.createRange();g.selectNodeContents(c.querySelector(".content"));const t=[...g.getClientRects()].at(-1);return {x:b.left+b.width/2,title:(t.top+t.bottom)/2,badge:b.top+b.height/2,under:b.left+b.width/2<t.right}})()`);
    await touch("touchStart", { x: p.x, y: p[y], radiusX: 10, radiusY: 10 });
    await sleep(40);
    await touch("touchEnd");
    await sleep(700);
    return { under: p.under, open: await ev(`!document.getElementById("comments-scrim").hidden?"留言":${card(other)}.querySelector(".panel")?"这张卡":"没反应"`) };
  };
  const onTitle = await poke("title");
  ok("标题底下就是 💬:点标题开的是这张卡", onTitle.under && onTitle.open === "这张卡", onTitle);
  const onBadge = await poke("badge");
  ok("点 💬 开的是留言", onBadge.open === "留言", onBadge);
  await ev(`(()=>{for(let i=0;i<3;i++) window.__zhujianHandleBack();return 1})()`);
  await sleep(500);
  await mode("ideas", idea);
  a = await center(idea, 1);
  await press(a, (await midOf(idea, 3)) + 8);
  ok("随记面同样拖得动", J(await lines(idea)) === J(["- [ ] 丙二", "- [ ] 丙三", "- [ ] 丙一"]), await lines(idea));
} catch (e) {
  out.runError = String(e?.stack ?? e);
} finally {
  await touch("touchCancel").catch(() => {});
  for (const id of tasks) for (const c of ["archive_task", "purge_task"]) await inv(c, { id }).catch((e) => (out.cleanup = String(e)));
  if (idea) for (const c of ["archive_note", "purge_note"]) await inv(c, { id: idea }).catch((e) => (out.cleanup = String(e)));
  await ev(`(()=>{location.reload();return 1})()`).catch(() => {});
  await sleep(1500);
  out.residue = censusDiff(out.census.before, await ev(JS_CENSUS));
  s.close();
}
out.pass = out.steps.length > 0 && out.steps.every((x) => x.ok) && !out.runError && !out.cleanup && out.residue.length === 0;
console.log(JSON.stringify(out, null, 1));
process.exit(out.residue.length ? 3 : out.pass ? 0 : 1);
