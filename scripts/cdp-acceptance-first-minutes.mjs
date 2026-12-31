// 新人头两分钟(#124)的回归:空页说得出「记了能干什么」;记完第一条、还没转过待办时列表底下有一句怎么转,
// 转过一条它自己消失;同步页说得出电脑版去哪儿下。
//
// 跑法(驱动形;要一只**主空间一条都没有**的实例。会真的写两条、转一次、再彻底删掉 ⇒ 末态仍是空的,可以重跑):
//   node scripts/ui-shots-wide.mjs <目录> --only phone-360x800-ideas --keep     # 隔离实例,CDP :9245,⛔ 用完自己杀
//   node scripts/cdp-acceptance-first-minutes.mjs                               # 口默认就是 9245
//
// 阴性对照(2026-12-23,热重载下改 main.ts 真跑过):`teaching` 恒 false ⇒ ② 红;只看「记过」不看「转过」⇒ ③ 红
// (③ 要列表里还剩一条才量得到:只记一条就转走,列表空了,那句话本来就不画 —— 首版正是这样空绿的)。
import { openSession, pageTarget, sleep, touchSwipe } from "./lib/cdp.mjs";

const s = await openSession((await pageTarget(Number(process.env.CDP_PORT || 9245))).webSocketDebuggerUrl, { timeoutMs: 20000 });
const ev = (js) => s.evaluate(js);
// 隔离实例是一只桌面窗:摆成手机竖放 + 触摸
await s.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
await s.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
const until = async (js, what, ms = 10000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await ev(js).catch(() => false)) return;
  throw new Error(`等不到:${what}`);
};
/** 真手指点一下;`js` 是页内取元素的表达式。 */
const tap = async (js, what) => {
  const p = await ev(`(() => { const e = ${js}; if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const h = document.elementFromPoint(x, y); return { x, y, hit: !!h && (h === e || e.contains(h)) }; })()`);
  if (!p?.hit) throw new Error(`手指点不到:${what}`);
  await touchSwipe(s, p.x, p.y, p.x, p.y, 1);
  await sleep(500);
};
const inv = (c, a) => ev(`window.__TAURI__.core.invoke(${JSON.stringify(c)}, ${JSON.stringify(a)})`);
/** 从 ＋ 记一条;`n` = 记完列表里该有几条。 */
const jot = async (text, n) => {
  await tap(`document.getElementById("capture-fab")`, "＋");
  await s.send("Input.insertText", { text });
  await tap(`document.getElementById("save")`, "记下");
  await until(`document.querySelectorAll("#timeline .card").length === ${n}`, `第 ${n} 条落进列表`);
  await sleep(600);
};
const count = async () => (await inv("list_timeline", { spaceId: "main" })).length;

let left = -1;
const steps = [];
const step = (name, ok, detail) => {
  steps.push({ name, ok: !!ok });
  console.error(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(detail ?? "")}`);
};
// 「看得见」= 自己那块地方点上去就是它,没被底栏 / ＋ 盖住。
const HINT = `(() => { const e = document.querySelector("#timeline .teach-hint"); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect();
  return { text: e.innerText, last: e === document.getElementById("timeline").lastElementChild, seen: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e }; })()`;

const home = await ev(`localStorage.getItem("zhujian.last-space")`);
const go = async (id) => {
  await inv("activate_space", { spaceId: id });
  await ev(`(localStorage.setItem("zhujian.last-space", ${JSON.stringify(id)}), setTimeout(() => location.reload(), 0), true)`);
  await sleep(700);
  await until(`document.readyState === "complete" && document.getElementById("gate").hidden && document.body.dataset.view === "ideas"`, "重载完");
  await sleep(600);
};
await go("main"); // 壳不肯读没激活的空间:先切过去,再查它空不空
if ((await count()) !== 0) throw new Error("主空间里已经有东西 —— 换一只干净的实例,⛔ 别在有真数据的设备上跑");

try {
  const empty = await ev(`document.getElementById("timeline").innerText.trim()`);
  step("① 空页:先说记在这儿,再说之后能转成待办", /先记在这儿/.test(empty) && /转成待办,放进看板/.test(empty) && (await ev(HINT)) === null, empty);

  await jot("周末把阳台那盆薄荷换个大点的盆", 1);
  const hint = await ev(HINT);
  step("② 记完第一条:列表底下有一句怎么转,看得见、没被盖住", hint && hint.last && hint.seen && /转成待办,放进看板/.test(hint.text), hint);

  await jot("牙刷头该换了", 2);
  await tap(`document.querySelector("#timeline .card .body")`, "一条随记");
  await tap(`document.querySelector('#timeline .panel [data-pact="promote"]')`, "转待办");
  await until(`document.querySelectorAll("#timeline .card").length === 1`, "转走一条、还剩一条");
  await sleep(600);
  await ev(`document.querySelector('#bottombar [data-mode="ideas"]').scrollIntoView()`);
  const [born] = [await inv("idea_stats", { spaceId: "main", weekStart: new Date().toISOString() })];
  step("③ 转过一条:列表里还有随记,那句话自己没了", (await ev(HINT)) === null && born.converted === 1, born);

  await tap(`document.getElementById("sync-toggle")`, "同步");
  const get = await ev(`(() => { const e = document.getElementById("sync-get-desktop"); return { seen: !!e.offsetParent, text: e.innerText }; })()`);
  step("④ 同步页:说得出电脑版去哪儿下", get.seen && /在电脑上打开 zhujian\.(app|cool) 下载/.test(get.text), get);
  await tap(`document.getElementById("sync-toggle")`, "收起同步");
} finally {
  for (const x of await inv("list_timeline", { spaceId: "main" }).catch(() => [])) {
    await inv("archive_task", { spaceId: "main", id: x.id }).catch(() => inv("archive_note", { spaceId: "main", id: x.id }));
    await inv("purge_task", { spaceId: "main", id: x.id }).catch(() => inv("purge_note", { spaceId: "main", id: x.id }));
  }
  left = await count();
  if (home && home !== "main") await go(home);
  s.close();
}
const pass = steps.length === 4 && steps.every((x) => x.ok) && left === 0;
console.log(JSON.stringify({ pass, red: steps.filter((x) => !x.ok).map((x) => x.name), left }));
process.exitCode = pass ? 0 : 1;
