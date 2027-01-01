// 扫码配对(125 起页面自己开相机 + `qr` 在本机认)的回归:认得出、说得清、**怎么收场相机都关着**。
//
// 相机换成一条假的:页内把 `getUserMedia` 接到一块画布上,画布上画的是**电脑端同一只画码库**(lean-qr)出的真码 ⇒
// 除了「镜头对焦」和「系统授权框」,其余每一步都是产品自己的代码。那两格要真手机:授权框与真画面在 #125 里逐条记过。
//
// 跑法(驱动形;要一只**没配过同步**的主空间,页面在随记面、没有开着的层):
//   node scripts/ui-shots-wide.mjs <目录> --only phone-360x800-ideas --keep     # 隔离实例,CDP :9245,⛔ 用完自己杀
//   CDP_PORT=9245 node scripts/cdp-acceptance-scan.mjs                          # 真机先 android-cdp.mjs forward,口 9222
// ⚠ 扫到真码那格会真的去加入,地址写的是本机一个没人听的口 ⇒ ⛔ 别改成官方服务器。
// 国内渠道多两格(⑪ ⑫,#130):要加入的账户不在默认那台上 ⇒ 先问一句。上面那条起法前面加 `ZJ_ANDROID_CHANNEL=cn`,或真机装 `--channel-cn --devtools` 的包;
//   哪条渠道由页面自己说(政策链接的域名),不用另给参数。阴性对照(2026-12-24):把国内那份的 `ASK_OTHER_SERVER` 改成 false ⇒ ⑪ ⑫ 红、⑩ 仍绿。
//
// 阴性对照(2026-12-23,热重载下改产品代码真跑过):去掉收场时关相机那句 ⇒ ②–⑩ 红;去掉「迟到的相机当场关」⇒ ⑤–⑩ 红
// (漏关的那条一直算在「还开着几条」里);去掉 visibilitychange 那句 ⇒ ④ 红;取景框去掉 50vh ⇒ ① 红;`popstate` 里不先问 `closeTopCover()` ⇒ ③ 红
// (后两刀层收不掉,下一格点不到钮就抛)。⚠ 原生入口那句 `closeTopCover()` 去掉**不红**:底下有「同步」页时它会落到 popstate 那条路上;
// 它单独管的是首启告知那一屏(还没有守门条目),归 cdp-acceptance-privacy-gate.mjs。
import { generate } from "lean-qr";
import { openSession, pageTarget, sleep, touchSwipe } from "./lib/cdp.mjs";

const DEAD_SERVER = "ws://127.0.0.1:9";
const PAIR = { zhujian: "pair", v: 1, server: DEAD_SERVER, code: "123456789-ABCD-EFGH" };
const matrix = (text) => {
  const q = generate(text);
  return Array.from({ length: q.size }, (_, y) => Array.from({ length: q.size }, (_, x) => (q.get(x, y) ? 1 : 0)).join(""));
};

const PORT = Number(process.env.CDP_PORT || 9222);
const s = await openSession((await pageTarget(PORT)).webSocketDebuggerUrl, { timeoutMs: 20000 });
const ev = (js) => s.evaluate(js);
const until = async (js, ms = 5000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(60)) if (await ev(js).catch(() => false)) return true;
  return false;
};
// 隔离实例是一只桌面窗:摆成手机竖放 + 触摸;真机就用它自己的
const upright = () => PORT === 9222 ? s.send("Emulation.clearDeviceMetricsOverride") : s.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
await upright();
if (PORT !== 9222) await s.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
/** 换到某个空间再重载(扫码这枚钮只在主空间有);返回起跑时在哪个。 */
const go = async (id) => {
  const was = await ev(`localStorage.getItem("zhujian.last-space")`);
  await ev(`(async () => { await window.__TAURI__.core.invoke("activate_space", { spaceId: ${JSON.stringify(id)} }); localStorage.setItem("zhujian.last-space", ${JSON.stringify(id)}); setTimeout(() => location.reload(), 0); })()`);
  await sleep(700);
  if (!(await until(`document.readyState === "complete" && document.getElementById("gate").hidden && document.body.dataset.view === "ideas"`, 15000))) throw new Error("重载后页面没就绪");
  await sleep(600);
  return was;
};
const tap = async (sel) => {
  const p = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return { x, y, hit: document.elementFromPoint(x, y) === e }; })()`);
  if (!p.hit) throw new Error(`手指点不到 ${sel}`);
  await touchSwipe(s, p.x, p.y, p.x, p.y, 1);
};

const steps = [];
const step = (name, ok, detail) => {
  steps.push({ name, ok: !!ok });
  console.error(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(detail ?? "")}`);
};

/** 此刻的样子:层开没开、几条相机流里还有几条开着、错误条写着什么。 */
const STATE = `(() => { const err = document.getElementById("error"); return {
  open: !document.getElementById("scan").hidden, scanning: document.body.classList.contains("scanning"),
  live: __cam.streams.filter((x) => x.getTracks().some((k) => k.readyState === "live")).length, opened: __cam.streams.length,
  wired: document.getElementById("scan-video").srcObject !== null, error: err.hidden ? "" : err.textContent.trim() }; })()`;
const closed = (st) => !st.open && !st.scanning && st.live === 0 && !st.wired;
/** 起一次扫码,`next` = 这次的相机怎么答(页内表达式)。先把错误条收掉,免得读到上一格的。 */
const scan = async (next) => {
  await ev(`(__cam.next = ${next}, document.getElementById("error").hidden = true)`);
  if (await ev(`!document.getElementById("sync-scan-btn").offsetParent`)) await tap("#sync-alt-pair"); // #165:扫码钮在「已经在别的设备上用了」里
  await tap("#sync-scan-btn");
};
const BLANK = `() => __cam.stream(null)`;
const SHOW = (text) => `() => __cam.stream(${JSON.stringify(matrix(text))})`;
const DENY = (name, msg) => `() => Promise.reject(new DOMException(${JSON.stringify(msg)}, ${JSON.stringify(name)}))`;

const home = await go("main");
/** 这份包是不是国内渠道:政策指向哪个站,由渠道接缝说。 */
const cn = await ev(`document.getElementById("policy-canonical").textContent.includes("zhujian.cool")`);
/** 国内渠道那条问话此刻的样子;`tried` = 有没有真去加入过(加入中钮会变灰改字,没人听的口几秒内必报错)。 */
const ASK = `(() => { const bar = document.getElementById("confirmbar"), err = document.getElementById("error"), b = document.getElementById("sync-join-btn"); return {
  up: !bar.hidden, text: document.getElementById("confirmbar-q").innerText.replace(/\\s+/g, " "), yes: document.getElementById("confirmbar-yes").textContent,
  tried: b.disabled || !err.hidden || !document.getElementById("join-progress").hidden || !document.getElementById("join-err").hidden }; })()`;
const askOk = (a) => a.up && !a.tried && a.text.includes("127.0.0.1:9") && !a.text.includes("ws://") && a.text.includes("可能在中国境外") && a.yes === "同意并加入";
try {
  // 假相机:竖着的 720×1280 画布,码歪 9 度、带一圈白边;一直在重画,否则 captureStream 不出新帧。
  await ev(`(() => {
    if (window.__cam) return;
    const real = navigator.mediaDevices.getUserMedia;
    window.__cam = { streams: [], asked: [], next: null, stream(rows) {
      const c = document.createElement("canvas"); c.width = 720; c.height = 1280; const g = c.getContext("2d"); let n = 0;
      const paint = () => {
        g.fillStyle = "#8a8f94"; g.fillRect(0, 0, 720, 1280);
        g.fillStyle = n++ % 2 ? "#8a8f95" : "#8a8f93"; g.fillRect(0, 0, 40, 40);
        if (!rows) return;
        const m = 9, w = (rows.length + 4) * m;
        g.save(); g.translate(360, 640); g.rotate(0.16); g.translate(-w / 2, -w / 2);
        g.fillStyle = "#fff"; g.fillRect(0, 0, w, w); g.fillStyle = "#000";
        rows.forEach((r, y) => [...r].forEach((b, x) => { if (b === "1") g.fillRect((x + 2) * m, (y + 2) * m, m, m); }));
        g.restore();
      };
      paint(); const s = c.captureStream(12); __cam.streams.push(s);
      const id = setInterval(() => { if (s.getTracks().every((k) => k.readyState === "ended")) clearInterval(id); else paint(); }, 80);
      return Promise.resolve(s);
    }, restore: () => { navigator.mediaDevices.getUserMedia = real; } };
    navigator.mediaDevices.getUserMedia = (c) => { __cam.asked.push(c); return __cam.next(); };
  })()`);
  if (await ev(`document.getElementById("sync").hidden`)) await tap("#sync-toggle");
  if (!(await until(`!!document.getElementById("sync-alt-pair").offsetParent`))) throw new Error("主空间已配过同步(或不在主空间),「已经在别的设备上用了」不在 —— 换一只干净的实例");
  await sleep(400);

  await scan(BLANK);
  await until(`document.getElementById("scan-video").videoWidth > 0`);
  let st = await ev(STATE);
  const view = await ev(`(() => { const v = document.getElementById("scan-video"), r = v.getBoundingClientRect(); return { w: v.videoWidth, h: v.videoHeight, paused: v.paused,
    full: r.width >= innerWidth && r.height >= innerHeight, top: document.getElementById("scan").contains(document.elementFromPoint(innerWidth / 2, innerHeight / 3)), ask: __cam.asked.at(-1) }; })()`);
  await s.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 360, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  const flat = await ev(`(() => { const box = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }; return { h: innerHeight, frame: box("#scan .scan-frame"), cancel: box("#scan-cancel") }; })()`);
  await upright();
  await sleep(500);
  step("① 点「扫码连接电脑」⇒ 画面铺满整屏、在播;要的是后置相机、没要麦克风;横过来框和钮也都在屏里",
    st.open && st.scanning && st.live === 1 && view.w === 720 && !view.paused && view.full && view.top && view.ask.video.facingMode === "environment" && !view.ask.audio
      && flat.h === 360 && flat.frame[0] >= 0 && flat.cancel[1] <= flat.h, { st, view, flat });

  await tap("#scan-cancel");
  st = await ev(STATE);
  step("② 「取消扫码」⇒ 层收、相机当场关、不报错", closed(st) && st.error === "", st);

  await scan(BLANK);
  await until(`document.getElementById("scan-video").videoWidth > 0`);
  const eaten = await ev(`window.__zhujianHandleBack()`);
  st = await ev(STATE);
  await scan(BLANK);
  await until(`document.getElementById("scan-video").videoWidth > 0`);
  await ev(`(history.back(), true)`); // 新的 WebView 自己先退一步历史、不问原生入口:走到页里就是这一形
  await sleep(300);
  const st2 = await ev(STATE);
  const pane = await ev(`!document.getElementById("sync").hidden`);
  step("③ 返回键(两条路都算)⇒ 同取消,底下的「同步」页还在", eaten === true && closed(st) && closed(st2) && pane && st2.error === "", { eaten, st, st2, pane });

  await scan(BLANK);
  await until(`document.getElementById("scan-video").videoWidth > 0`);
  await ev(`(Object.defineProperty(document, "hidden", { configurable: true, get: () => true }), document.dispatchEvent(new Event("visibilitychange")), delete document.hidden)`);
  await sleep(100);
  st = await ev(STATE);
  step("④ 切到别的应用 ⇒ 相机当场关、层收、不报错", closed(st) && st.error === "", st);

  // 授权框还弹着(getUserMedia 没答)就取消,接着又扫一次;这时第一次的相机才开出来
  await scan(`() => new Promise((r) => { __cam.late = r; })`);
  await tap("#scan-cancel");
  await scan(BLANK);
  await until(`document.getElementById("scan-video").videoWidth > 0`);
  await ev(`__cam.stream(null).then((x) => { __cam.lateStream = x; __cam.late(x); })`);
  await sleep(300);
  st = await ev(STATE);
  const late = await ev(`__cam.lateStream.getTracks().every((k) => k.readyState === "ended")`);
  step("⑤ 取消之后相机才开出来 ⇒ 那条当场关;后开的那次不受影响", late && st.open && st.live === 1 && st.error === "", { late, st });
  await tap("#scan-cancel");

  await scan(DENY("NotAllowedError", "Permission denied"));
  await until(`!document.getElementById("error").hidden`);
  st = await ev(STATE);
  step("⑥ 没给相机权限 ⇒ 说清怎么办、层收", closed(st) && /还不能用相机.*系统设置/.test(st.error), st);

  await scan(DENY("NotReadableError", "Could not start video source"));
  await until(`!document.getElementById("error").hidden`);
  st = await ev(STATE);
  step("⑦ 相机打不开 ⇒ 带系统原话、指到手动输入", closed(st) && /相机打不开\(Could not start video source\).*手动输入/.test(st.error), st);

  await scan(BLANK);
  await until(`document.getElementById("scan-video").videoWidth > 0`);
  await ev(`__cam.streams.at(-1).getVideoTracks()[0].dispatchEvent(new Event("ended"))`);
  await sleep(100);
  st = await ev(STATE);
  step("⑧ 扫到一半相机断了 ⇒ 说出来、层收", closed(st) && /相机打不开/.test(st.error), st);

  await scan(SHOW("https://example.com/not-ours"));
  await until(`!document.getElementById("error").hidden`);
  st = await ev(STATE);
  step("⑨ 扫到别人的码 ⇒ 说不是朱简的、层收", closed(st) && st.error.includes("不是朱简的配对二维码"), st);

  await scan(SHOW(JSON.stringify(PAIR)));
  await until(`document.getElementById("scan").hidden`);
  if (cn) {
    await until(`!document.getElementById("confirmbar").hidden`);
    const ask = await ev(ASK);
    if (ask.up) await tap("#confirmbar-no");
    await sleep(6000); // 真去加入的话,本机那个没人听的口这几秒里必已报错
    const after = await ev(ASK);
    step("⑪ 国内渠道:扫到的账户不在默认那台上 ⇒ 先写明是哪台、可能在境外;取消 ⇒ 什么都没发出去", askOk(ask) && !after.up && !after.tried, { ask, after });
    await scan(SHOW(JSON.stringify(PAIR)));
    await until(`document.getElementById("scan").hidden`);
    if (await until(`!document.getElementById("confirmbar").hidden`, 1500)) await tap("#confirmbar-yes");
  }
  const got = await ev(`({ server: document.getElementById("sync-server").value, code: document.getElementById("sync-code").value })`);
  await until(`!document.getElementById("error").hidden`, 15000);
  st = await ev(STATE);
  step(`⑩ 扫到配对码 ⇒ 地址与码一字不差填进去、${cn ? "点了同意就去加入" : "当场去加入"}(本机那个口没人听,所以报连不上)`, closed(st) && got.server === PAIR.server && got.code === PAIR.code && st.error !== "", { got, st });

  if (cn) {
    // 输码那条路,而且走的是「加入空间」那一处(与上面不是同一个函数)
    await ev(`(document.getElementById("error").hidden = true, document.getElementById("settings-spaces-btn").click())`);
    await until(`!!document.getElementById("join-alt-btn").offsetParent`);
    if (await ev(`document.getElementById("join-form").hidden`)) await ev(`document.getElementById("join-alt-btn").click()`);
    await ev(`(() => { document.querySelector('#join-server-pick [data-server=""]').click(); const s = document.getElementById("join-server"); s.value = ${JSON.stringify(PAIR.server)}; s.dispatchEvent(new Event("input")); document.getElementById("join-code").value = ${JSON.stringify(PAIR.code)}; document.getElementById("join-go").click(); })()`);
    await until(`!document.getElementById("confirmbar").hidden`);
    const ask = await ev(ASK);
    const eatenAsk = await ev(`window.__zhujianHandleBack()`);
    await sleep(6000);
    const after = await ev(ASK);
    step("⑫ 国内渠道:「加入空间」输码也先问;按返回键 ⇒ 收掉、什么都没发出去", askOk(ask) && eatenAsk === true && !after.up && !after.tried, { ask, eatenAsk, after });
  }
} finally {
  if (home && home !== "main") await go(home).catch(() => {});
  else await ev(`(window.__cam?.restore(), document.getElementById("error").hidden = true)`).catch(() => {});
  s.close();
}
const pass = steps.length === (cn ? 12 : 10) && steps.every((x) => x.ok); // 格数写死当自证:少跑一格不许算过
console.log(JSON.stringify({ pass, red: steps.filter((x) => !x.ok).map((x) => x.name) }));
process.exitCode = pass ? 0 : 1;
