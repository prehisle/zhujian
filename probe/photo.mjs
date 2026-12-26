// 图片这一路:从相册挑图(挑了又取消、再挑)、长按大图存到「照片」、小图与网址不弹系统菜单。用法:node photo.mjs <设备名> <zh|en> <.app 路径> <输出目录>
// 系统自己弹的那些(挑图的面板、长按菜单、授权框)页面里看不见,靠 axe 读屏幕上的字找位置,再真手指点。
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, appendFileSync, writeFileSync, existsSync, openSync, readdirSync, cpSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { finger } from "./finger.mjs";
const [device, lang, app0, OUT] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const ID = "app.zhujian.notebook";
const Z = lang === "zh";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args, o = {}) => (execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, timeout: 600000, stdio: ["ignore", "pipe", "pipe"], ...o }) ?? "").trim();
const sim = (...a) => sh("xcrun", ["simctl", ...a]);
const log = (...a) => { const line = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "); console.log(line); appendFileSync(`${OUT}/photo.log`, line + "\n"); };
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
U = sim("create", "zj-photo", device, rt.identifier);
const pref = `${homedir()}/Library/Developer/CoreSimulator/Devices/${U}/data/Library/Preferences`;
mkdirSync(pref, { recursive: true });
const gp = `${pref}/.GlobalPreferences.plist`;
if (!existsSync(gp)) sh("plutil", ["-create", "binary1", gp]);
sh("plutil", ["-replace", "AppleLanguages", "-json", Z ? '["zh-Hans","en"]' : '["en","zh-Hans"]', gp]);
sh("plutil", ["-replace", "AppleLocale", "-string", Z ? "zh_CN" : "en_US", gp]);
sim("boot", U);
sh("xcrun", ["simctl", "bootstatus", U, "-b"]);
const hand = finger(U, log);

// 两只包:带「存到照片」那句授权说明的,和把那句抽掉的(看看没有它会怎样)。
const KEY = "NSPhotoLibraryAddUsageDescription";
const pack = (dir, withKey) => {
  rmSync(dir, { recursive: true, force: true });
  cpSync(app0, dir, { recursive: true });
  const plist = `${dir}/Info.plist`;
  let has = false;
  try { sh("plutil", ["-extract", KEY, "raw", plist]); has = true; } catch {}
  if (withKey && !has) sh("plutil", ["-insert", KEY, "-string", "To save a picture from your notes to Photos.", plist]);
  if (!withKey && has) sh("plutil", ["-remove", KEY, plist]);
  sh("codesign", ["--force", "--sign", "-", dir]);
  return has;
};
const apps = `${process.cwd()}/variants`;
mkdirSync(apps, { recursive: true });
const A = `${apps}/with/zhujian.app`, B = `${apps}/without/zhujian.app`;
mkdirSync(`${apps}/with`, { recursive: true }); mkdirSync(`${apps}/without`, { recursive: true });
log("原来的包里就有那句:", pack(A, true)); pack(B, false);

const so = openSync(`${OUT}/app-stdout.log`, "a");
const launch = () => spawn("xcrun", ["simctl", "launch", "--console-pty", U, ID], { stdio: ["ignore", so, so], detached: true });
const kill = () => { try { sim("terminate", U, ID); } catch {} };
const ev = async (js, ms = 25000) => {
  const r = await fetch("http://127.0.0.1:9777/", { method: "POST", body: js, signal: AbortSignal.timeout(ms) });
  const o = JSON.parse(await r.text());
  if (!o.ok) throw new Error(o.e);
  return o.v;
};
const until = async (js, what, ms = 15000) => {
  let last;
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) { try { if (await ev(`return ${js}`)) return; } catch (e) { last = e; } }
  throw new Error(`等不到:${what} ${last ?? ""}`);
};
const inv = (cmd, args = {}) => ev(`return window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify({ spaceId: "main", ...args })})`);
const at = (sel) => ev(`const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const r=e.getBoundingClientRect(); return {x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2), w:Math.round(r.width), h:Math.round(r.height)}`);
const tap = async (sel) => { const p = await at(sel); if (!p || !p.w) throw new Error(`没有 ${sel}`); hand.tap(p.x, p.y); await sleep(800); return p; };

// ---- 屏幕上的字(系统的面板也在里头)----
const tree = () => {
  const out = [];
  const walk = (e) => { if (Array.isArray(e)) return e.forEach(walk); if (!e || typeof e !== "object") return; if (e.frame) out.push({ l: e.AXLabel ?? e.label ?? "", v: e.AXValue ?? "", t: e.type ?? e.role ?? "", id: e.AXUniqueId ?? "", f: e.frame }); walk(e.children ?? []); };
  walk(JSON.parse(sh(process.env.AXE, ["describe-ui", "--udid", U], { timeout: 90000 })));
  return out;
};
const dump = (name) => { try { const t = tree(); writeFileSync(`${OUT}/ui-${name}.json`, JSON.stringify(t, null, 1)); return t; } catch (e) { log(`     读屏没成(${name})`, String(e?.stderr || e).slice(0, 300)); return []; } };
const look = (t) => t.filter((x) => x.l).map((x) => x.l).slice(0, 40);
/** 等屏幕上出现这几个字里的一个,点它。 */
const press = async (words, name, ms = 40000) => {
  let t = [];
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(1500)) {
    t = dump(name);
    const hit = t.find((x) => words.some((w) => (typeof w === "string" ? x.l === w : w.test(x.l))) && x.f.width > 0);
    if (hit) { shot(name); hand.tap(hit.f.x + hit.f.width / 2, hit.f.y + hit.f.height / 2); await sleep(1500); return hit.l; }
  }
  shot(`${name}-none`);
  throw new Error(`屏幕上没有 ${words.join(" / ")};有的是:${JSON.stringify(look(t))}`);
};
const LIB = [/^照片图库$/, /^Photo Library$/];
const SAVE = [/(保存|存储).{0,2}到.?照片/, /^存储图像$/, /Save to .?Photos/i, /^Save Image$/i], OK = [/^允许$/, /^Allow$/, /^好$/, /^OK$/, /^允许完全访问$/, /^添加照片$/, /^Allow Adding/];
const media = () => { const root = `${homedir()}/Library/Developer/CoreSimulator/Devices/${U}/data/Media/DCIM`; const all = []; const w = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? w(`${d}/${e.name}`) : all.push(e.name); }; if (existsSync(root)) w(root); return all.filter((x) => /\.(jpe?g|png|heic|webp)$/i.test(x)).sort(); };

const inside = `document.documentElement.dataset.privacy==="ok" && document.getElementById("gate").hidden && document.body.dataset.view==="ideas"`;
const enter = async () => {
  await until(`document.readyState==="complete"`, "页面装好", 300000);
  await ev(`const b=document.getElementById("privacy-agree"); if(b && b.offsetParent) b.click(); return 1`);
  await until(inside, "进到随记面", 60000);
};

sim("install", U, A);
let child = launch();
await step("进到随记面", enter);
await step("点击工具点得动", async () => hand.pick());
log("相册里原来有", media());
const [W, H] = await ev("return [screen.width, screen.height]");

// 相册那张面板是系统另一个进程画的,读屏读不到里头的字 ⇒ 开没开看那层铺满三屏宽的底,点哪儿按截图量过的位置(iPhone 17,402×874)。
const sheet = () => tree().some((x) => x.f.width === W * 3);
const wait = async (f, what, ms = 40000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(800)) if (await f()) return; shot("none"); throw new Error("等不到:" + what); };
const X = [38, 110], DONE = [W - 39, 110], PIC = [[66, 358], [201, 358]];
const state = () => ev(`return {thumbs:document.querySelectorAll("#compose-thumbs img").length, saveOff:document.getElementById("save").disabled, vis:document.visibilityState}`);
const menu = async (sel, name) => { await tap(sel); let t = []; await wait(() => (t = dump(name)).some((x) => LIB.some((w) => w.test(x.l))), "「照片图库 / 选取文件」那张小菜单", 25000); shot(name); return t; };
const library = async (name) => { await menu("#compose-addimg", name); await press(LIB, name); await wait(async () => sheet(), "相册面板起来"); await sleep(4000); };

await step("开捕获层,点「加图」,系统问从哪儿挑", async () => {
  await tap("#capture-fab");
  await until(`!document.getElementById("capture-scrim").hidden`, "捕获层");
  const t = await menu("#compose-addimg", "pick-menu");
  return t.filter((x) => x.l && x.t === "Button").map((x) => x.l);
});
await step("小菜单开着,点别处收掉:再点一次还问", async () => {
  hand.tap(W - 40, 230); await sleep(2500);
  const v = await state();
  await menu("#compose-addimg", "pick-menu-again");
  hand.tap(W - 40, 230); await sleep(2500);
  return v;
});
await step("相册开了,点叉收掉:再点一次还问", async () => {
  await library("picker-1"); shot("picker");
  hand.tap(...X); await wait(async () => !sheet(), "面板收了"); await sleep(1500);
  const v = await state();
  await menu("#compose-addimg", "after-x");
  hand.tap(W - 40, 230); await sleep(2500);
  return v;
});
await step("相册开了,往下一划收掉:再点一次还问", async () => {
  await library("picker-2");
  hand.swipe(W / 2, 84, W / 2, H - 40, 0.5); await sleep(2500);
  if (sheet()) { hand.swipe(W / 2, 110, W / 2, H - 20, 0.3); await wait(async () => !sheet(), "面板收了"); }
  await sleep(1500);
  const v = await state();
  await menu("#compose-addimg", "after-swipe");
  hand.tap(W - 40, 230); await sleep(2500);
  return v;
});
await step("点「拍照」(模拟器没有相机):它给什么,收掉以后还能加图", async () => {
  await tap("#compose-photo"); await sleep(4000);
  const t = dump("camera"); shot("camera");
  const said = t.filter((x) => x.l && x.t !== "Slider").map((x) => x.l).slice(0, 12), up = sheet();
  if (up) { hand.tap(...X); await sleep(2500); } else { hand.tap(W - 40, 230); await sleep(2500); }
  const v = await state();
  await menu("#compose-addimg", "after-camera");
  hand.tap(W - 40, 230); await sleep(2500);
  return { said, up, v };
});
await step("挑两张,放进暂存条", async () => {
  await library("picker-3");
  for (const p of PIC) { hand.tap(...p); await sleep(1500); }
  shot("picked-two");
  hand.tap(...DONE);
  await wait(async () => !sheet(), "面板收了");
  await until(`document.querySelectorAll("#compose-thumbs img").length===2`, "暂存条两张", 60000);
  return state();
});
shot("compose-with-thumbs");
await step("记下,图跟着进库", async () => {
  await ev(`const t=document.getElementById("text"); t.value=${JSON.stringify(Z ? "两张图" : "Two pictures")}; t.dispatchEvent(new Event("input",{bubbles:true})); return 1`);
  await tap("#save");
  await until(`!!document.querySelector("#timeline article.card img")`, "卡片上长出缩略图", 60000);
  const row = (await inv("list_timeline"))[0];
  return { id: row.id, images: row.images };
});
shot("note-with-images");

// ---- 长按:小图、网址不弹系统那张菜单;点开的大图弹得出,「保存到照片」真存得进相册 ----
// ⚠ 大图那下弹不弹,看系统认图里有没有字够不够快:0.45 秒以内认完就弹,过了就只剩「拖走的影子」(2026-12-25 二十四回逐回对过 WebKit 的日志)。
// 这种机器认一张满屏的照片常要半秒以上 ⇒ 这里拿一张小照片试,不弹就再按,最多 8 回。真机另看。
const hold = async (name, x, y) => {
  hand.down(x, y); await sleep(1600);
  const t = dump(name); shot(name + "-held");
  hand.up(x, y); await sleep(1200);
  return t.filter((e) => e.l && e.t === "Button").map((e) => e.l);
};
const MENU = [/照片”?$/, /^拷贝/, /^打开链接$/, /Photos”?$/, /^Copy/, /^Open Link$/];
const quiet = async (name, sel) => {
  for (let i = 0; i < 3; i += 1) {
    const p = await at(sel); if (!p?.w) throw new Error("没有 " + sel);
    const got = (await hold(name, p.x, p.y)).filter((w) => MENU.some((r) => r.test(w)));
    // 网址长按是选中文字,系统那条小横条里也有一枚「拷贝」,不算
    if (got.length && !(sel.includes("about") && got.every((w) => w === "拷贝" || w === "Copy"))) throw new Error("弹了:" + got.join("、"));
    hand.tap(W - 20, H - 150); await sleep(1500);
  }
  return ev("return location.href");
};
/** 播一条带小照片的随记,重载到卡片长出缩略图。 */
const seed = async () => {
  const id = await inv("capture_idea", { content: Z ? "一张小照片" : "A small picture" });
  await ev(`const c=document.createElement("canvas"); c.width=480; c.height=360; const g=c.getContext("2d"); const f=g.createLinearGradient(0,0,480,360); f.addColorStop(0,"#cfe3f0"); f.addColorStop(1,"#3f6b4a"); g.fillStyle=f; g.fillRect(0,0,480,360); await window.__TAURI__.core.invoke("add_item_image",{spaceId:"main",itemId:${JSON.stringify(id)},mime:"image/jpeg",dataB64:c.toDataURL("image/jpeg",0.9).split(",")[1]}); setTimeout(()=>location.reload(),50); return 1`);
  await sleep(1500);
  await until(`document.readyState==="complete" && ${inside} && !!document.querySelector("#timeline article.card img")`, "重载完、缩略图在", 60000);
  await sleep(1500);
};
const alive = async () => { try { return (await ev("return 1", 6000)) === 1; } catch { return false; } };
/** 点开大图,长按到菜单弹出来,点「保存到照片」。 */
const save = async (name) => {
  const before = media().length;
  await tap("#timeline article.card img");
  await until(`!document.getElementById("viewer").hidden && document.getElementById("viewer-img").naturalWidth>0`, "大图开了", 30000);
  await sleep(900);
  let k = 0;
  for (; ; ) {
    const p = await at("#viewer-img");
    k += 1;
    if ((await hold(name, p.x, p.y)).some((w) => SAVE.some((r) => r.test(w)))) break;
    if (k === 8) throw new Error("按了 8 回,菜单一回没弹");
    await sleep(1500);
  }
  const said = await press(SAVE, name, 20000);
  await sleep(2500);
  let allow = null;
  try { allow = await press(OK, name + "-allow", 12000); } catch (e) { log("     没看见授权框", String(e).slice(0, 300)); }
  shot(name + "-asked");
  await sleep(4000);
  return { said, 第几回弹的: k, allow, 应用还在: await alive(), 相册: before + " → " + media().length };
};
await step("卡片上的小图长按三回:不弹菜单", () => quiet("thumb", "#timeline article.card img"));
await step("「关于」里的网址长按三回:不弹菜单、不离开朱简", async () => {
  await tap("#settings-toggle"); await ev(`document.querySelector('[data-set-page="set-about"]').click(); return 1`);
  await until(`!!document.querySelector("#about a.about-link")?.offsetParent`, "「关于」那页", 15000); await sleep(800);
  return quiet("link", "#about a.about-link");
});
await step("点开大图长按,「保存到照片」", async () => { await seed(); const v = await save("save"); if (!/(\d+) → (?!\1$)/.test(v.相册)) throw new Error("相册没多:" + JSON.stringify(v)); return v; });
await step("对照:抽掉那句授权说明,同样长按、存", async () => {
  kill(); sim("uninstall", U, ID); await sleep(1500);
  sim("install", U, B);
  child = launch();
  await enter();
  await seed();
  return save("save-nokey");
});
log("红的:", fails);
writeFileSync(`${OUT}/fails.json`, JSON.stringify(fails));
try { sh("bash", ["-c", `cp -p ~/Library/Logs/DiagnosticReports/zhujian*.ips "${OUT}/" 2>/dev/null || true`]); } catch {}
sim("shutdown", U); sim("delete", U);
process.exit(0);
