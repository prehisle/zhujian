// 华为「云调试」的手:借一台云端真机、装包、点、打字、截图、跑 shell、读日志、还机。
//
// 2026-12-25 起手上没有鸿蒙真机,真机那几格都从这儿过。它驱动的是一张网页(HarmonyOS 开发者中心 → 朱简 →
// 开发 → 质量和运维 → 云调试)⇒ 先有一只带 `--remote-debugging-port=9333` 的 Chrome、用户登录过、停在那一页。
// 页面哪天改版,这里会响亮地说找不到哪一样,⛔ 别给它加「找不到就猜一个」。
//
// 用法(几个动作可以连着写,一次连接跑完;坐标 = shot 出来那张图上的像素):
//   node scripts/ohos-cloud.mjs go "Mate 60" 5.0.0.113    借一台:机型关键字 + 系统版本片段,只挑空闲又免费的
//   node scripts/ohos-cloud.mjs up C:\…\x.app             传一只包(传完它自己装、自己打开;发布 / 调试签名都收)
//   … install 0.3.40        装「应用」栏里传过的那一版(同一版传过两次 = 最后传的那只)
//   … tap x y | swipe x1 y1 x2 y2 | wait 毫秒 | shot 文件.png
//   … keys "old 6"          一个键一个键地打(小写字母 / 数字 / 空格),不经过输入法
//   … sh "命令"             跑一条 shell、印输出(那边不收 `$(…)`、`;`)
//   … log 文件.txt          强停重开,按进程号倒本应用的日志
//   … stop                  还机。⛔ 用完必还:每天只有 360 分钟免费(北京 0 点重置),单次 20 分钟
//
// ⛔ 云端是公用机:只放测试内容,不登用户的账户,也别点「创建新账户」(那会真在官方服务器上建号)。
// ⛔ 别切「标清 / 高清」:当场断线,那台就被收走了。
// ⛔ 输入法首次弹协议页:别点「同意」(要点得先问用户)。点「取消」→「退出应用」,再用 `keys` 打字。

import { writeFileSync } from "node:fs";
import { openSession, sleep } from "./lib/cdp.mjs";

const PORT = Number(process.env.ZJ_CONSOLE_PORT ?? 9333);
const APP = "app.zhujian.notebook";
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };

const list = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => die(`调试口 ${PORT} 上没有 Chrome`));
const page = list.find((t) => t.type === "page" && t.url.includes("hdc-console/index.html#/app/"));
if (!page) die("那只 Chrome 里没有开着的「开发者中心 → 朱简」那一页");
const s = await openSession(page.webSocketDebuggerUrl);
await s.send("Page.bringToFront");

const FRAME = `[...document.querySelectorAll("iframe")].find((f) => f.src.includes("cloud-debugging"))`;
if (!(await s.evaluate(`!!(${FRAME})`))) die("那一页里没有「云调试」这一框:左边栏点到 质量和运维 → 云调试");
/** 在那一框里跑一段(`d` = 框里的 document,`vis` = 看得见的)。 */
const inFrame = (body) => s.evaluate(`(() => { const d = ${FRAME}.contentDocument; const vis = (e) => e.getBoundingClientRect().width > 0; ${body} })()`);
const q = JSON.stringify;

const mouse = (type, at, extra = {}) => s.send("Input.dispatchMouseEvent", { type, ...at, ...extra });
async function clickAt(at, hold = 60) {
  await mouse("mouseMoved", at);
  await sleep(80);
  await mouse("mousePressed", at, { button: "left", buttons: 1, clickCount: 1 });
  await sleep(hold);
  await mouse("mouseReleased", at, { button: "left", buttons: 0, clickCount: 1 });
}
/** 框里的坐标 → 整页的坐标。 */
const toPage = async (x, y) => {
  const o = await s.evaluate(`(() => { const r = ${FRAME}.getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
  return { x: o.x + x, y: o.y + y };
};
const clickText = (t, sel = "*") => inFrame(`const e = [...d.querySelectorAll(${q(sel)})].filter((e) => e.textContent.trim() === ${q(t)} && vis(e)).at(-1); if (!e) return false; e.click(); return true;`);
const dialog = () => inFrame(`return [...d.querySelectorAll(".el-dialog, .el-message-box, [role=dialog], .el-message")].filter(vis).map((e) => e.innerText.trim().replace(/\\s+/g, " ")).filter(Boolean)[0] ?? "";`);
async function until(what, ms, probe) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(700)) { const v = await probe().catch(() => null); if (v) return v; }
  die(`等不到:${what}(现在弹着:${(await dialog().catch(() => "")) || "没有弹窗"})`);
}
const videoSize = () => inFrame(`const v = d.querySelector("video"); return v && v.videoWidth ? v.videoWidth + "x" + v.videoHeight : "";`);

/** 画面上的一点 → 整页的坐标(先把画面滚进来)。 */
async function onScreen(x, y) {
  await inFrame(`const c = d.querySelector(".remotetest_container"); if (c && c.scrollTop < 280) c.scrollTop = 290;`);
  const g = await inFrame(`const v = d.querySelector("video"); if (!v || !v.videoWidth) return null; const r = v.getBoundingClientRect(); return { x: r.x, y: r.y, kx: r.width / v.videoWidth, ky: r.height / v.videoHeight };`);
  if (!g) die("没有画面:先 go 借一台");
  return toPage(g.x + x * g.kx, g.y + y * g.ky);
}

async function sh(cmd, ms = 1500) {
  if (!(await clickText("控制参数"))) die("没有「控制参数」那一栏:先 go 借一台");
  await sleep(300);
  await clickText("Shell脚本");
  await sleep(300);
  const ok = await inFrame(`const w = d.defaultView; const i = [...d.querySelectorAll("textarea")].find((e) => vis(e) && /shell/i.test(e.placeholder)); if (!i) return false;
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set.call(i, ${q(cmd)}); i.dispatchEvent(new w.Event("input", { bubbles: true })); return true;`);
  if (!ok) die("没有 shell 输入框");
  await sleep(200);
  await clickText("执行", "button, .ues_btn, span");
  await sleep(ms);
  return inFrame(`const t = d.body.innerText; return t.slice(t.lastIndexOf("执行命令")).split("\\n").slice(2).join("\\n").trim();`);
}

const cmds = {
  async go(model, os) {
    if (await dialog()) { await clickText("确定", "button"); await sleep(800); }
    await clickText("机型选择");
    await sleep(1500);
    await inFrame(`for (const t of ["空闲", "优惠机型"]) { const l = [...d.querySelectorAll("label")].find((e) => e.textContent.trim() === t); if (l && !l.className.includes("is-checked")) l.click(); }`);
    await sleep(1000);
    await inFrame(`const w = d.defaultView; const i = [...d.querySelectorAll("input")].find((e) => /关键字/.test(e.placeholder)); Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(i, ${q(model)}); i.dispatchEvent(new w.Event("input", { bubbles: true })); for (const t of ["keydown", "keypress", "keyup"]) i.dispatchEvent(new w.KeyboardEvent(t, { key: "Enter", keyCode: 13, which: 13, bubbles: true }));`);
    await sleep(2500);
    const card = await inFrame(`const c = [...d.querySelectorAll(".device_card")].find((e) => e.innerText.includes(${q(os)})); if (!c) return null; c.scrollIntoView({ block: "center" }); const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, t: c.innerText.replace(/\\s+/g, " ") };`);
    if (!card) die(`没有空闲的这一台:${model} / ${os}`);
    console.log(`借:${card.t}`);
    // 「开始测试」要鼠标真停在卡片上才出来。
    await mouse("mouseMoved", await toPage(card.x - 40, card.y - 20));
    await sleep(150);
    await mouse("mouseMoved", await toPage(card.x, card.y));
    await sleep(900);
    const b = await inFrame(`const e = [...d.querySelectorAll(".startTest")].find(vis); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`);
    if (!b) die("卡片上没有「开始测试」");
    await clickAt(await toPage(b.x, b.y));
    const ask = await until("「开始测试」那一问", 8000, dialog);
    // ⛔ 只认「用免费时长」那一问:别的(要付钱 / 要勾协议)一律停下来给人看。
    if (!/优惠时长剩余/.test(ask)) die(`不是预期的那一问,停下:${ask}`);
    console.log(ask.match(/优惠时长剩余\S*/)[0]);
    await clickText("确定", "button");
    console.log(`画面 ${await until("画面", 60000, videoSize)}`);
    await sleep(1200);
    await inFrame(`const l = [...d.querySelectorAll("label")].find((e) => /下次不再提示/.test(e.textContent)); if (l) l.click();`);
  },
  async up(file) {
    await clickText("应用");
    await sleep(700);
    const r = await s.send("Runtime.evaluate", { expression: `${FRAME}.contentDocument.querySelector("input[type=file]")` });
    if (!r.result.objectId) die("没有上传框:先 go 借一台");
    await s.send("DOM.setFileInputFiles", { files: [file], objectId: r.result.objectId });
    await until("开始安装", 120000, async () => /正在安装/.test(await dialog()));
    await until("装完", 60000, async () => !(await dialog()));
    console.log("传好、装好了");
  },
  async install(version) {
    await clickText("应用");
    await sleep(900);
    const c = await inFrame(`const c = [...d.querySelectorAll(".app_card")].find((e) => e.innerText.includes("版本" + ${q(version)})); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width };`);
    if (!c) die(`「应用」栏里没有传过 ${version}`);
    // 装的那枚图标只在鼠标停在卡片上时有,在右上角、删除钮的左边。
    await mouse("mouseMoved", await toPage(c.x + 60, c.y + 60));
    await sleep(200);
    await mouse("mouseMoved", await toPage(c.x + 120, c.y + 90));
    await sleep(600);
    await clickAt(await toPage(c.x + c.w - 66, c.y + 27));
    await until("「确认安装」那一问", 6000, async () => /确认安装/.test(await dialog()));
    await clickText("确定", "button");
    await until("装完", 60000, async () => !(await dialog()));
    console.log(`装好了 ${version}`);
  },
  async tap(x, y) { await clickAt(await onScreen(Number(x), Number(y))); await sleep(900); },
  async swipe(...a) {
    const [x1, y1, x2, y2] = a.map(Number);
    const from = await onScreen(x1, y1);
    const to = await onScreen(x2, y2);
    await mouse("mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 14; i++) {
      await mouse("mouseMoved", { x: from.x + ((to.x - from.x) * i) / 14, y: from.y + ((to.y - from.y) * i) / 14 }, { button: "left", buttons: 1 });
      await sleep(16);
    }
    await mouse("mouseReleased", to, { button: "left", buttons: 0 });
    await sleep(900);
  },
  async wait(ms) { await sleep(Number(ms)); },
  async shot(file) {
    const b64 = await inFrame(`const v = d.querySelector("video"); if (!v || !v.videoWidth) return ""; const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0); return c.toDataURL("image/png").split(",")[1];`);
    if (!b64) die("没有画面:先 go 借一台");
    writeFileSync(file, Buffer.from(b64, "base64"));
  },
  async keys(text) {
    for (const c of text) {
      const code = c === " " ? 2050 : /[a-z]/.test(c) ? 2017 + c.charCodeAt(0) - 97 : /[0-9]/.test(c) ? 2000 + Number(c) : die(`keys 只会小写字母 / 数字 / 空格,打不了「${c}」`);
      await sh(`uitest uiInput keyEvent ${code}`, 600);
    }
  },
  async sh(cmd) { console.log(`$ ${cmd}\n${await sh(cmd, 2500)}`); },
  async log(file) {
    await sh("hilog -G 16M", 800);
    await sh(`aa force-stop ${APP}`, 900);
    await sh(`aa start -a EntryAbility -b ${APP}`, 3500);
    const pid = (await sh(`pidof ${APP}`, 900)).match(/\d+/)?.[0];
    if (!pid) die("起不来:pidof 问不到进程号");
    const out = await sh(`hilog -x -P ${pid}`, 4000);
    writeFileSync(file, out);
    console.log(`进程 ${pid},${out.split("\n").length} 行 → ${file}`);
  },
  async stop() {
    if (!(await clickText("停止测试", "button, .ues_btn, span, div"))) die("没有「停止测试」:这会儿没有占着机器");
    await sleep(1200);
    await clickText("确定", "button");
    await sleep(3000);
    console.log(((await inFrame(`return d.body.innerText;`)).match(/剩余优惠时长[^\n]*/) ?? ["还了"])[0]);
  },
};

const ARGC = { go: 2, up: 1, install: 1, tap: 2, swipe: 4, wait: 1, shot: 1, keys: 1, sh: 1, log: 1, stop: 0 };
const argv = process.argv.slice(2);
if (!argv.length) die(`要给动作:${Object.keys(ARGC).join(" / ")}`);
while (argv.length) {
  const c = argv.shift();
  if (!(c in ARGC)) die(`不认识「${c}」,只有:${Object.keys(ARGC).join(" / ")}`);
  const a = argv.splice(0, ARGC[c]);
  if (a.length < ARGC[c]) die(`${c} 要 ${ARGC[c]} 个参数`);
  await cmds[c](...a);
}
const left = await dialog();
if (left) console.log(`弹着:${left}`);
s.close();
