// 拍 App Store 的原图:五幕,内容 = 展示库(scripts/lib/showcase.mjs,与官网、别家商店同一本笔记本)。
// 用法:node shots.mjs <设备名> <zh|en> <.app 路径> <输出目录>。拍完在 Windows 上用 store-assets/harmonyos/make-portrait.mjs 排版。
// 幕与别家商店那支(store-assets/harmonyos/shoot.mjs)同名同序;那支走 CDP,这支走 iPhone 的走查口子。
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, appendFileSync, writeFileSync, existsSync, openSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { SHOWCASE, seedScript } from "../scripts/lib/showcase.mjs";
const [device, lang, app, OUT] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const ID = "app.zhujian.notebook";
const Z = lang === "zh";
const D = SHOWCASE[lang];
const DOC = D.docs[0][1];
const DOC_TITLE = DOC.match(/^# (.+)$/m)[1];
const DOC_LAST = [...DOC.matchAll(/^## (.+)$/gm)].at(-1)[1];
const ADDED = D.featured.split("\n").at(-1).replace(/^- \[.\] /, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, o = {}) => (execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 600000, stdio: ["ignore", "pipe", "pipe"], ...o }) ?? "").trim();
const sim = (...a) => sh("xcrun", ["simctl", ...a]);
const log = (...a) => { const line = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(line); appendFileSync(`${OUT}/shots.log`, line + "\n"); };
const rt = JSON.parse(sim("list", "runtimes", "-j")).runtimes.filter((r) => r.isAvailable && r.platform === "iOS").at(-1);
const kinds = JSON.parse(sim("list", "devicetypes", "-j")).devicetypes.map((d) => d.name);
const kind = device.split("|").find((x) => kinds.includes(x));
if (!kind) throw new Error(`这台机器上没有 ${device};有的是 ${kinds.filter((x) => /iPad|iPhone 1[67]/.test(x)).join("、")}`);
log("runtime", rt.name, "device", kind);
const U = sim("create", "zj-shots", kind, rt.identifier);
const pref = `${homedir()}/Library/Developer/CoreSimulator/Devices/${U}/data/Library/Preferences`;
mkdirSync(pref, { recursive: true });
const gp = `${pref}/.GlobalPreferences.plist`;
if (!existsSync(gp)) sh("plutil", ["-create", "binary1", gp]);
sh("plutil", ["-replace", "AppleLanguages", "-json", Z ? '["zh-Hans","en"]' : '["en","zh-Hans"]', gp]);
sh("plutil", ["-replace", "AppleLocale", "-string", Z ? "zh_CN" : "en_US", gp]);
sim("boot", U);
sh("xcrun", ["simctl", "bootstatus", U, "-b"]);
sim("status_bar", U, "override", "--time", "9:41", "--dataNetwork", "wifi", "--wifiBars", "3", "--cellularBars", "4", "--batteryState", "charged", "--batteryLevel", "100");
sim("ui", U, "appearance", "light");
sim("install", U, app);
const so = openSync(`${OUT}/app-stdout.log`, "a");
spawn("xcrun", ["simctl", "launch", "--console-pty", U, ID], { stdio: ["ignore", so, so], detached: true });
const ev = async (js) => {
  const r = await fetch("http://127.0.0.1:9777/", { method: "POST", body: js, signal: AbortSignal.timeout(60000) });
  const o = JSON.parse(await r.text());
  if (!o.ok) throw new Error(o.e);
  return o.v;
};
const until = async (js, what, ms = 60000) => {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) { try { if (await ev(`return ${js}`)) return; } catch (e) { last = e; } }
  throw new Error(`等不到:${what} ${last ?? ""}`);
};
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const click = (sel) => ev(`const e=${q(sel)}; if(!e) throw new Error("没有 "+${JSON.stringify(sel)}); e.click(); return 1`);
const inside = `document.documentElement.dataset.privacy==="ok" && document.getElementById("gate").hidden`;
let n = 0, lastSha = "";
async function shot(name) {
  // 画面比页面慢一两秒 ⇒ 连拍到前后两张一样、并且和上一幕不一样
  const file = `${OUT}/${name}.png`;
  let prev = "";
  await sleep(1500);
  for (const t0 = Date.now(); ; ) {
    sim("io", U, "screenshot", "--type=png", "--mask=ignored", file);
    const h = createHash("sha1").update(readFileSync(file)).digest("hex");
    if ((h === prev && h !== lastSha) || Date.now() - t0 > 30000) { lastSha = h; break; }
    prev = h;
    await sleep(1200);
  }
  n += 1;
  const b = readFileSync(file);
  log(`  ✔ ${name} ${b.readUInt32BE(16)}×${b.readUInt32BE(20)} 色型 ${b[25]}`);
}
async function fresh(mode) {
  await ev(`setTimeout(()=>location.reload(),50); return 1`);
  await sleep(1500);
  await until(`document.readyState==="complete" && ${inside} && (${q("#timeline")}?.innerText??"").length>0`, "重载完");
  // 刚重载完那一下点,页面可能还在换空间、不受理(12-25 iPad 上撞过)⇒ 没换过去就再点,最多一分钟。
  for (let k = 0; (await ev(`return document.body.dataset.view`)) !== mode; k += 1) {
    if (k === 24) throw new Error(`换不到 ${mode}`);
    await click(`#bottombar [data-mode="${mode}"]`);
    await sleep(2500);
  }
  await ev(`window.scrollTo(0,0); const t=${q("#timeline")}; if(t) t.scrollTop=0; return 1`);
  await sleep(600);
}
const cardSel = (id) => `.card[data-id="${id}"] .body`;

await until(`document.readyState==="complete"`, "页面装好", 400000);
await ev(`const b=document.getElementById("privacy-agree"); if(b&&b.offsetParent) b.click(); return 1`);
await until(`${inside} && document.body.dataset.view==="ideas"`, "进到随记面");
await ev(`localStorage.setItem("zhujian.lang", ${JSON.stringify(lang)}); localStorage.setItem("zhujian.theme","light"); ${/iPad/.test(kind) ? 'localStorage.setItem("zhujian.textsize","130");' : ""} return 1`); // 平板:字号开到「特大」,缩进商店图里才读得出字
const seeded = await ev(`return await ${seedScript(lang, { spaceId: "main", captureCmd: "capture_idea", story: true, docs: true })}`);
log("展示库", seeded);

await fresh("ideas");
await until(`${q("#timeline")}.innerText.includes(${JSON.stringify(D.inbox[0])})`, "时间轴是展示库");
await shot("02-notes");
await fresh("tasks");
await shot("03-board");
await fresh("ideas");
await click('#bottombar [data-pane="docs"]');
await until(`!${q("#docs-pane")}.hidden && document.querySelectorAll(".doc-card[data-doc]").length===${D.docs.length}`, "长文列表");
await ev(`const c=[...document.querySelectorAll(".doc-card[data-doc]")].find(x=>x.innerText.includes(${JSON.stringify(DOC_TITLE)})); c.click(); return 1`);
await until(`!!document.querySelector(".doc-page .doc-body") && document.querySelector(".doc-page").innerText.includes(${JSON.stringify(DOC_LAST)})`, "阅读页是改过之后那版");
await shot("10-longform");
await fresh("ideas");
await click(cardSel(seeded.featuredId));
await until(`!!${q(`.card[data-id="${seeded.featuredId}"] .panel [data-pact="more"]`)}`, "操作面");
await click(`.card[data-id="${seeded.featuredId}"] .panel [data-pact="more"]`);
await until(`!!${q('#more-list [data-more-act="history"]')}`, "菜单里有历史");
await click('#more-list [data-more-act="history"]');
const rev = `.card[data-id="${seeded.featuredId}"] .panel .rev`;
await until(`!!${q(`${rev} .revh`)}`, "历史里列出旧版");
await click(`${rev} .revh`);
await until(`(${q(`${rev}.open`)}?.innerText??"").includes(${JSON.stringify(ADDED)})`, "比对里看得到后加的那一行");
await shot("05-history");
await fresh("ideas");
await click("#sync-toggle");
await until(`!${q("#sync")}.hidden && !!${q("#sync-scan-btn")}.offsetParent`, "同步面开着、扫码那枚钮在");
await shot("09-sync");
writeFileSync(`${OUT}/ok.txt`, String(n));
sim("shutdown", U); sim("delete", U);
process.exit(0);
