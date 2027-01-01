// 手机 S 组(906,用户 2026-11-13 下午在日常手机上当面拍的三条)的真机回归网:
//   S1 筛选条一排(#161 换的:906 拍的是「标签行那枚摊开钮写字」,那一行连同那枚钮已撤)——「筛选」真点开层、返回键只收层、点一枚标签 = 收层 +
//      底下一行写着在筛它、真点「不筛了」清掉;随记面条上那排标签真点得中;几枚钮的触区。逐枚相同 / 多选 / 类型那些细处归 timeline-filter ⑪⑫;
//   S2 卡片「更多…」改成屏底菜单(一行一项、删除单独一段、没有「返回」钮);
//   S3 设置首页只留短的(外观 / 配色 / 界面字号 / 语言),其余各收成一行入口、点进去是单独一页;「反馈」那一行在页最上面(#154);
//   S4 任务卡左边那枚勾完成的圆圈撤了:正文左缘与随记卡同线,「完成」是操作面最前面那一枚(主色实底),已完成的卡正文前带次墨的 ✓。
// 驱动形(要真点、要真按返回键;CDP 摆前置、读状态、量几何)。
//
//   node scripts/android-cdp.mjs forward
//   node scripts/cdp-acceptance-picks-s.mjs                      # 打印 {pass, steps};设了 ANDROID_SERIAL 就只认那一台
//   node scripts/cdp-acceptance-picks-s.mjs --shots <目录>        # 关键几拍各截一张真屏
//   node scripts/cdp-acceptance-picks-s.mjs --ohos               # 鸿蒙真机(返回键走 hdc、截图走 CDP;通知与字号两行照安卓一样判)
//   node scripts/cdp-acceptance-picks-s.mjs --stand              # 宽屏截图台(ui-shots-wide --keep 的 :9245,按 360×800 摆;返回键走页内入口、
//                                                                #   不问前台)—— 只为写这支时快跑,⛔ 不算真机结论
//   PICKSS_KNIFE=bar node scripts/cdp-acceptance-picks-s.mjs      # 阴性对照(S1):页内注入 —— 条折成两排、两枚钮的 halo 抹掉、「不筛了」的点击吞掉
//     ⇒ 应当红:「条上恰一排」「「筛选」的触区」「「不筛了」的触区」「真点「不筛了」」;其余照绿。
//   PICKSS_KNIFE=more node scripts/cdp-acceptance-picks-s.mjs     # 阴性对照(S2):行高压到 30、删除那一段的间隔抹掉、菜单上的点击吞掉
//     ⇒ 应当红:「行高 ≥ 48」「删除单独一段」「选复制 = 收层 + 回执」「选历史进历史面」「删除一点即删」「撤回出确认条」;S1 / S3 照绿。
//   PICKSS_KNIFE=settings node scripts/cdp-acceptance-picks-s.mjs # 阴性对照(S3):入口行压到 30 高、「反馈」那一行藏掉、摘要抹掉、二级页的返回钮吞掉
//     ⇒ 应当红:「各收成一行入口,次序」「入口行高 ≥ 48」「反馈在页最上面」「摘要…」那几格、「页头返回回首页」
//       (连带它后面的「摘要跟着变」「备份那一页进得去」—— 刀把人留在了压缩大图那一页);其余照绿。
//
//   PICKSS_KNIFE=done node scripts/cdp-acceptance-picks-s.mjs     # 阴性对照(S4):「完成」钮藏掉、已完成卡的 ✓ 抹掉、卡片正文左边垫回 48
//     ⇒ 应当红:「正文左缘与随记卡同线」「操作面最前面是完成」「点完成写库」(连带回执 / 撤销)「已完成卡带 ✓」;S1–S3 照绿。
//
// 前置:devtools 包、app 在前台、首启告知已同意、界面语言中文、竖屏、没开任何面。
// ⚠ 从**刚拉起**的 app 上跑(`am force-stop` → monkey 拉起 → forward):前面别的资产若在开着面 / 层时重载过页面,那几枚守门条目就成了
//   「上一个文档」的会话历史,WebView 从此自己接返回键去后退(161 / W4 A13 那一形)⇒ 「再按一次 ⇒ 收操作面」那格假红(906 实撞:
//   连跑几支之后红、重新拉起就绿;页内插桩看得到两记返回都只有 popstate、原生入口一次没被问到)。
// 会写库:只写**默认空间**(main)—— 8 枚标签(各挂一张待办)+ 一张待办 + 两条随记(一条改过一次),名字 / 正文都带 `PICKSS` 记号;
//   收尾 archive → purge、标签 delete,并自证零残留。起跑时人在别的空间就切到 main 跑,跑完切回。
//   本机开关(压缩大图)用前读、用后还。
// 诚实边界:
//  ① 刀都是页内注入(CSS / 吞事件):证的是「判据真看几何与行为」,不是「删掉那几行源码会红」;后者 = 在 905 的包上跑这支(三段都红)。
//  ② S1 的触区是页内打点(elementFromPoint),手指真落在 halo 里那一下没单独点:真点的是钮心。
//  ③ S2「换卡 / 切空间 / 刷新清态 / 滚走 / 转屏时菜单跟着收」只靠代码构造(都走 cardpanel 的 setState → syncShell):层开着时遮罩压着
//     时间轴,真手点不出这几种,本支只验了「返回键」「点遮罩」「选一项」三条收层路。
//  ④ S3 的备份页只验到「进得去、那一节画出来了、摘要与状态对得上」;列表行(文件名收起)要挑过文件夹才有,这台没挑就记 SKIPPED。
//  ⑥ S4「纯分类看板 / 收容区里的卡不出『完成』」:手机端造不出看板(只做读侧),这台的默认空间里恰好有那样的卡才判,没有记 SKIPPED;
//     那半由 cdp-acceptance-multiboard.mjs ③ / ⑦ 守(要桌面先摆好看板)。
//  ⑤ 横放 / 平板 / 暗档 / 英文档的样子不在本支(截图在 .zjshots/906-fix/mob-s/;宽屏排法由 board-wide ⑥ 守)。
// @cdp-run driver
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync } from "node:fs";
import { openSession, pageTarget, sleep } from "./lib/cdp.mjs";
import { hdcArgs, hdcPath } from "./lib/hdc.mjs";

const execFileAsync = promisify(execFile);
const adb = (args) => execFileAsync("adb", args, { encoding: "utf8", maxBuffer: 1 << 24 });
// --ohos:鸿蒙真机上跑(9222 那条转发照 skill `zhujian-ohos-verify` 自己建)。设备侧只有两样要换:返回键走 hdc、截图走 CDP。
const OHOS = process.argv.includes("--ohos");
const STAND = process.argv.includes("--stand");
const shell = async (...a) => {
  if (!OHOS) return (await adb(["shell", ...a])).stdout.trim();
  if (a.join(" ") === "input keyevent 4") return (await execFileAsync(hdcPath(), hdcArgs(["shell", "uitest uiInput keyEvent Back"]), { encoding: "utf8" })).stdout.trim();
  throw new Error(`--ohos 下没有这条设备命令:${a.join(" ")}`);
};
const argv = process.argv.slice(2);
const SHOTS = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : null;
const KNIFE = process.env.PICKSS_KNIFE ?? null;
const M = "PICKSS";

const out = { pass: false, knife: KNIFE, steps: [] };
process.exitCode = 2; // 转发没建好时连接永不兑现、node 会一声不响地以 0 退出 ⇒ 先垫一个非零,跑完由末尾改写
const main = async () => {
  const step = (name, ok, detail = "") => {
    out.steps.push({ name, ok: ok === "skip" ? "SKIPPED" : !!ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
    console.error(`${ok === "skip" ? "SKIP" : ok ? "ok  " : "RED "} ${name}`);
    return !!ok;
  };
  const connect = async () => {
    const x = await openSession((await pageTarget(STAND ? 9245 : 9222)).webSocketDebuggerUrl, { timeoutMs: 30000 });
    if (STAND) {
      await x.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
      await x.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    }
    return x;
  };
  let s = await connect();
  const evalJs = async (expression) => {
    for (let i = 0; ; i++) {
      try {
        return await s.evaluate(expression);
      } catch (e) {
        if (i >= 2 || /页面内抛了/.test(String(e?.message))) throw e;
        await sleep(800);
        try {
          s.close();
        } catch {
          /* 旧连接已断 */
        }
        s = await connect();
      }
    }
  };
  const J = (v) => JSON.stringify(v);
  const until = async (expr, ms = 4000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await evalJs(expr).catch(() => false);
      if (v) return v;
      if (Date.now() - t0 > ms) return false;
      await sleep(120);
    }
  };
  const inv = (cmd, args = {}) => evalJs(`window.__TAURI_INTERNALS__.invoke(${J(cmd)}, Object.assign({spaceId: "main"}, ${J(args)}))`);
  const clearBar = () => evalJs(`(()=>{const e=document.getElementById("error");e.hidden=true;e.textContent="";e.classList.remove("retiring","with-act","notice","neutral");return 1})()`);
  const click = (sel) => evalJs(`(()=>{const e=document.querySelector(${J(sel)});if(!e)return false;e.click();return true})()`);
  const snap = async (name) => {
    if (!SHOTS) return;
    if (OHOS || STAND) {
      const r = await s.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(r.data, "base64"));
      return;
    }
    const { stdout } = await execFileAsync("adb", ["exec-out", "screencap", "-p"], { encoding: "buffer", maxBuffer: 1 << 26 });
    writeFileSync(`${SHOTS}/${name}.png`, stdout);
  };
  /** 真点一下(`Input.dispatchTouchEvent`,走原生输入管线)。`expr` = 页内取元素的表达式。坐标连读两拍相同才取(滚动 / 过场没停时量到的是半路)。
   *  `done` = 点完该成立的页内表达式:没成立就重取坐标再点一次,还不成立退到合成 click(538 那记偶发不落;落在第几次记在返回值里)。 */
  const tap = async (expr, done = null) => {
    const rect = `(()=>{const e=${expr};if(!e||e.getClientRects().length===0)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`;
    // 设置首页一屏放不下(#163 多了「配色」一行)⇒ 在屏外的先滚进来,不然点到的是底栏(picks-t 同一处)
    await evalJs(`(()=>{const e=${expr};if(!e||!e.closest("#settings-pane"))return 0;const r=e.getBoundingClientRect();if(r.top<60||r.bottom>innerHeight-90)e.scrollIntoView({block:"center"});return 1})()`);
    for (let n = 1; n <= 3; n++) {
      let p = await evalJs(rect);
      for (let i = 0; i < 6 && p; i++) {
        await sleep(90);
        const q = await evalJs(rect);
        if (q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) break;
        p = q;
      }
      if (!p) return 0;
      if (n < 3) {
        await s.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
        await sleep(40);
        await s.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else await evalJs(`(()=>{${expr}.click();return 1})()`);
      if (!done) return n;
      if (await until(done, 1500)) return n;
    }
    return 0;
  };
  const armKnife = async () => {
    if (!KNIFE) return;
    await evalJs(`(()=>{if(document.getElementById("pickss-knife"))return 1;const st=document.createElement("style");st.id="pickss-knife";const k=${J(KNIFE)};
      st.textContent=k==="bar"?".fbar{flex-wrap:wrap!important}.fbar>.fstages{flex:0 0 100%!important}#filterbar .fpill::after,.foff::after{display:none!important}"
        :k==="more"?".ms-item{min-height:30px!important}.ms-tail{margin-top:0!important}"
        :k==="done"?'#timeline .panel [data-pact="complete"]{display:none!important}.card.done .content::before{content:none!important}body[data-view="tasks"] #timeline .card .body{margin-left:48px!important}'
        :k==="settings"?".set-row{min-height:30px!important}.set-first{display:none!important}.set-sum{display:none!important}":"";
      document.head.append(st);
      if(k==="bar")document.addEventListener("click",e=>{if(e.target.closest&&e.target.closest("#filter-off"))e.stopImmediatePropagation()},true);
      if(k==="more")document.getElementById("more-list").addEventListener("click",e=>e.stopImmediatePropagation(),true);
      if(k==="settings")document.addEventListener("click",e=>{if(e.target.closest&&e.target.closest("[data-set-back]"))e.stopImmediatePropagation()},true);
      return 1})()`);
  };
  const reload = async (set = {}) => {
    await evalJs(`(()=>{const o=${J(set)};for(const k in o){if(o[k]===null)localStorage.removeItem(k);else localStorage.setItem(k,o[k])}location.reload();return 1})()`).catch(() => 1);
    await sleep(1500);
    await until(`document.readyState==="complete"&&!!document.getElementById("gate")&&document.getElementById("gate").hidden`, 15000);
    await sleep(1200);
    await armKnife();
  };
  const toSpace = async (id) => {
    await evalJs(`window.__TAURI_INTERNALS__.invoke("activate_space",{spaceId:${J(id)}}).then(()=>1)`);
    await reload({ "zhujian.last-space": id });
  };
  const mode = async (m) => {
    if (await evalJs(`document.body.classList.contains("pane-open")`)) {
      await click(`#bottombar [data-mode="ideas"]`);
      await until(`!document.body.classList.contains("pane-open")`, 3000);
    }
    if (!(await evalJs(`document.querySelector('#bottombar [data-mode="${m}"]').classList.contains("active")`))) {
      await click(`#bottombar [data-mode="${m}"]`);
      await until(`document.querySelector('#bottombar [data-mode="${m}"]').classList.contains("active")`, 3000);
      await sleep(300);
    }
  };
  const foreground = async () => OHOS || STAND || /app\.zhujian\.notebook/.test(await shell("dumpsys", "window", "|", "grep", "mCurrentFocus"));
  const back = async () => {
    if (STAND) await evalJs(`window.__zhujianHandleBack()`);
    else await shell("input", "keyevent", "4");
    await sleep(700);
  };

  const spaces = await evalJs(`window.__TAURI_INTERNALS__.invoke("list_spaces")`);
  const startSpace = spaces.find((x) => x.current)?.id;
  const made = [];
  const topics = [];
  let compress0 = null;
  try {
    if (!step("前置:界面语言是中文", (await evalJs(`document.documentElement.lang`)) === "zh")) return;
    if (!step("前置:竖屏", await evalJs(`innerWidth < innerHeight`))) return;
    if (startSpace !== "main") await toSpace("main");
    // 播种(页内直调写库后时间轴是旧快照 ⇒ 重载):8 枚标签各挂一张待办、第 8 枚另挂一条随记、一张没改过的待办、一条改过一次的随记。
    for (let i = 1; i <= 8; i++) {
      const tid = await inv("create_topic", { title: `${M}签${i}` });
      topics.push(tid);
      made.push(await inv("create_task", { title: `${M}-挂签待办${i}`, dueOn: null, priority: null, topicId: tid }));
    }
    const tagged = await inv("capture_idea", { content: `${M}-挂签随记` });
    await inv("file_note_to_topic", { id: tagged, topicId: topics[7], newTitle: null });
    made.push(tagged);
    const taskId = await inv("create_task", { title: `${M}-菜单待办`, dueOn: null, priority: null, topicId: null });
    const noteId = await inv("capture_idea", { content: `${M}-菜单随记 初版` });
    await inv("edit_note", { id: noteId, content: `${M}-菜单随记 改过` });
    const delId = await inv("capture_idea", { content: `${M}-删我` });
    made.push(taskId, noteId, delId);
    await reload();
    await clearBar();

    // ── S1 筛选条一排 ──────────────────────────────────────────────────────────
    await mode("tasks");
    // 触区照手指判:打点(elementFromPoint)落在这枚钮自己身上才算;上下各探到 halo 里 1px 处
    const BAR = `(()=>{const R=e=>{const b=e.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom,w:b.width,h:b.height}};
      const E=id=>document.getElementById(id);const vis=e=>!!e&&e.getClientRects().length>0;
      const own=(el,x,y)=>{const e=document.elementFromPoint(x,y);return !!e&&(e===el||el.contains(e))};
      const hits=(el,up,down)=>{if(!vis(el))return [];const r=R(el),cx=r.l+r.w/2,cy=r.t+r.h/2;return [own(el,cx,cy),own(el,r.l+2,cy),own(el,r.r-2,cy),own(el,cx,r.t-up),own(el,cx,r.b+down)]};
      const fb=E("filterbar"),open=E("filter-open"),off=E("filter-off"),sh=E("filter-sheet"),qk=E("filter-quick");
      const mids=[E("filter-board"),...E("filter-stages").children,...qk.children,open].filter(vis).map(e=>{const r=R(e);return (r.t+r.b)/2});
      const mine=[...E("filter-topics").querySelectorAll(":scope > .fpill")].filter(p=>vis(p)&&p.textContent.includes(${J(M)}));const s=R(sh),q=R(qk);
      const on=qk.querySelector(".fpill.active[data-topic-id]");
      return {n:mids.length,spread:mids.length?Math.max(...mids)-Math.min(...mids):null,h:R(fb).h,right:R(fb).r-R(open).r,red:open.classList.contains("active"),
        openW:R(open).w,openH:R(open).h,openHits:hits(open,5,5),sheet:sh.classList.contains("open"),scrim:!E("filter-scrim").hidden,mine:mine.length,
        inSheet:mine.every(p=>{const r=R(p);return r.l>=s.l-1&&r.r<=s.r+1&&r.r<=innerWidth}),now:E("filter-now").hidden?null:E("filter-sum").textContent,
        offH:vis(off)?R(off).h:0,offHits:hits(off,0,17),quick:on?{text:on.textContent,inRow:R(on).l>=q.l-1&&R(on).r<=q.r+1}:null}})()`;
    const inSheet = (name) => `[...document.querySelectorAll("#filter-topics .fpill")].find(p=>p.textContent.includes(${J(name)}))`;
    const sheetUp = `document.getElementById("filter-sheet").classList.contains("open")`;
    const openFilter = async () => {
      const n = await tap(`document.getElementById("filter-open")`, sheetUp);
      await sleep(550); // 过场 0.22 s + 遮罩那记漏点的抑制窗 450 ms
      return n;
    };
    {
      if (OHOS) await sleep(1200); // 5.0 的系统滚动条刚露脸那不到一秒盖着右边 30 像素、整屏高,打点落在它上面
      const a = await evalJs(BAR);
      step("S1 条上恰一排:几样中线对齐、整条高 ≤ 50、「筛选」贴右端", a.n >= 3 && a.spread <= 1.5 && a.h <= 50 && Math.abs(a.right) <= 1.5, a);
      // halo 上下各 7 从边框里沿算 ⇒ 探出边框 6;两头各打 5(6 正好在边上)
      step("S1 「筛选」的触区:宽 ≥ 44、高(钮 + 上下 halo)≥ 42,打点命中(五点)", a.openW >= 44 && a.openH + 12 >= 42 && a.openHits.length === 5 && a.openHits.every(Boolean), { w: a.openW, h: a.openH, hits: a.openHits });
      await snap("S1-bar");
      const n = await openFilter();
      const b = await evalJs(BAR);
      step("S1 真点「筛选」⇒ 屏底升起筛选层,播种的 8 枚标签都在里头、左右都没被裁", n > 0 && b.sheet && b.scrim && b.mine === 8 && b.inSheet, { tapTry: n, ...b });
      await snap("S1-sheet");
      await back();
      const c = await evalJs(BAR);
      step("S1 真按返回键 ⇒ 只收这一层,还在看板那一面,app 还在前台", !c.sheet && !c.scrim && (await evalJs(`document.body.dataset.view==="tasks"&&!document.body.classList.contains("pane-open")`)) && (await foreground()), c);
      await openFilter();
      await evalJs(`(()=>{${inSheet(`${M}签7`)}.scrollIntoView({block:"center"});return 1})()`);
      const n7 = await tap(inSheet(`${M}签7`), `!${sheetUp}`);
      await sleep(350);
      const d = await evalJs(BAR);
      step("S1 层里真点一枚标签 ⇒ 收层、「筛选」变红、底下一行写着在筛它", n7 > 0 && !d.sheet && d.red && d.now === `筛出 1 条 · 标签「${M}签7」`, { tapTry: n7, ...d });
      step("S1 「不筛了」的触区:字高 + 往下探 17 还是它(≥ 34)", d.offHits.length === 5 && d.offHits.every(Boolean) && d.offH + 17 >= 34, { h: d.offH, hits: d.offHits });
      await snap("S1-filtering");
      const n0 = await tap(`document.getElementById("filter-off")`, `document.getElementById("filter-now").hidden`);
      const e = await evalJs(BAR);
      step("S1 真点「不筛了」⇒ 那一行没了、「筛选」不红", n0 > 0 && e.now === null && !e.red, { tapTry: n0, ...e });
      // 随记面:条上中间那截就是标签
      await mode("ideas");
      const pill = `[...document.querySelectorAll("#filter-quick .fpill")].find(p=>p.textContent.includes(${J(`${M}签8`)}))`;
      if (!step("S1 随记面:条上那排里有挂着的那枚标签", await evalJs(`!!${pill}`))) throw new Error("随记面条上没有播种的那枚标签");
      await evalJs(`(()=>{const r=document.getElementById("filter-quick"),p=${pill};r.scrollLeft+=p.getBoundingClientRect().left-r.getBoundingClientRect().left-40;return 1})()`);
      const n8 = await tap(pill, `!document.getElementById("filter-now").hidden`);
      await sleep(350);
      const g = await evalJs(BAR);
      step("S1 …真点它 ⇒ 筛上了,那枚亮着、整枚露在条上", n8 > 0 && g.red && g.now === `筛出 1 条 · 标签「${M}签8」` && !!g.quick && g.quick.text.includes(`${M}签8`) && g.quick.inRow, { tapTry: n8, ...g });
      await tap(`document.getElementById("filter-off")`, `document.getElementById("filter-now").hidden`);
      if (await evalJs(`!document.getElementById("filter-now").hidden`)) await reload(); // 刀下清不掉 ⇒ 重载(筛选只在内存里),别连累后面几节
    }

    // ── S2 「更多…」屏底菜单 ───────────────────────────────────────────────────
    const SHEET = `(()=>{const R=e=>{const b=e.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom,w:b.width,h:b.height}};
      const sh=document.getElementById("more-sheet"),items=[...document.querySelectorAll("#more-list .ms-item")];const p=document.querySelector("#timeline .panel");
      const probe=document.createElement("span");probe.style.color="var(--bad-ink)";document.body.append(probe);const bad=getComputedStyle(probe).color;probe.remove();
      const tail=document.querySelector("#more-list .ms-tail");const lastMain=[...document.querySelectorAll("#more-list .ms-group:not(.ms-tail) .ms-item")].pop();
      return {open:sh.classList.contains("open"),scrim:!document.getElementById("more-scrim").hidden,labels:items.map(b=>b.textContent),
        minH:items.length?Math.min(...items.map(b=>R(b).h)):0,lefts:[...new Set(items.map(b=>Math.round(R(b).l)))],align:[...new Set(items.map(b=>getComputedStyle(b).textAlign))],
        lines:items.filter(b=>b.previousElementSibling).every(b=>parseFloat(getComputedStyle(b).borderTopWidth)>=0.5),
        tailLabels:tail?[...tail.querySelectorAll(".ms-item")].map(b=>b.textContent):[],tailGap:tail&&lastMain?R(tail.querySelector(".ms-item")).t-R(lastMain).b:0,
        warn:items.filter(b=>getComputedStyle(b).color===bad).map(b=>b.textContent),plain:items.filter(b=>getComputedStyle(b).color!==bad).length,
        sheet:R(sh),vh:innerHeight,panel:p?[...p.querySelectorAll("[data-pact]")].map(b=>b.dataset.pact):null,panelCard:p?p.closest("article.card").dataset.id:null}})()`;
    // #158:第 40 张以后、离屏幕远的只放着一张空占位 ⇒ 要看卡里头的东西,先滚过去、等它画出来。
    const DRAWN = (id, then = "true") => `(()=>{const c=document.querySelector('#timeline article.card[data-id="${id}"]');if(!c)return false;if(c.dataset.lazy!==undefined){c.scrollIntoView({block:"center"});return false}return ${then}})()`;
    const openPanel = async (id) => {
      await evalJs(`(()=>{document.querySelector('#timeline article.card[data-id="${id}"]').scrollIntoView({block:"center"});return 1})()`);
      await sleep(400);
      if (!(await evalJs(`document.querySelector('#timeline article.card[data-id="${id}"] .panel')!==null`)))
        await tap(`document.querySelector('#timeline article.card[data-id="${id}"] .content')`, `document.querySelector('#timeline article.card[data-id="${id}"] .panel')!==null`);
      return evalJs(`document.querySelector('#timeline article.card[data-id="${id}"] .panel')!==null`);
    };
    const openMore = async () => {
      const n = await tap(`document.querySelector('#timeline .panel [data-pact="more"]')`, `document.getElementById("more-sheet").classList.contains("open")`);
      await sleep(500); // 过场 0.22 s + 遮罩那记漏点的抑制窗 450 ms
      return n;
    };
    const closed = `!document.getElementById("more-sheet").classList.contains("open")&&document.getElementById("more-scrim").hidden`;
    const spaceN = spaces.length;
    {
      await mode("ideas");
      step("S2 前置:随记卡的操作面开了", await openPanel(noteId));
      const n = await openMore();
      const a = await evalJs(SHEET);
      step("S2 真点「更多…」⇒ 屏底升起菜单层、遮罩在", n > 0 && a.open && a.scrim, { tapTry: n, open: a.open });
      step("S2 卡片里的操作面原样是第一层(没有「返回」、没有删除)", !!a.panel && a.panel.join() === "edit,tags,promote,more" && a.panelCard === noteId, a.panel);
      const want = ["留言", "转成长文", "复制", "复制链接", "历史", ...(spaceN >= 2 ? ["移到别的空间"] : []), "删除"];
      const got = a.labels.filter((l) => l !== "放进看板"); // 看板那一枚按库里有几块放得进卡的看板出,不在本支的播种里
      step("S2 随记(改过)的菜单:项目与次序同原来那一面,没有「返回」", J(got) === J(want), { got: a.labels, want });
      step("S2 一行一项、左对齐、行高 ≥ 48、行间有细线", a.minH >= 48 && a.lefts.length === 1 && a.align.join() === "left" && a.lines, a);
      step("S2 「删除」在最底下单独一段(与上一项隔开 ≥ 8)、危险色的字;其余是墨色", J(a.tailLabels) === J(["删除"]) && a.tailGap >= 8 && a.warn.join() === "删除" && a.plain === a.labels.length - 1, a);
      step("S2 层贴着屏底、没顶出屏", Math.abs(a.sheet.b - a.vh) <= 1.5 && a.sheet.t >= 0, a.sheet);
      await snap("S2-sheet-note");
      // 返回键 = 收层,操作面还在;再按 = 收操作面;app 还在前台
      await back();
      step("S2 真按返回键 ⇒ 只收菜单层,操作面还开着,app 还在前台", (await evalJs(closed)) && (await evalJs(`document.querySelector("#timeline .panel")!==null`)) && (await foreground()));
      await back();
      step("S2 再按一次 ⇒ 收操作面,app 还在前台", (await evalJs(`document.querySelector("#timeline .panel")===null`)) && (await foreground()));
      // 点遮罩 = 收层、什么都不做
      await openPanel(noteId);
      await openMore();
      const sn = await tap(`document.getElementById("more-scrim")`, closed);
      step("S2 真点遮罩 ⇒ 收层,操作面还在,那条随记原样", sn > 0 && (await evalJs(`document.querySelector("#timeline .panel")!==null`)) && !!(await inv("list_timeline")).find((x) => x.id === noteId), { tapTry: sn });
      // 选「复制」= 先收层、再走原来那条路(回执)
      await clearBar();
      await openMore();
      await tap(`[...document.querySelectorAll("#more-list .ms-item")].find(b=>b.textContent==="复制")`, closed);
      const copied = await until(`(()=>{const e=document.getElementById("error");return !e.hidden&&e.textContent.includes("已复制这张卡的文字")})()`, 3000);
      step("S2 选「复制」⇒ 层收了、出回执「已复制这张卡的文字」、操作面原样留着", (await evalJs(closed)) && !!copied && (await evalJs(`document.querySelector('#timeline .panel [data-pact="more"]')!==null`)));
      await clearBar();
      // 选「历史」= 收层,历史在卡片里展开
      await openMore();
      await tap(`[...document.querySelectorAll("#more-list .ms-item")].find(b=>b.textContent==="历史")`, closed);
      const hist = await until(`document.querySelector("#timeline .panel [data-rev]")!==null&&document.querySelector('#timeline .panel [data-pact="back"]')!==null`, 4000);
      step("S2 选「历史」⇒ 层收了,历史照旧在卡片里展开(有版本行、有「返回」)", (await evalJs(closed)) && !!hist);
      await click(`#timeline .panel [data-pact="back"]`);
      await sleep(300);
      step("S2 历史面点「返回」⇒ 回到第一层", await evalJs(`document.querySelector('#timeline .panel [data-pact="more"]')!==null`));
      await back(); // 收操作面
      // 删除:单拍 + 撤销
      step("S2 前置:待删那条随记的操作面开了", await openPanel(delId));
      await openMore();
      await tap(`document.querySelector("#more-list .ms-tail .ms-item")`, closed);
      const gone = await until(`document.querySelector('#timeline article.card[data-id="${delId}"]')===null`, 4000);
      const bar = await evalJs(`(()=>{const e=document.getElementById("error");return {hidden:e.hidden,text:e.textContent,acts:[...e.querySelectorAll(".bar-act")].map(b=>b.textContent)}})()`);
      step("S2 选「删除」⇒ 一点即删(不再问)、回执「已移入回收站」带「撤销」", !!gone && !bar.hidden && bar.text.includes("已移入回收站") && bar.acts.includes("撤销"), bar);
      await evalJs(`(()=>{[...document.querySelectorAll("#error .bar-act")].find(b=>b.textContent==="撤销").click();return 1})()`).catch(() => 0);
      step("S2 点「撤销」⇒ 那条回来了", !!(await until(`document.querySelector('#timeline article.card[data-id="${delId}"]')!==null`, 5000)));
      await clearBar();
      // 任务卡:没改过 ⇒ 没有「历史」;落点列 ⇒ 有「撤回为随记」(能反悔 ⇒ 不是危险色,#163),选它出确认条(两拍照旧)
      await mode("tasks");
      step("S2 前置:待办卡的操作面开了", await openPanel(taskId));
      await openMore();
      const t = await evalJs(SHEET);
      // S4:有「完成」那一枚的待办,「留言」让进这张菜单的最上面(第一层四枚封顶)
      const wantT = ["留言", "复制", "复制链接", ...(spaceN >= 2 ? ["移到别的空间"] : []), "撤回为随记", "删除"];
      step("S2 待办(没改过、在落点列)的菜单:「留言」在最上面,没有「转成长文 / 历史 / 归档」,有「撤回为随记」", J(t.labels.filter((l) => l !== "移到看板")) === J(wantT), { got: t.labels, want: wantT });
      step("S2 只有「删除」是危险色的字(「撤回为随记」能反悔,和别的一样墨色)", J(t.warn) === J(["删除"]), t.warn);
      await snap("S2-sheet-task");
      await tap(`[...document.querySelectorAll("#more-list .ms-item")].find(b=>b.textContent==="撤回为随记")`, closed);
      const q = await until(`(()=>{const c=document.getElementById("confirmbar");return !c.hidden&&document.getElementById("confirmbar-q").textContent})()`, 3000);
      step("S2 选「撤回为随记」⇒ 层收了、出确认条(两拍照旧)", (await evalJs(closed)) && typeof q === "string" && q.includes("撤回为随记"), { q });
      await click("#confirmbar-no");
      await sleep(300);
      const still = (await inv("list_tasks")).some((x) => x.id === taskId);
      step("S2 确认条点「取消」⇒ 那张还是待办", still);
      await back(); // 收操作面
    }

    // ── S4 圆圈撤了、「完成」在操作面 ───────────────────────────────────────────
    {
      const LEFT = (id) => `(()=>{const c=document.querySelector('#timeline article.card[data-id="${id}"]');if(!c)return null;return {l:c.querySelector(".content").getBoundingClientRect().left-c.getBoundingClientRect().left,ticks:document.querySelectorAll("#timeline .tick").length}})()`;
      await mode("ideas");
      const nl = await evalJs(LEFT(noteId));
      await mode("tasks");
      const tl = await evalJs(LEFT(taskId));
      step("S4 任务卡上没有圆圈(.tick 一枚都没有)", !!tl && tl.ticks === 0, tl);
      step("S4 任务卡正文左缘与随记卡同一条线(离卡左边同样远)", !!nl && !!tl && Math.abs(nl.l - tl.l) <= 1, { note: nl, task: tl });
      step("S4 前置:待办卡的操作面开了", await openPanel(taskId));
      const P = `(()=>{const p=document.querySelector('#timeline article.card[data-id="${taskId}"] .panel');if(!p)return null;const bs=[...p.querySelectorAll(".acts button")];
        const probe=document.createElement("span");probe.style.cssText="color:var(--seal);background:var(--on-seal)";document.body.append(probe);const seal=getComputedStyle(probe).color,on=getComputedStyle(probe).backgroundColor;probe.remove();
        const c=bs[0]?getComputedStyle(bs[0]):null;const rb=bs[0]?bs[0].getBoundingClientRect():null;const hb=bs[0]?getComputedStyle(bs[0],"::before"):null;
        return {acts:bs.map(b=>b.dataset.pact),first:bs[0]?bs[0].textContent:null,filled:!!c&&c.backgroundColor===seal&&c.color===on,
          rows:new Set(bs.map(b=>Math.round(b.getBoundingClientRect().top))).size,zone:rb&&hb?bs[0].clientHeight-parseFloat(hb.top)-parseFloat(hb.bottom):0,
          zoneNext:bs[1]?bs[1].clientHeight-parseFloat(getComputedStyle(bs[1],"::before").top)-parseFloat(getComputedStyle(bs[1],"::before").bottom):0,
          shown:!!bs[0]&&bs[0].getClientRects().length>0,fits:bs.every(b=>b.getBoundingClientRect().right<=p.getBoundingClientRect().right+1)}})()`;
      const a = await evalJs(P);
      step("S4 操作面第一层最前面是「完成」(主色实底),整排:完成 / 编辑 / 标签 / 更多…,一排放得下", !!a && a.shown && a.first === "完成" && a.filled && J(a.acts) === J(["complete", "edit", "tags", "more"]) && a.rows === 1 && a.fits, a);
      // 这一排的触区 = 钮的内盒 + 上下各 5 的 halo(index.html `.panel .acts button::before`);这台标准字号下量到 43.3(整排如此,906 之前就是)
      // ⇒ 这里判的是「完成」与同排别的钮同一身触区、没被做小,不另立一个它够不着的数。
      step("S4 「完成」钮的触区与同排别的钮一样高(内盒 + 上下 halo;> 40)", !!a && a.zone > 40 && Math.abs(a.zone - a.zoneNext) < 0.5, a);
      await snap("S4-panel");
      const st0 = (await inv("list_tasks")).find((x) => x.id === taskId)?.status;
      await clearBar();
      const n = await tap(`document.querySelector('#timeline article.card[data-id="${taskId}"] .panel [data-pact="complete"]')`, DRAWN(taskId, `c.classList.contains("done")`));
      const row = (await inv("list_timeline")).find((x) => x.id === taskId);
      step("S4 真点「完成」⇒ 写进库(换到完成列、盖了完成时刻)", n > 0 && !!row && row.stage !== st0 && row.done_at !== null, { tapTry: n, st0, stage: row?.stage, done_at: row?.done_at });
      const bar = await until(`(()=>{const e=document.getElementById("error");return !e.hidden&&e.textContent.includes("已完成")?{acts:[...e.querySelectorAll(".bar-act")].map(b=>b.textContent)}:false})()`, 4000);
      step("S4 回执「已完成」带「撤销」,操作面跟着收了", !!bar && bar.acts.includes("撤销") && (await evalJs(`document.querySelector("#timeline .panel")===null`)), bar);
      const DONE = `(()=>{const c=document.querySelector('#timeline article.card[data-id="${taskId}"]');if(!c)return null;const cs=getComputedStyle(c.querySelector(".content"),"::before");
        const probe=document.createElement("span");probe.style.color="var(--ink-soft)";document.body.append(probe);const soft=getComputedStyle(probe).color;probe.remove();
        return {done:c.classList.contains("done"),mark:cs.content,softInk:cs.color===soft,tick:!!c.querySelector(".tick")}})()`;
      const dn = await evalJs(DONE);
      step("S4 已完成的卡:正文前带次墨的 ✓、没有圆圈", !!dn && dn.done && /✓/.test(dn.mark) && dn.softInk && !dn.tick, dn);
      await snap("S4-done");
      const undo = await evalJs(`(()=>{const b=[...document.querySelectorAll("#error .bar-act")].find(b=>b.textContent==="撤销");if(!b)return false;b.click();return true})()`);
      const backTo = await until(`window.__TAURI_INTERNALS__.invoke("list_tasks",{spaceId:"main"}).then(l=>(l.find(x=>x.id===${J(taskId)})||{}).status===${J(st0)})`, 5000);
      step("S4 点「撤销」⇒ 回到原来那一列", undo && !!backTo, { undo, st0 });
      await clearBar();
      // 已完成的卡的操作面(回执那 6 秒不等人 ⇒ 这一张直调命令再完成一次、重载后看)
      await inv("complete_task", { id: taskId });
      await reload();
      await mode("tasks");
      step("S4 前置:已完成那张的操作面开了", await openPanel(taskId));
      const d = await evalJs(P);
      step("S4 已完成的卡不出「完成」;留言回到第三枚;「列」那枚在(挪回去走它)", !!d && J(d.acts) === J(["edit", "tags", "comment", "more"]) && (await evalJs(`document.querySelector('#timeline article.card[data-id="${taskId}"] .panel [data-pact="status"]')!==null`)), d);
      await back(); // 收操作面
      // 纯分类看板(没有完成列)/ 收容区里的卡不出「完成」:这台的默认空间里有那样的卡才判
      const boards = await inv("list_boards").catch(() => []);
      const cols = await inv("list_board_columns").catch(() => []);
      const noDone = new Set(boards.filter((b) => b.done === null || b.done === undefined).map((b) => b.id));
      const plainCols = new Set(cols.filter((c) => noDone.has(c.board_id ?? c.boardId)).map((c) => c.id));
      const plain = (await inv("list_tasks")).find((x) => plainCols.has(x.status));
      if (!plain) step("S4 纯分类看板的卡不出「完成」(这台默认空间里没有没有完成列的看板上的卡 ⇒ 没得验;multiboard ③ 守)", "skip", { boards: boards.length, noDone: noDone.size });
      else {
        await evalJs(`(()=>{const b=document.querySelector('#filter-boards [data-board="${plain.board_id ?? ""}"]');if(b)b.click();return 1})()`);
        await sleep(500);
        if (await openPanel(plain.id)) step("S4 纯分类看板的卡不出「完成」", await evalJs(`document.querySelector('#timeline .panel [data-pact="complete"]')===null`));
        else step("S4 纯分类看板的卡不出「完成」(那张卡这会儿不在屏上,没验)", "skip");
        await back();
      }
    }

    // ── S3 设置首页瘦身 ────────────────────────────────────────────────────────
    {
      const HOME = `(()=>{const vis=e=>!!e&&e.getClientRects().length>0;const home=document.getElementById("settings-pane");
        const R=e=>{const b=e.getBoundingClientRect();return {t:b.top,b:b.bottom,h:b.height}};
        const rows=[...home.querySelectorAll(".set-row")].filter(vis);
        return {home:vis(home),y:Math.round(scrollY),h2:[...home.querySelectorAll("h2")].filter(vis).map(h=>h.textContent),
          rows:rows.map(r=>r.querySelector(".set-name").textContent),rowH:rows.length?Math.min(...rows.map(r=>R(r).h)):0,
          sums:Object.fromEntries(rows.map(r=>[r.querySelector(".set-name").textContent,(()=>{const x=r.querySelector(".set-sum");return x&&vis(x)?x.textContent:null})()])),
          feedback:(()=>{const r=rows[0],a=document.getElementById("theme-seg");return !!r&&r.dataset.setPage==="set-feedback"&&R(r).t>=0&&R(r).b<=innerHeight&&R(r).b<=R(a).t})(),
          heavy:["compress-seg","remind-seg","alias-input","backup-body","about","update-check"].filter(id=>vis(document.getElementById(id))),
          pages:[...document.querySelectorAll(".set-page")].filter(vis).map(p=>p.id),max:document.scrollingElement.scrollHeight-innerHeight}})()`;
      const openSettings = async () => {
        if (await evalJs(`document.body.classList.contains("pane-open")`)) {
          await click(`#bottombar [data-mode="ideas"]`);
          await until(`!document.body.classList.contains("pane-open")`, 3000);
        }
        await click("#settings-toggle");
        await until(`!document.getElementById("settings-pane").hidden`, 3000);
        await sleep(900); // 摘要里异步那几样(别名 / 备份 / 版本)
      };
      const enter = async (page, name) => {
        const n = await tap(`[...document.querySelectorAll("#settings-pane .set-row")].find(r=>r.querySelector(".set-name").textContent===${J(name)})`, `!document.getElementById(${J(page)}).hidden`);
        await sleep(500);
        return n;
      };
      await openSettings();
      const h = await evalJs(HOME);
      const wantH2 = ["设置", "外观", "配色", "界面字号", "语言"];
      const wantRows = ["反馈", "空间", "压缩大图", "截止提醒", "设备名", "备份", "关于", "诊断"];
      step("S3 首页只剩这几节:设置 / 外观 / 配色 / 界面字号 / 语言", J(h.h2) === J(wantH2), h.h2);
      step("S3 其余各收成一行入口,次序:反馈 / 空间 / 压缩大图 / 截止提醒 / 设备名 / 备份 / 关于 / 诊断", J(h.rows) === J(wantRows), h.rows);
      step("S3 入口行高 ≥ 48", h.rowH >= 48, { rowH: h.rowH });
      step("S3 「反馈」那一行在页最上面、不用划就看得见(⛔ 国内安卓商店的硬门槛)", h.feedback, h);
      step("S3 重的那几节不在首页上(压缩 / 提醒 / 别名 / 备份 / 关于 / 检查更新)", h.heavy.length === 0 && h.pages.length === 0, h);
      const ver = await evalJs(`window.__TAURI__.app.getVersion()`);
      const bst = await evalJs(`window.__TAURI_INTERNALS__.invoke("backup_status").catch(()=>null)`);
      step("S3 摘要:空间写个数、关于写版本号", h.sums["空间"] === `${spaceN} 个` && h.sums["关于"] === `v${ver}`, h.sums);
      step("S3 摘要:压缩大图是「开 / 关」", ["开", "关"].includes(h.sums["压缩大图"]), h.sums);
      step("S3 摘要:截止提醒是「每天 HH:MM」或「关着」", /^每天 \d\d:\d\d$/.test(h.sums["截止提醒"] ?? "") || h.sums["截止提醒"] === "关着", h.sums);
      step(
        "S3 摘要:备份没设置过写「还没设置」;设置过写「上次 MM-DD HH:MM」或不写(⛔ 不编)",
        bst && bst.configured === false && !bst.problem && !bst.blocked && !OHOS && !STAND ? h.sums["备份"] === "还没设置" : h.sums["备份"] === "" || /^上次 \d\d-\d\d \d\d:\d\d$/.test(h.sums["备份"] ?? ""),
        { sum: h.sums["备份"], bst },
      );
      await snap("S3-home");
      // 压缩大图:进二级页拨一下,回首页摘要跟着变;页头那枚「设置」回首页
      compress0 = h.sums["压缩大图"];
      step("S3 真点「压缩大图」⇒ 进它那一页(首页收起、从页顶开始)", (await enter("set-compress", "压缩大图")) > 0 && (await evalJs(`document.getElementById("settings-pane").hidden&&scrollY===0&&document.getElementById("compress-seg").getClientRects().length>0`)));
      const flip = compress0 === "开" ? "off" : "on";
      await click(`#compress-seg [data-compress="${flip}"]`);
      await snap("S3-compress");
      const bn = await tap(`document.querySelector("#set-compress [data-set-back]")`, `!document.getElementById("settings-pane").hidden`);
      await sleep(500);
      const h2 = await evalJs(HOME);
      step("S3 页头那枚「设置」⇒ 回首页", bn > 0 && h2.home && h2.pages.length === 0, { tapTry: bn, pages: h2.pages });
      step("S3 回首页后压缩大图的摘要跟着刚才那一拨变了", h2.sums["压缩大图"] === (flip === "on" ? "开" : "关"), h2.sums);
      await evalJs(`(()=>{document.querySelector('#compress-seg [data-compress="${compress0 === "开" ? "on" : "off"}"]').click();return 1})()`);
      compress0 = null;
      // 滚到底 → 进「关于」→ 返回键回首页、回到进去前的位置
      await evalJs(`(()=>{const se=document.scrollingElement;se.scrollTop=se.scrollHeight;return 1})()`);
      await sleep(400);
      const y0 = await evalJs(`Math.round(scrollY)`);
      if (y0 <= 20) step("S3 「回到进去前的滚动位置」:这台上设置首页一屏放得下、滚不动(空测,不判)", "skip", { y0, max: h.max });
      else {
        await enter("set-about", "关于");
        const ab = await evalJs(`({top:scrollY===0,kv:document.getElementById("about").textContent,home:!document.getElementById("settings-pane").hidden})`);
        step("S3 「关于」那一页:从页顶开始、版本号在", ab.top && ab.kv.includes(`v${ver}`) && !ab.home, ab);
        await snap("S3-about");
        await back();
        const r = await evalJs(HOME);
        step("S3 真按返回键 ⇒ 回设置首页、回到进去前的滚动位置,app 还在前台", r.home && Math.abs(r.y - y0) <= 2 && r.pages.length === 0 && (await foreground()), { y0, y: r.y });
        // 「关于」里那枚「反馈」链接:开反馈那一页;返回键回「关于」(从哪儿点进来就回哪儿)
        await enter("set-about", "关于");
        await click("#about-feedback-link");
        await sleep(500);
        const PAGE = `[...document.querySelectorAll(".set-page")].filter(p=>!p.hidden).map(p=>p.id).join()`;
        const fb = await evalJs(`(()=>{const vis=id=>document.getElementById(id).getClientRects().length>0;return {page:${PAGE},y:Math.round(scrollY),text:vis("fb-text"),mail:vis("feedback-mail")&&vis("feedback-copy"),send:document.getElementById("fb-send").disabled}})()`);
        step("S3 「关于」里点「反馈」⇒ 开那一页:从页顶开始,写字的框、邮箱、复制都在,没写字发不了", J(fb) === J({ page: "set-feedback", y: 0, text: true, mail: true, send: true }), fb);
        await snap("S3-feedback");
        await back();
        step("S3 反馈那一页按返回键 ⇒ 回「关于」", (await evalJs(PAGE)) === "set-about", await evalJs(PAGE));
        await back();
      }
      // 备份页进得去、那一节画出来了
      await enter("set-backup", "备份");
      const bk = await until(`(()=>{const b=document.getElementById("backup-body");return b.getClientRects().length>0&&b.textContent.trim()!==""&&!b.textContent.includes("读取中")?b.textContent.slice(0,40):false})()`, 6000);
      step("S3 「备份」那一页进得去、那一节画出来了", !!bk, { bk });
      const rows = await evalJs(`[...document.querySelectorAll("#backup-list .bkup-item")].map(r=>({file:r.querySelector(".bkup-item-file"),n:r.querySelector(".bkup-item-name").textContent})).map(x=>({n:x.n,fileShown:!!x.file&&!x.file.hidden}))`);
      if (rows.length === 0) step("S3 备份列表行:文件名平时收着(这台没挑文件夹 / 没有备份 ⇒ 没有行可验)", "skip");
      else step("S3 备份列表行:文件名平时收着", rows.every((x) => !x.fileShown), rows);
      await snap("S3-backup");
      await back();
      step("S3 备份页按返回键 ⇒ 回设置首页", await evalJs(`!document.getElementById("settings-pane").hidden`));
      // 903:设置再打开从最上面开始
      await evalJs(`(()=>{const se=document.scrollingElement;se.scrollTop=se.scrollHeight;return 1})()`);
      await sleep(300);
      await click("#settings-toggle"); // 收
      await sleep(400);
      await click("#settings-toggle"); // 再开
      await sleep(600);
      step("S3 设置收了再打开 ⇒ 从最上面开始(903 那条照旧)", await evalJs(`!document.getElementById("settings-pane").hidden&&scrollY===0`));
      await click("#settings-toggle");
      await sleep(400);
    }
  } catch (e) {
    step("没抛异常", false, String(e?.stack ?? e));
  } finally {
    try {
      await clearBar();
      await evalJs(`(()=>{const c=document.getElementById("confirmbar");if(!c.hidden)document.getElementById("confirmbar-no").click();return 1})()`).catch(() => 0);
      if (compress0 !== null) await evalJs(`(()=>{document.querySelector('#compress-seg [data-compress="${compress0 === "开" ? "on" : "off"}"]').click();return 1})()`).catch(() => 0);
      const tl = await inv("list_timeline");
      const ids = new Set([...made, ...tl.filter((d) => String(d.content).includes(M)).map((d) => d.id)]);
      for (const id of ids) {
        for (const c of ["archive_task", "purge_task", "archive_note", "purge_note"]) await inv(c, { id }).catch(() => null);
      }
      const all = await inv("list_topics_full").catch(() => []);
      for (const tp of all.filter((x) => String(x.title).includes(M))) await inv("delete_topic", { id: tp.id }).catch(() => null);
      const left = {
        timeline: (await inv("list_timeline")).filter((x) => String(x.content).includes(M)).length,
        trash: (await inv("list_trash")).filter((x) => String(x.content).includes(M)).length,
        topics: (await inv("list_topics_full")).filter((x) => String(x.title).includes(M)).length,
      };
      step("清场:时间轴 / 回收站 / 标签都没有种子", left.timeline + left.trash + left.topics === 0, left);
      if (startSpace && startSpace !== "main") await toSpace(startSpace);
      else {
        await evalJs(`(()=>{location.reload();return 1})()`).catch(() => 1);
        await sleep(2500);
      }
      step("收尾:回到起跑时的空间", !!(await until(`document.getElementById("gate").hidden`, 10000)));
    } catch (e) {
      step("收尾没抛异常", false, String(e?.stack ?? e));
    }
    try {
      s.close();
    } catch {
      /* 连接已断 */
    }
  }
};

main()
  .catch((e) => {
    out.steps.push({ name: "驱动没崩", ok: false, detail: String(e?.stack ?? e) });
  })
  .finally(() => {
    out.pass = out.steps.length > 0 && out.steps.every((x) => x.ok === true || x.ok === "SKIPPED");
    console.log(JSON.stringify(out, null, 2));
    process.exit(out.pass ? 0 : 1);
  });
