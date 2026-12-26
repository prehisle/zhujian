// 用苹果自己的界面测试当手指,走 axe 发不出来的那几下。用法:node gesture.mjs <设备名> <.app 路径> <输出目录>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, appendFileSync, writeFileSync, existsSync, openSync } from "node:fs";
import { homedir } from "node:os";
const [device, app, OUT] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const ID = "app.zhujian.notebook";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, o = {}) => (execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 900000, stdio: ["ignore", "pipe", "pipe"], ...o }) ?? "").trim();
const sim = (...a) => sh("xcrun", ["simctl", ...a]);
const log = (...a) => { const line = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(line); appendFileSync(`${OUT}/gesture.log`, line + "\n"); };
const fails = [];
let U, n = 0;
const shot = (name) => sim("io", U, "screenshot", "--type=png", `${OUT}/${String((n += 1)).padStart(2, "0")}-${name}.png`);
const step = async (name, f) => {
  const t = Date.now();
  try { const v = await f(); log(`ok   ${name} (${Date.now() - t}ms)`, v ?? ""); return v; }
  catch (e) { fails.push(name); log(`RED  ${name}`, `${e?.stderr ?? ""}${e?.stdout ?? ""}${e?.stack ?? e}`.slice(-1500)); try { shot(`red-${fails.length}`); } catch {} }
};
const rt = JSON.parse(sim("list", "runtimes", "-j")).runtimes.filter((r) => r.isAvailable && r.platform === "iOS").at(-1);
log("runtime", rt.name, "device", device);
U = sim("create", "zj-gesture", device, rt.identifier);
const pref = `${homedir()}/Library/Developer/CoreSimulator/Devices/${U}/data/Library/Preferences`;
mkdirSync(pref, { recursive: true });
const gp = `${pref}/.GlobalPreferences.plist`;
if (!existsSync(gp)) sh("plutil", ["-create", "binary1", gp]);
sh("plutil", ["-replace", "AppleLanguages", "-json", '["zh-Hans","en"]', gp]);
sh("plutil", ["-replace", "AppleLocale", "-string", "zh_CN", gp]);
sim("boot", U);
sh("xcrun", ["simctl", "bootstatus", U, "-b"]);
sim("install", U, app);
const so = openSync(`${OUT}/app-stdout.log`, "a");
spawn("xcrun", ["simctl", "launch", "--console-pty", U, ID], { stdio: ["ignore", so, so], detached: true });
const ev = async (js) => {
  const r = await fetch("http://127.0.0.1:9777/", { method: "POST", body: js, signal: AbortSignal.timeout(25000) });
  const o = JSON.parse(await r.text());
  if (!o.ok) throw new Error(o.e);
  return o.v;
};
const until = async (js, what, ms = 15000) => {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) { try { if (await ev(`return ${js}`)) return; } catch (e) { last = e; } }
  throw new Error(`等不到:${what} ${last ?? ""}`);
};
const inv = (cmd, args = {}) => ev(`return window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify({ spaceId: "main", ...args })})`);
const inside = `document.documentElement.dataset.privacy==="ok" && document.getElementById("gate").hidden && document.body.dataset.view==="ideas"`;
/** 一个手势 = 跑一次界面测试。 */
const uitest = (name, env) => sh("xcodebuild", ["test-without-building", "-project", "uitest/ZJFinger.xcodeproj", "-scheme", "Finger", "-destination", `id=${U}`, "-derivedDataPath", "dd", `-only-testing:Finger/FingerTests/${name}`], { env: { ...process.env, ...env } });
const hand = (...g) => uitest("testGesture", { TEST_RUNNER_ZJ_G: g.join(",") });
const turn = (to) => uitest("testRotate", { TEST_RUNNER_ZJ_R: to });
const size = () => ev(`return {inner:[innerWidth,innerHeight], cls:document.body.className, safe:(()=>{const p=document.createElement("div"); p.style.cssText="position:fixed;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)"; document.body.append(p); const c=getComputedStyle(p); const s=[c.paddingTop,c.paddingRight,c.paddingBottom,c.paddingLeft].join(" "); p.remove(); return s})()}`);

await step("编那只界面测试", () => { const t = sh("bash", ["-c", `cd uitest && xcodegen generate && cd .. && xcodebuild build-for-testing -project uitest/ZJFinger.xcodeproj -scheme Finger -destination "id=${U}" -derivedDataPath dd 2>&1 | tail -4`]); return t.slice(-300); });
await step("进到随记面", async () => {
  await until(`document.readyState==="complete"`, "页面装好", 300000);
  await ev(`document.getElementById("privacy-agree").click(); return 1`);
  await until(inside, "进到随记面");
});
const settings = async () => { await ev(`document.getElementById("settings-toggle").click(); return 1`); await until(`!document.getElementById("settings-pane").hidden`, "设置开了"); await sleep(500); };
const closed = () => ev(`return document.getElementById("settings-pane").hidden`);
await step("对照:从屏幕中间往右划,设置不该收", async () => {
  await settings();
  hand(140, 430, 330, 440, 0.05);
  await sleep(900);
  if (await closed()) throw new Error("设置收掉了 —— 那就不是「左边缘」的功劳");
});
shot("settings-still-open");
await step("从左边缘往右划,设置收掉", async () => {
  if (await closed()) await settings();
  hand(0, 430, 280, 440, 0.05);
  await sleep(900);
  if (!(await closed())) throw new Error("设置还开着");
});
shot("settings-closed");
// 清单:真手指连着勾、按住再拖
const id = await step("播一条清单", async () => {
  const t = await inv("create_task", { title: "搬家清单\n- [ ] 叫搬家公司\n- [ ] 收书\n  - [ ] 大开本单独一箱\n- [x] 退宽带\n- [ ] 量新家窗帘", dueOn: null, priority: 1, topicId: null, boardId: null });
  await ev(`setTimeout(() => location.reload(), 50); return 1`);
  await sleep(1500);
  await until(`document.readyState==="complete" && ${inside}`, "重载完", 60000);
  await ev(`document.querySelector('#bottombar [data-mode="tasks"]').click(); return 1`);
  await until(`document.querySelectorAll("#timeline article.card .ckbox").length===5`, "五枚方框");
  await sleep(600);
  return t;
});
const box = (i) => ev(`const r=document.querySelectorAll('#timeline article.card .ckbox')[${i}].getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2]`);
const content = async () => (await inv("list_timeline")).find((x) => x.id === id).content;
// 页面自己看见的那几下记下来:机器慢的时候「点一下」到了页面里会隔成「按住」(方框按住 = 拖),那一下就不算勾。
const LONG = 380; // carddrag.ts 的 LONG_PRESS_MS
await ev(`window.__ev=[]; for (const n of ["pointerdown","pointerup","pointercancel","click","visibilitychange"]) document.addEventListener(n, e=>window.__ev.push([n, Math.round(performance.now()), Math.round(e.timeStamp)]), true); return 1`);
for (const want of [true, false, true]) await step(`真手指${want ? "勾上" : "去掉"}第一枚`, async () => {
  let c = "";
  for (let k = 0; k < 3; k += 1) {
    await ev(`window.__ev.length=0; return 1`);
    const a = await box(0); hand(a[0], a[1]); await sleep(900);
    c = await content();
    const seen = await ev(`return window.__ev`);
    log("     页面看见的:", seen);
    if (/- \[x\] 叫搬家公司/.test(c) === want) return c.split("\n")[1];
    const down = seen.find((x) => x[0] === "pointerdown"), up = seen.find((x) => x[0] === "pointerup");
    if (!(down && up && up[1] - down[1] >= LONG)) break; // 不是「被隔成按住」⇒ 那就是真没勾上
    log("     这一下在页面里隔成了按住,再点一次");
  }
  throw new Error(c);
});
shot("checked");
// 按得慢一点的人:按住半秒多、没挪就松手,照样要勾得上(ckdrag.ts 头注③;安卓上靠松手后那一记 click)
await step("按住方框没挪就松手,照样勾得上", async () => {
  const rows = [];
  for (const s of [0.45, 0.6, 0.9]) {
    const before = await content();
    await ev(`window.__ev.length=0; return 1`);
    const a = await box(4); hand(a[0], a[1], s); await sleep(900);
    const seen = await ev(`return window.__ev`);
    rows.push([s, (await content()) !== before, seen.map((x) => x[0] + "@" + x[1]).join(" ")]);
    log("     按住", s, "秒:", rows.at(-1));
  }
  if (rows.some((r) => !r[1])) throw new Error("有几档没勾上:" + JSON.stringify(rows.map((r) => [r[0], r[1]])));
  return rows.map((r) => [r[0], r[1]]);
});
await step("按住方框 0.7 秒再拖到最后", async () => {
  const before = await content(); const a = await box(1), z = await box(4);
  hand(a[0], a[1], a[0], z[1] + 14, 0.7);
  await sleep(1200);
  const c = await content(); if (c === before) throw new Error("没动:" + c); return c;
});
shot("dragged");
await step("横过来", async () => { turn("left"); await sleep(2500); const v = await size(); if (v.inner[0] < v.inner[1]) throw new Error(JSON.stringify(v)); return v; });
shot("landscape-board");
await step("横着开输入框,键盘顶上来", async () => {
  const b = await ev(`const r=document.getElementById("capture-fab").getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2]`);
  hand(b[0], b[1]); await sleep(2500); return size();
});
shot("landscape-capture");
await step("竖回去", async () => { await ev(`window.__zhujianHandleBack(); return 1`); turn("portrait"); await sleep(2500); const v = await size(); if (v.inner[0] > v.inner[1]) throw new Error(JSON.stringify(v)); return v; });
shot("portrait-again");
log("红的:", fails);
writeFileSync(`${OUT}/fails.json`, JSON.stringify(fails));
sim("shutdown", U); sim("delete", U);
process.exit(0);
