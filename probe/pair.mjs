// 两台模拟器经本机起的同步服务器配对、互传、切后台再回来。用法:node pair.mjs <.app> <syncd> <输出目录>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, appendFileSync, openSync, writeFileSync } from "node:fs";
const [app, syncd, OUT] = process.argv.slice(2);
mkdirSync(`${OUT}/data`, { recursive: true });
const ID = "app.zhujian.notebook", URL_ = "ws://127.0.0.1:8791";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c, a, o = {}) => (execFileSync(c, a, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 300000, ...o }) ?? "").trim();
const sim = (...a) => sh("xcrun", ["simctl", ...a]);
const log = (...a) => { const l = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(l); appendFileSync(`${OUT}/pair.log`, l + "\n"); };
const fails = [];
const step = async (name, f) => { const t = Date.now(); try { const v = await f(); log(`ok   ${name} (${Date.now() - t}ms)`, v ?? ""); return v; } catch (e) { fails.push(name); log(`RED  ${name}`, `${e?.stderr ?? ""}${e?.stdout ?? ""}${e?.stack ?? e}`.slice(0, 900)); } };
writeFileSync(`${OUT}/data/banlist.txt`, "# 一次性\n");
const srvLog = openSync(`${OUT}/syncd.log`, "a");
spawn(syncd, ["--listen", "127.0.0.1:8791", "--data-dir", `${OUT}/data`, "--free-seat-quota", "4"], { stdio: ["ignore", srvLog, srvLog], detached: true });
const rt = JSON.parse(sim("list", "runtimes", "-j")).runtimes.filter((r) => r.isAvailable && r.platform === "iOS").at(-1).identifier;
const make = (device, port) => {
  const U = sim("create", `zj-${port}`, device, rt);
  sim("boot", U);
  sh("xcrun", ["simctl", "bootstatus", U, "-b"], { stdio: ["ignore", "ignore", "inherit"] });
  sim("install", U, app);
  const so = openSync(`${OUT}/app-${port}.log`, "a");
  const launch = () => spawn("xcrun", ["simctl", "launch", "--console-pty", U, ID], { stdio: ["ignore", so, so], detached: true, env: { ...process.env, SIMCTL_CHILD_ZJ_PORT: String(port) } });
  const ev = async (js) => { const r = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: js, signal: AbortSignal.timeout(60000) }); const o = JSON.parse(await r.text()); if (!o.ok) throw new Error(o.e); return o.v; };
  const until = async (js, what, ms = 20000) => { let last; for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) { try { if (await ev(`return ${js}`)) return Date.now() - t0; } catch (e) { last = e; } } throw new Error(`等不到:${what} ${last ?? ""}`); };
  const inv = (cmd, args = {}) => ev(`return window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify({ spaceId: "main", ...args })})`);
  let n = 0;
  const shot = (name) => sim("io", U, "screenshot", `${OUT}/${port}-${String(++n).padStart(2, "0")}-${name}.png`);
  return { U, launch, ev, until, inv, shot };
};
const A = make("iPhone 17", 9777), B = make("iPad (A16)", 9778);
for (const d of [A, B]) {
  d.launch();
  try { log("开起来用了", Math.round((await d.until(`document.readyState==="complete"`, "页面", 300000)) / 1000), "秒"); }
  catch (e) { log("没开起来", String(e)); try { d.shot("not-up"); } catch {} try { log(sh("xcrun", ["simctl", "spawn", d.U, "log", "show", "--last", "4m", "--style", "compact", "--predicate", 'process == "zhujian" OR (process == "SpringBoard" AND eventMessage CONTAINS "zhujian")']).split("\n").slice(-60).join("\n")); } catch {} process.exit(1); }
  await d.ev(`document.getElementById("privacy-agree").click(); return 1`);
  await d.until(`document.documentElement.dataset.privacy==="ok" && document.getElementById("gate").hidden`, "过闸");
}
const texts = (d) => d.ev(`return (await window.__TAURI__.core.invoke("list_timeline",{spaceId:"main"})).map(x=>x.content)`);
await step("手机上先记三条、带一张图", async () => {
  await A.inv("capture_idea", { content: "手机上记的第一条" });
  await A.inv("capture_idea", { content: "手机上记的第二条" });
  const id = await A.inv("create_task", { title: "带图的待办", dueOn: null, priority: null, topicId: null, boardId: null });
  return A.ev(`const c=document.createElement("canvas"); c.width=1600; c.height=1200; const g=c.getContext("2d"); for(let i=0;i<400;i++){g.fillStyle="hsl("+(i*37%360)+" 70% 60%)"; g.fillRect(Math.random()*1600,Math.random()*1200,200,150);} const b=c.toDataURL("image/jpeg",0.9).split(",")[1]; await window.__TAURI__.core.invoke("add_item_image",{spaceId:"main",itemId:${JSON.stringify(id)},mime:"image/jpeg",dataB64:b}); return {bytes:Math.round(b.length*3/4)}`);
});
await step("手机上创建账户", () => A.inv("sync_create_account", { serverUrl: URL_ }));
await step("手机连上了", () => A.until(`(await window.__TAURI__.core.invoke("sync_status",{spaceId:"main"})).state==="online"`, "online", 15000));
log("A status", await A.inv("sync_status").catch(String));
const code = await step("手机出配对码", () => A.inv("sync_pair_start"));
await step("平板用码加入", () => B.inv("sync_pair_join", { serverUrl: URL_, code: code.code ?? code }));
await step("三条都到平板", () => B.until(`(await window.__TAURI__.core.invoke("list_timeline",{spaceId:"main"})).length>=3`, "三条", 60000));
await step("平板读到那张图", () => B.until(`(await Promise.all((await window.__TAURI__.core.invoke("list_timeline",{spaceId:"main"})).filter(x=>x.content==="带图的待办").map(x=>window.__TAURI__.core.invoke("list_item_images",{spaceId:"main",itemId:x.id})))).flat().length===1`, "图", 60000));
log("B status", await B.inv("sync_status").catch(String));
A.shot("paired"); B.shot("paired");
await step("平板记一条,手机多久看到", async () => { await B.inv("capture_idea", { content: "平板上记的" }); return A.until(`(await window.__TAURI__.core.invoke("list_timeline",{spaceId:"main"})).some(x=>x.content==="平板上记的")`, "到手机"); });
await step("手机记一条,平板多久看到", async () => { await A.inv("capture_idea", { content: "手机又记一条" }); return B.until(`(await window.__TAURI__.core.invoke("list_timeline",{spaceId:"main"})).some(x=>x.content==="手机又记一条")`, "到平板"); });
await step("平板切后台 40 秒,手机记两条,再切回来", async () => {
  sim("launch", B.U, "com.apple.Preferences"); // 开别的应用 = 把朱简压到后台
  await sleep(20000);
  await A.inv("capture_idea", { content: "趁它在后台一" });
  await A.inv("capture_idea", { content: "趁它在后台二" });
  await sleep(20000);
  const t = Date.now();
  sim("launch", B.U, ID);
  const ms = await B.until(`(await window.__TAURI__.core.invoke("list_timeline",{spaceId:"main"})).filter(x=>x.content.startsWith("趁它在后台")).length===2`, "两条补上", 60000);
  return { 回来到补上: Date.now() - t, ms };
});
await step("平板关掉重开,还连得上、不缺不多", async () => {
  sim("terminate", B.U, ID);
  await sleep(1500);
  const t0 = Date.now();
  B.launch();
  const up = await B.until(`document.getElementById("gate").hidden`, "重开", 300000); // 两台一起开时机器很慢:头一次开过 229 秒
  // 慢在哪一段:系统把进程起来、进程到页面开始装、页面装好、界面打开(12-25 有一趟共 202 秒,别的趟 10–30 秒)。
  const page = await B.ev(`const n=performance.getEntriesByType("navigation")[0]; return {from:performance.timeOrigin, dcl:Math.round(n.domContentLoadedEventEnd), load:Math.round(n.loadEventEnd)}`);
  const ps = sh("ps", ["-axo", "pid=,lstart=,command="]).split("\n").filter((l) => l.includes("zhujian.app/") && l.includes(B.U));
  const born = ps.map((l) => new Date(l.trim().split(/\s+/).slice(1, 6).join(" ")).getTime() - t0);
  log("     重开分段(毫秒,从下令打开算起)", { 进程起来: born, 页面开始装: Math.round(page.from - t0), 页面内容好: Math.round(page.from - t0 + page.dcl), 页面全好: Math.round(page.from - t0 + page.load), 界面打开: up });
  log("     这台机器", sh("vm_stat", []).split("\n").filter((l) => /free|swap|compressor/.test(l)).map((l) => l.trim()).join("; "), sh("sysctl", ["-n", "vm.swapusage", "vm.loadavg"]).replace(/\n/g, " | "));
  const [a, b] = [await texts(A), await texts(B)];
  if (JSON.stringify([...a].sort()) !== JSON.stringify([...b].sort())) throw new Error(JSON.stringify({ a, b }));
  return { 条数: a.length, 重开用了: up };
});
B.shot("reopened"); A.shot("end");
log("红的:", fails);
for (const d of [A, B]) { try { sim("shutdown", d.U); sim("delete", d.U); } catch {} }
process.exit(0);
