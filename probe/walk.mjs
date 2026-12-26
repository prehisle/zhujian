// 在模拟器里走一遍朱简。用法:node walk.mjs <设备名> <zh|en> <light|dark> <.app 路径> <输出目录>
// 点、拖用 axe 1.8 发真触摸(路径在环境变量 AXE);读界面、读库走包里那个探针口(127.0.0.1:9777)。
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync, existsSync, openSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { finger } from "./finger.mjs";

const [device, lang, look, app, OUT] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const ID = "app.zhujian.notebook";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, o = {}) => (execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 300000, ...o }) ?? "").trim();
const sim = (...a) => sh("xcrun", ["simctl", ...a]);
const log = (...a) => {
  const line = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ");
  console.log(line);
  appendFileSync(`${OUT}/walk.log`, line + "\n");
};
const fails = [];
const step = async (name, f) => {
  const t = Date.now();
  try {
    const v = await f();
    log(`ok   ${name} (${Date.now() - t}ms)`, v ?? "");
    return v;
  } catch (e) {
    fails.push(name);
    log(`RED  ${name}`, `${String(e?.stderr ?? "")}${String(e?.stdout ?? "")}${e?.stack ?? e}`.slice(0, 1200));
    try { await shot(`red-${fails.length}`); } catch {}
    // 收掉还开着的层,免得后面十几步跟着红
    try { await ev(`for(let i=0;i<4;i++) window.__zhujianHandleBack(); return 1`); await sleep(600); } catch {}
  }
};

// ---- 起一台新的模拟器 ----
const rt = JSON.parse(sim("list", "runtimes", "-j")).runtimes.filter((r) => r.isAvailable && r.platform === "iOS").at(-1);
log("runtime", rt.name, "device", device);
const U = sim("create", `zj-${lang}-${look}`, device, rt.identifier);
process.on("uncaughtException", (e) => { log("脚本崩了", String(e?.stack || e).slice(0, 900)); try { sim("shutdown", U); } catch {} process.exit(1); });
const pref = `${homedir()}/Library/Developer/CoreSimulator/Devices/${U}/data/Library/Preferences`;
mkdirSync(pref, { recursive: true });
const gp = `${pref}/.GlobalPreferences.plist`;
if (!existsSync(gp)) sh("plutil", ["-create", "binary1", gp]);
sh("plutil", ["-replace", "AppleLanguages", "-json", lang === "zh" ? '["zh-Hans","en"]' : '["en"]', gp]);
sh("plutil", ["-replace", "AppleLocale", "-string", lang === "zh" ? "zh_CN" : "en_US", gp]);
// 头一次弹键盘时系统会盖一张「滑动打字」的介绍,先记成看过了
const kp = `${pref}/com.apple.keyboard.preferences.plist`;
if (!existsSync(kp)) sh("plutil", ["-create", "binary1", kp]);
for (const k of ["DidShowContinuousPathIntroduction", "DidShowGestureKeyboardIntroduction"]) sh("plutil", ["-replace", k, "-bool", "YES", kp]);
const tb = Date.now();
sim("boot", U);
sh("xcrun", ["simctl", "bootstatus", U, "-b"], { stdio: ["ignore", "ignore", "inherit"] });
log("模拟器起来用了", Math.round((Date.now() - tb) / 1000), "秒");
sim("ui", U, "appearance", look);
try { sim("status_bar", U, "override", "--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100"); } catch {}
let n = 0;
// 模拟器的画面比页面慢好几秒,马上截会截到上一屏 ⇒ 截到「和上一张不一样、而且连着两张相同」为止,最多等 20 秒。
let lastShot = "";
const shot = async (name) => {
  n += 1;
  const file = `${OUT}/${String(n).padStart(2, "0")}-${name}.png`;
  let prev = "";
  for (const t0 = Date.now(); ; ) {
    await sleep(1200);
    sim("io", U, "screenshot", "--type=png", file);
    const h = createHash("sha1").update(readFileSync(file)).digest("hex");
    if ((h === prev && h !== lastShot) || Date.now() - t0 > 20000) { lastShot = h; return; }
    prev = h;
  }
};
/** 没在跑时 terminate 会抛,那不算错。 */
const kill = () => { try { sim("terminate", U, ID); } catch {} };
const hand = finger(U, log);
const ev = async (js) => {
  const r = await fetch("http://127.0.0.1:9777/", { method: "POST", body: js, signal: AbortSignal.timeout(25000) });
  const o = JSON.parse(await r.text());
  if (!o.ok) throw new Error(o.e);
  return o.v;
};
const until = async (js, what, ms = 15000) => {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) {
    try { if (await ev(`return ${js}`)) return; } catch (e) { last = e; }
  }
  throw new Error(`等不到:${what} ${last ?? ""}`);
};
const inv = (cmd, args = {}) => ev(`return window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify({ spaceId: "main", ...args })})`);
/** 只读一眼 ⇒ 问两遍没有副作用。机器刚开机、头一次弹键盘时页面偶尔 20 多秒不应声,因此白红过两回(还连累后面一步)。 */
const ask = async (js) => {
  try { return await ev(js); } catch (e) {
    log("页面没应声,再问一次", String(e).slice(0, 120));
    await sleep(3000);
    return ev(js);
  }
};
/** 元素正中那一点(并核对点上去就是它)。 */
const at = async (sel, i = 0) => {
  const p = await ask(`const e=document.querySelectorAll(${JSON.stringify(sel)})[${i}]; if(!e) return null; e.scrollIntoView({block:"nearest"}); await new Promise(r=>setTimeout(r,250));
    const r=e.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2, h=document.elementFromPoint(x,y);
    return {x:Math.round(x),y:Math.round(y),w:Math.round(r.width),h:Math.round(r.height),hit:!!h&&(h===e||e.contains(h)),on:h?h.tagName+"#"+h.id+"."+h.className:null}`);
  if (!p) throw new Error(`没有 ${sel}`);
  if (!p.hit) throw new Error(`点不到 ${sel}:${JSON.stringify(p)}`);
  return p;
};
const tap = async (sel, i = 0) => {
  const p = await at(sel, i);
  hand.tap(p.x, p.y);
  await sleep(700);
  return p;
};
const VIEW = `const vv=visualViewport; const p=document.createElement("div"); p.style.cssText="position:fixed;top:0;left:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)"; document.body.append(p); const c=getComputedStyle(p); const s=[c.paddingTop,c.paddingRight,c.paddingBottom,c.paddingLeft].join(" "); p.remove();
  const a=document.activeElement; const pick=(id)=>{const e=document.getElementById(id); if(!e||e.hidden) return null; const r=e.getBoundingClientRect(); return [Math.round(r.top),Math.round(r.bottom)]};
  return {inner:[innerWidth,innerHeight],vv:[Math.round(vv.width),Math.round(vv.height),Math.round(vv.offsetTop)],scrollY:Math.round(scrollY),safe:s,sat:getComputedStyle(document.documentElement).getPropertyValue("--sat"),dpr:devicePixelRatio,active:a?a.tagName+"#"+a.id:null,header:(()=>{const r=document.querySelector("body>header").getBoundingClientRect();return [Math.round(r.top),Math.round(r.bottom)]})(),bottombar:pick("bottombar"),capture:pick("capture"),view:document.body.dataset.view,cls:document.body.className}`;

// ---- 装、开 ----
sim("install", U, app);
const so = openSync(`${OUT}/app-stdout.log`, "a");
const launch = () => spawn("xcrun", ["simctl", "launch", "--console-pty", U, ID], { stdio: ["ignore", so, so], detached: true });
let child = launch();
await step("起来了,探针口应声", async () => {
  await until(`document.readyState==="complete"`, "页面装好", 300000);
  return ev(`return {ua:navigator.userAgent,lang:navigator.language,langs:navigator.languages,secure:isSecureContext,origin:location.origin}`);
});
await sleep(1200);
await shot("first-launch");
await step("平台能力", () => ev(`const q={"field-sizing":"content","overflow":"clip","overscroll-behavior":"contain","scrollbar-width":"none","interpolate-size":"allow-keywords","text-wrap":"pretty","touch-action":"pan-y"}; const css={}; for(const k in q) css[k]=CSS.supports(k,q[k]); css["color-mix"]=CSS.supports("color","color-mix(in srgb, red, blue)");
  return {css, media:!!navigator.mediaDevices, gum:!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia), clip:!!navigator.clipboard, vibrate:typeof navigator.vibrate, share:typeof navigator.share, vv:!!window.visualViewport, bridges:Object.keys(window).filter(k=>k.startsWith("__zhujian"))}`));
const SIZE = await ev(`return [screen.width, screen.height]`);
await step("量一遍", () => ask(VIEW));
await step("点击工具点得动", async () => hand.pick());
const inside = `document.documentElement.dataset.privacy==="ok" && document.getElementById("gate").hidden && document.body.dataset.view==="ideas"`;
await step("同意隐私政策(真点)", async () => {
  await tap("#privacy-agree");
  await until(inside, "进到随记面");
});
if (!(await ev(`return ${inside}`).catch(() => false))) await step("隐私页改由页面自己点过去", async () => {
  await ev(`document.getElementById("privacy-agree").click(); return 1`);
  await until(inside, "进到随记面");
});
await sleep(800);
await shot("home-empty");

// ---- 记一笔 ----
await step("点 ＋,输入框打开", async () => {
  await tap("#capture-fab");
  await sleep(1500);
  return ask(VIEW);
});
await shot("capture-open");
await step("打字(软键盘在不在)", async () => {
  await ev(`document.execCommand("insertText", false, ${JSON.stringify(lang === "zh" ? "周末把阳台那盆薄荷换个大点的盆" : "Repot the mint on the balcony this weekend")}); return 1`);
  await sleep(500);
  return ev(`const e=document.activeElement; return {tag:e.tagName, id:e.id, v:e.value}`);
});
await shot("capture-typed");
await step("记下", async () => {
  await tap("#save");
  await until(`document.querySelectorAll("#timeline .card").length===1`, "落进列表");
  return ask(VIEW);
});
await sleep(900);
await shot("ideas-one");

// ---- 播几条,看板 ----
const Z = lang === "zh";
const tasks = [];
await step("播种", async () => {
  const work = await inv("create_topic", { title: Z ? "工作" : "Work" });
  const home = await inv("create_topic", { title: Z ? "家里" : "Home" });
  tasks.push(await inv("create_task", { title: Z ? "搬家清单\n- [ ] 叫搬家公司\n- [ ] 收书\n  - [ ] 大开本单独一箱\n- [x] 退宽带\n- [ ] 量新家窗帘" : "Moving day\n- [ ] Book the movers\n- [ ] Pack the books\n  - [ ] Big ones in their own box\n- [x] Cancel broadband\n- [ ] Measure the new curtains", dueOn: null, priority: 1, topicId: home, boardId: null }));
  tasks.push(await inv("create_task", { title: Z ? "把季度报告的图表重画一遍" : "Redraw the charts in the quarterly report", dueOn: null, priority: 2, topicId: work, boardId: null }));
  tasks.push(await inv("create_task", { title: Z ? "给妈妈回电话" : "Call mum back", dueOn: null, priority: null, topicId: null, boardId: null }));
  await inv("capture_idea", { content: Z ? "地铁上听到的一句话:「先把门打开,再想装修。」" : "Overheard on the train: open the door first, decorate later." });
  await ev(`setTimeout(() => location.reload(), 50); return 1`);
  await sleep(1500);
  await until(`document.readyState==="complete" && ${inside}`, "重载完", 60000);
  await sleep(800);
  return tasks;
});
await step("看板", async () => {
  await tap('#bottombar [data-mode="tasks"]');
  await until(`document.querySelectorAll("#timeline article.card").length>=3`, "三张卡");
  await sleep(600);
  return ask(VIEW);
});
await shot("board");
const content = async (id) => (await inv("list_timeline")).find((x) => x.id === id).content;
await step("真手指连着勾两枚", async () => {
  const S = `#timeline article.card[data-id="${tasks[0]}"] .content .ckbox`;
  const a = await at(S, 0), b = await at(S, 1);
  hand.tap(a.x, a.y);
  hand.tap(b.x, b.y);
  await sleep(1200);
  return content(tasks[0]);
});
await shot("board-checked");
await step("长按方框拖到最后", async () => {
  const S = `#timeline article.card[data-id="${tasks[0]}"] .content .ckbox`;
  const a = await at(S, 0), z = await at(S, 4);
  hand.drag(a.x, a.y, a.x, z.y + 12, 0.7);
  await sleep(1200);
  return content(tasks[0]);
});
await shot("board-dragged");
await step("卡片左滑", async () => {
  const p = await at(`#timeline article.card[data-id="${tasks[2]}"]`);
  hand.swipe(p.x + 110, p.y, p.x - 90, p.y, 0.4);
  await sleep(700);
  return ev(`return document.querySelector('#timeline article.card[data-id="${tasks[2]}"]')?.outerHTML.slice(0,300) ?? "卡不在了"`);
});
await shot("card-swiped");
await step("点开一张卡", async () => {
  await ev(`document.body.click(); return 1`);
  await tap(`#timeline article.card[data-id="${tasks[1]}"] .body`);
  await sleep(600);
  return ev(`return [...document.querySelectorAll("#timeline .panel [data-pact]")].map(e=>e.dataset.pact).join(",")`);
});
await shot("card-open");
await step("改字(键盘顶上来时框在哪)", async () => {
  await tap(`#timeline .panel [data-pact="edit"]`);
  await sleep(1500);
  return ev(`const a=document.activeElement, r=a.getBoundingClientRect(), vv=visualViewport; return {a:a.tagName+"#"+a.id+"."+a.className, top:Math.round(r.top), bottom:Math.round(r.bottom), vv:[Math.round(vv.height),Math.round(vv.offsetTop)], scrollY:Math.round(scrollY)}`);
});
await shot("card-edit");
await step("收掉编辑", async () => {
  await ev(`window.__zhujianHandleBack(); return 1`);
  await sleep(500);
  await ev(`window.__zhujianHandleBack(); return 1`);
  await sleep(500);
  return ask(VIEW);
});

// ---- 各个面 ----
for (const [name, sel] of [["search", "#search-toggle"], ["topics", "#topics-toggle"], ["sync", "#sync-toggle"], ["settings", "#settings-toggle"], ["trash", '#bottombar [data-pane="trash"]'], ["sealed", '#bottombar [data-pane="sealed"]']]) {
  await step(`打开 ${name}`, async () => {
    await tap(sel);
    await sleep(900);
    return ask(VIEW);
  });
  await shot(`pane-${name}`);
  await ev(`for(let i=0;i<3;i++) window.__zhujianHandleBack(); return 1`).catch((e) => log("back", String(e)));
  await sleep(500);
}
await step("回到随记", async () => {
  await ev(`document.querySelector('#bottombar [data-mode="ideas"]').click(); return 1`);
  await sleep(500);
  return ask(VIEW);
});

// ---- 应用里手动选一档与系统相反的,看状态栏 ----
await step("应用里选相反的明暗", async () => {
  await tap("#settings-toggle");
  await sleep(500);
  const sel = `#theme-seg [data-theme-mode="${look === "dark" ? "light" : "dark"}"], [data-theme-choice="${look === "dark" ? "light" : "dark"}"]`;
  await ev(`const e=document.querySelector(${JSON.stringify(sel)}); if(!e) throw new Error("没有那枚钮:"+[...document.querySelectorAll("#settings-pane button")].map(b=>b.id+"/"+JSON.stringify(b.dataset)+"/"+b.innerText.slice(0,8)).join(" | ").slice(0,900)); e.click(); return 1`);
  await sleep(900);
  return ev(`return {theme:document.documentElement.dataset.theme, bg:getComputedStyle(document.body).backgroundColor}`);
});
await shot("manual-opposite");
await ev(`for(let i=0;i<3;i++) window.__zhujianHandleBack(); return 1`).catch(() => {});

// ---- 换明暗、重开 ----
await step("跟着系统换明暗", async () => {
  sim("ui", U, "appearance", look === "dark" ? "light" : "dark");
  await sleep(1200);
  return ev(`return {dark:matchMedia("(prefers-color-scheme: dark)").matches, theme:document.documentElement.dataset.theme ?? null, bg:getComputedStyle(document.body).backgroundColor}`);
});
await shot("other-look");
await step("关掉重开,东西都在", async () => {
  kill();
  await sleep(1200);
  child = launch();
  await until(`document.getElementById("gate").hidden && document.querySelectorAll("#timeline article.card").length>0`, "重开之后列表回来", 40000);
  await sleep(500);
  return { ideas: (await inv("list_ideas")).length, all: (await inv("list_timeline")).length };
});
await shot("reopened");

// ---- 字号:应用里的四档,和系统那一档 ----
const sizeOf = () => ev(`const e=document.querySelector("#timeline article.card .content"), r=e.getBoundingClientRect(); return {adj:document.documentElement.style.webkitTextSizeAdjust, font:getComputedStyle(e).fontSize, vw:innerWidth, h:Math.round(r.height), w:Math.round(r.width), over:document.documentElement.scrollWidth-innerWidth}`);
await step("字号:标准 / 特大 / 系统也放大", async () => {
  const pick = (n) => ev(`document.querySelector('#textsize-seg [data-textsize="${n}"]').click(); return 1`);
  const out = { 标准: await sizeOf() }, wide = out.标准.vw, base = parseFloat(out.标准.font);
  const real = (s) => parseFloat(s.font);
  const nowReal = `parseFloat(getComputedStyle(document.querySelector("#timeline article.card .content")).fontSize)`;
  await pick(130); await sleep(400); out.特大 = await sizeOf(); await shot("text-130");
  // 最小那档时输入框的字不到 16px:系统会不会因此把整页放大
  await pick(90); await sleep(300);
  await tap("#capture-fab"); await sleep(1200);
  out.小字号开输入框 = await ev(`return {scale:visualViewport.scale, vw:innerWidth, font:getComputedStyle(document.activeElement).fontSize, on:document.activeElement.id}`);
  await shot("text-90-input");
  await ev(`window.__zhujianHandleBack(); return 1`); await sleep(800);
  await pick(100); await sleep(300);
  // 开着的时候改;再切去「设置」、在那儿改回来、切回来
  sim("ui", U, "content_size", "extra-extra-large");
  await until(`${nowReal}>${base * 1.1}`, "系统放大了,字跟着变大", 20000).catch((e) => log("     ", String(e)));
  out.系统放大 = await sizeOf(); await shot("text-system-xxl");
  sim("launch", U, "com.apple.Preferences"); await sleep(4000);
  sim("ui", U, "content_size", "large"); await sleep(1500);
  sim("launch", U, ID);
  await until(`Math.abs(${nowReal}-${base})<0.1`, "系统改回来,字跟着变回去", 20000).catch((e) => log("     ", String(e)));
  out.系统还原 = await sizeOf();
  if (!(real(out.特大) > base * 1.25)) throw new Error("特大没变大 " + JSON.stringify(out));
  if (!(real(out.系统放大) > base * 1.1)) throw new Error("系统放大没跟 " + JSON.stringify(out));
  if (out.系统还原.font !== out.标准.font) throw new Error("没还原 " + JSON.stringify(out));
  // 只放大文字:页面宽度从头到尾不变,也不许有东西宽出屏幕
  for (const [k, s] of Object.entries(out)) if (s.vw !== wide || s.over > 0) throw new Error(`${k} 那一档版面变了 ` + JSON.stringify(out));
  if (out.小字号开输入框.scale !== 1) throw new Error("点输入框把整页放大了 " + JSON.stringify(out));
  return out;
});

// ---- 备份:设好码、备一份、在「文件」那个文件夹里、验得开 ----
await step("备份放进「文件」里的朱简,验得开", async () => {
  await tap("#settings-toggle"); await sleep(500);
  await ev(`document.querySelector('[data-set-page="set-backup"]').click(); return 1`);
  const btn = (name) => `[...document.querySelectorAll("#backup-body button")].find(b=>b.textContent===${JSON.stringify(name)})`;
  const word = Z ? { set: "设置备份", ok: "我抄好了,核对", run: "备份", verify: "验证", good: "现在打得开", moved: "已放进你的文件夹" } : { set: "Set up", ok: "Check what I typed", run: "Back up", verify: "Verify", good: "Opens now", moved: "Saved into your folder" };
  await until(`!!${btn(word.set)}`, "备份页"); await shot("backup-unset");
  await ev(`${btn(word.set)}.click(); return 1`);
  await until(`!!document.querySelector(".bkup-code")`, "备份码"); await shot("backup-code");
  await ev(`const c=document.querySelector(".bkup-code").value.replaceAll(String.fromCharCode(0x200b),""), i=document.getElementById("backup-code-input"); i.value=c; i.dispatchEvent(new Event("input",{bubbles:true})); ${btn(word.ok)}.click(); return 1`);
  await until(`!!${btn(word.run)}`, "设好了"); await shot("backup-ready");
  await ev(`${btn(word.run)}.click(); return 1`);
  await until(`document.getElementById("backup-body").innerText.includes(${JSON.stringify(word.moved)}) && !!${btn(word.verify)}`, "放进文件夹", 60000);
  await ev(`${btn(word.verify)}.click(); return 1`);
  await until(`document.getElementById("backup-body").innerText.includes(${JSON.stringify(word.good)})`, "验得开", 60000);
  await shot("backup-verified");
  const root = sim("get_app_container", U, ID, "data");
  const files = sh("find", [root + "/Documents", "-type", "f"]).split(root).join(".");
  if (!/Documents\/zhujian-.*\.zjbak/.test(files)) throw new Error("文件夹里没有:" + files);
  const left = sh("find", [root + "/Library", "-name", "*.zjbak"]).split(root).join(".");
  await ev(`for(let i=0;i<4;i++) window.__zhujianHandleBack(); return 1`);
  return { files, 中转区剩下: left || "没有" };
});

// ---- 有留言的一行卡:点标题(正对着 💬 上方)开的该是这张卡 ----
await step("标题底下就是 💬:点标题开的是这张卡,点 💬 开的是留言", async () => {
  await inv("add_item_comment", { itemId: tasks[2], content: Z ? "晚饭后打" : "After dinner" });
  await ev(`setTimeout(() => location.reload(), 50); return 1`);
  await sleep(1500);
  await until(`document.readyState==="complete" && document.getElementById("gate").hidden`, "重载完", 60000);
  await ev(`const b=document.querySelector('#bottombar [data-mode="tasks"]'); if(document.body.dataset.view!=="tasks") b.click(); return 1`);
  const C = `document.querySelector('#timeline article.card[data-id="${tasks[2]}"]')`;
  await until(`!!${C} && !!${C}.querySelector(".cm-badge")`, "徽章出来");
  const out = {};
  for (const where of ["title", "badge"]) {
    await ev(`for(let i=0;i<3;i++) window.__zhujianHandleBack(); return 1`); await sleep(900);
    // 宽屏的看板一开停在「进行中」,「待办」那一栏在左边屏外 ⇒ 横着也要滚过去。
    // 刚重载完它自己还要滚一次、机器慢时来得晚 ⇒ 滚到连着两眼都停在屏里为止,最多 15 秒。
    for (let k = 0, still = 0; k < 16 && still < 2; k += 1) {
      await ev(`${C}.scrollIntoView({block:"center", inline:"center"}); return 1`); await sleep(900);
      still = (await ev(`const r=${C}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight`)) ? still + 1 : 0;
    }
    const p = await ev(`const b=${C}.querySelector(".cm-badge").getBoundingClientRect(), g=document.createRange(); g.selectNodeContents(${C}.querySelector(".content")); const t=[...g.getClientRects()].at(-1); return {x:b.left+b.width/2, title:(t.top+t.bottom)/2, badge:b.top+b.height/2, right:t.right}`);
    if (!(p.x > 0)) throw new Error("卡还在屏外 " + JSON.stringify(p));
    hand.tap(Math.min(p.x, p.right - 4), p[where]); await sleep(1500);
    out[where] = await ev(`return !document.getElementById("comments-scrim").hidden ? "留言" : ${C}.querySelector(".panel") ? "这张卡" : "没反应"`);
    await shot(`tap-${where}`);
  }
  await ev(`for(let i=0;i<3;i++) window.__zhujianHandleBack(); return 1`);
  if (out.title !== "这张卡" || out.badge !== "留言") throw new Error(JSON.stringify(out));
  return out;
});

// ---- 复制、通知、开网址 ----
await step("卡片菜单里点复制,系统剪贴板里就是那句", async () => {
  await ev(`document.querySelector('#bottombar [data-mode="ideas"]').click(); return 1`); await sleep(600);
  const want = await ev(`return document.querySelector("#timeline article.card .content").innerText.trim()`);
  await tap("#timeline article.card .body");
  await until(`!!document.querySelector('#timeline .panel [data-pact="more"]')`, "卡点开了");
  await tap('#timeline .panel [data-pact="more"]');
  await until(`!!document.querySelector('#more-list [data-more-act="copy"]')`, "「更多」菜单开了"); await sleep(400);
  await tap('#more-list [data-more-act="copy"]');
  let got = "";
  for (let k = 0; k < 8; k += 1) { await sleep(700); got = sim("pbpaste", U); if (got.trim() === want) break; }
  if (got.trim() !== want) throw new Error(`想要「${want}」,剪贴板里是「${got}」`);
  await ev(`for(let i=0;i<3;i++) window.__zhujianHandleBack(); return 1`);
  return got;
});
await step("通知:试一条,系统先问一句,点允许以后弹得出来", async () => {
  await tap("#settings-toggle"); await sleep(500);
  await ev(`document.querySelector('[data-set-page="set-remind"]').click(); return 1`); await sleep(800);
  await ev(`document.getElementById("remind-test").click(); return 1`);
  await sleep(3000); await shot("notif-ask");
  // 发成了走顶上那条提示(几秒自己收),没发成写在这一节里;那枚钮在等结果的时候是灰的
  const said = () => ev(`if (document.getElementById("remind-test").disabled) return "";
    return ["error","remind-msg"].map((id) => document.getElementById(id)).filter((e) => !e.hidden).map((e) => e.innerText).join(" | ") || "(没有字)"`);
  let msg = "";
  // 「允许」在右边那枚;框有多高跟着系统版本走 ⇒ 从上往下逐格点,页面一有回话就停
  for (let k = 0; k < 3 && !msg; k += 1) for (const dy of [44, 56, 68, 80, 92, 104]) {
    hand.tap(SIZE[0] / 2 + 72, SIZE[1] / 2 + dy); await sleep(1500);
    msg = await said(); if (msg) break;
  }
  sim("io", U, "screenshot", "--type=png", `${OUT}/notif-1.png`); await sleep(1500); sim("io", U, "screenshot", "--type=png", `${OUT}/notif-2.png`);
  await ev(`for(let i=0;i<4;i++) window.__zhujianHandleBack(); return 1`);
  // 横幅盖着右上角的「设置」好几秒,这时点「设置」点到的是横幅(页面里的 elementFromPoint 看不见它)⇒ 往上划掉,再截一张看它真走了
  hand.swipe(SIZE[0] / 2, 72, SIZE[0] / 2, 6, 0.15); await sleep(6000); await shot("notif-gone");
  if (!msg) throw new Error("一直没有回话(没点着「允许」?)");
  if (!msg.includes(Z ? "已发送" : "Sent")) throw new Error("回话不对:" + msg);
  return msg;
});
await step("反馈:设置最上面那行;写字、发送、看回信", async () => {
  // 机器上没有收信的服务器 ⇒ 只替掉这两个网址的 fetch,别的照走;照样回一份、慢半秒
  await ev(`window.__sent=[]; const real=window.fetch; window.fetch=(u,o)=>{ const url=String(u?.url??u); if(!/sync\\.zhujian\\.(app|cool)\\/feedback/.test(url)) return real(u,o);
    window.__sent.push({url,body:String(o.body)}); const ids=url.endsWith("/replies")?JSON.parse(o.body).ids:null;
    return new Promise(r=>setTimeout(()=>r(new Response(ids?JSON.stringify(Object.fromEntries(ids.map(i=>[i,{at:Date.now(),text:${JSON.stringify(Z ? "修好了,下一版就有。" : "Fixed in the next version.")}}]))):"{}")),500)) };
    localStorage.removeItem("zhujian.feedback"); localStorage.removeItem("zhujian.feedback-asked"); return 1`);
  await tap("#settings-toggle"); await until(`!document.getElementById("settings-pane").hidden`, "设置页开着"); await sleep(600); await shot("settings-top");
  const first = await ev(`return document.querySelector("#settings-pane .set-row").innerText.trim()`);
  if (first !== (Z ? "反馈" : "Feedback")) throw new Error("最上面那行是:" + first);
  await tap(".set-first .set-row"); await sleep(900); await shot("feedback");
  if (!(await ev(`return document.getElementById("fb-send").disabled`))) throw new Error("没写字就能发");
  await tap("#fb-text"); await sleep(1500);
  await ev(`document.execCommand("insertText", false, ${JSON.stringify(Z ? "卡片往右拖,松手又弹回来了" : "The card snaps back when I drop it")}); return 1`); await sleep(500);
  await shot("feedback-typing");
  const kb = await ask(`const r=document.getElementById("fb-text").getBoundingClientRect(), v=visualViewport; return {top:Math.round(r.top), bottom:Math.round(r.bottom), vv:[Math.round(v.offsetTop), Math.round(v.offsetTop+v.height)]}`);
  if (kb.top < kb.vv[0] || kb.bottom > kb.vv[1] + 1) throw new Error("键盘起着时写字框没全露出来 " + JSON.stringify(kb));
  await ev(`document.activeElement.blur(); return 1`); await sleep(900);
  await ev(`document.querySelector("#set-feedback details").open = true; return 1`); await sleep(300); await shot("feedback-scene");
  const scene = await ev(`return document.getElementById("fb-pre").textContent`); log(scene);
  await ev(`document.getElementById("fb-send").scrollIntoView({block:"center"}); return 1`); await sleep(400); // 现场展开以后「发送」被顶到底栏后面去了,先滚出来
  await tap("#fb-send"); await until(`/${Z ? "收到了" : "Got it"}/.test(document.getElementById("error").textContent)`, "说一声收到了");
  await until(`document.querySelectorAll("#fb-list .fb-item").length===1`, "列进「发过的」");
  await ev(`window.__zhujianHandleBack(); localStorage.removeItem("zhujian.feedback-asked"); return 1`); await sleep(700);
  await tap(".set-first .set-row"); await until(`!!document.querySelector("#fb-list .fb-reply")`, "取回回信"); await sleep(900); await shot("feedback-reply");
  const eye = await ev(`const e=document.querySelector("#fb-list .fb-reply"), r=e.getBoundingClientRect(); return [[r.x+6,r.y+4],[r.right-6,r.bottom-4]].every(([x,y])=>{const t=document.elementFromPoint(x,y);return !!t&&(e===t||e.contains(t))})`);
  const sent = await ev(`return window.__sent.map(s=>s.url.replace(/^.*zhujian/,"zhujian")+" "+s.body.length)`);
  await ev(`for(let i=0;i<4;i++) window.__zhujianHandleBack(); localStorage.removeItem("zhujian.feedback"); localStorage.removeItem("zhujian.feedback-asked"); return 1`);
  if (!eye) throw new Error("回信没摆到眼前");
  return { kb, sent };
});
await step("关于里点官网,交给浏览器", async () => {
  await tap("#settings-toggle"); await sleep(500);
  await ev(`document.querySelector('[data-set-page="set-about"]').click(); return 1`); await sleep(800);
  await shot("about");
  await ev(`document.querySelector("#about a[href]").click(); return 1`);
  await sleep(6000); await shot("safari");
  sim("launch", U, ID); await sleep(3000);
  const err = await ev(`const e=document.querySelector(".error"); return e && !e.hidden ? e.innerText : ""`);
  await ev(`for(let i=0;i<4;i++) window.__zhujianHandleBack(); return 1`);
  if (err) throw new Error(err);
});

// ---- 打不开时那几页 ----
// 真要它们出来得弄坏一份库;这儿只看字,把藏着的那块直接掀开看一眼再盖回去。
await step("打不开时那几页,说的是 iPhone 的话", async () => {
  const words = await ev(`return [...document.querySelectorAll('#gate [data-i18n]')].map(e=>e.textContent).join("\\n")`);
  const bad = words.match(/清除数据|安装包|安卓|鸿蒙|clear data|clear storage|Android|HarmonyOS/i);
  if (bad) throw new Error("还在说别家的话:" + bad[0]);
  if (!/App Store/.test(words)) throw new Error("没提到 App Store:" + words.slice(0, 200));
  for (const id of ["gate-upgrade", "gate-repair", "gate-reset"]) {
    await ev(`const g=id=>document.getElementById(id); g("gate").hidden=false; g("gate-checking").hidden=true; g("gate-blocked").hidden=false; for(const i of ["gate-upgrade","gate-retry","gate-repair","gate-reset"]) g(i).hidden = i!=="${id}"; return 1`);
    await shot(id);
  }
  await ev(`const g=id=>document.getElementById(id); g("gate").hidden=true; g("gate-checking").hidden=false; for(const i of ["gate-blocked","gate-upgrade","gate-retry","gate-repair","gate-reset"]) g(i).hidden=true; return 1`);
  return words.split("\n").length + " 句";
});

// ---- 点 zhujian:// 链接打开 ----
// 从桌面点开(simctl 就是这一种)系统先问一句「在"朱简"中打开?」,右边那枚是「打开」。
const openAsked = async (what, ms = 60000) => {
  const [w, h] = SIZE;
  let turn = w > 700 ? 1 : 0;
  for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
    await sleep(3500);
    if (await ev(`return document.body.dataset.view==="tasks" && document.getElementById("gate").hidden`).catch(() => false)) return;
    // iPhone 与 iPad 那枚「打开」高低不一样,两处轮着点(点空了落在框里别处,没事)。
    hand.tap(w / 2 + 74, h / 2 + (turn++ % 2 ? 9 : 37));
  }
  throw new Error(`等不到:${what}`);
};
// 已经在随记时再点一下是「记一笔」⇒ 先看在哪。
const toIdeas = () => ev(`const b=document.querySelector('#bottombar [data-mode="ideas"]'); if(document.body.dataset.view!=="ideas") b.click(); return 1`);
await step("点链接打开:应用开着时", async () => {
  await toIdeas(); await sleep(500);
  sim("openurl", U, `zhujian://open?space=main&item=${tasks[1]}`);
  await sleep(2500); await shot("link-ask");
  await openAsked("跳到看板那张卡");
  await shot("link-warm");
  return ev(`const e=document.querySelector('#timeline article.card[data-id="${tasks[1]}"]'), r=e.getBoundingClientRect(); return {cls:e.className, top:Math.round(r.top), h:innerHeight}`);
});
await step("点链接打开:应用没开时", async () => {
  await toIdeas(); await sleep(500);
  kill(); await sleep(1500);
  sim("openurl", U, `zhujian://open?space=main&item=${tasks[1]}`);
  await openAsked("开起来、跳到看板那张卡", 90000);
  await shot("link-cold");
});
await step("回到桌面,看图标下面的名字", async () => {
  kill();
  await sleep(1500);
  await shot("springboard");
});
await step("数据住在哪", async () => {
  const root = sim("get_app_container", U, ID, "data");
  writeFileSync(`${OUT}/container.txt`, sh("find", [root, "-type", "f", "-not", "-path", "*/WebKit/*"]).split(root).join("."));
  const db = sh("find", [root, "-name", "notebook.sqlite3"]);
  let x = "";
  try { x = sh("xattr", ["-l", db.replace(/\/notebook\.sqlite3$/, "")]); } catch (e) { x = String(e); }
  return { db: db.replace(root, "."), xattr: x };
});
log("红的:", fails);
writeFileSync(`${OUT}/fails.json`, JSON.stringify(fails));
sim("shutdown", U);
sim("delete", U);
process.exit(0);
