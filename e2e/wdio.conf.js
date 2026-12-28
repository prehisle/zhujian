import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { readFileSync, rmSync } from "node:fs";
import net from "node:net";
import {
  initProfileRoot,
  report as reportProfiles,
  sessionProfile,
  sessionProfileCount,
  snapshotSystemTemp,
  sweep as sweepProfiles,
} from "./webview2-profile.js";

// Real GUI e2e: WebdriverIO -> tauri-driver -> 平台原生 WebDriver -> the built app's
// WebView. Drives real clicks against real IPC against a throwaway SQLite DB.
//
// 平台(340 补齐 Linux):
//   Windows — msedgedriver -> WebView2。这是**生产端**,发版前的最终门禁走它。
//   Linux   — WebKitWebDriver -> WebKitGTK(系统包 `webkit2gtk-driver`)。⚠ 渲染引擎与
//             生产端**不是同一个**,故 Linux 绿只是有意义的证据、不能替代 Windows 那次;
//             它换来的是「没有 Windows 机器时也能验交互层」(CI 与容器里尤其值)。
//             无显示器时套 `xvfb-run -a npm run test:e2e`。
//
// Two modes:
//   default — release exe (self-contained, slow to build ~5min). Final gate.
//   fast    — YS_E2E_FAST=1: debug exe + vite dev server on :1420 (seconds to
//             iterate). Needs `npm run dev` (vite only) running in another shell.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const isWin = process.platform === "win32";
const isLinux = process.platform === "linux";
const fast = process.env.YS_E2E_FAST === "1";

const appBinary = resolve(
  root,
  `src-tauri/target/${fast ? "debug" : "release"}/app${isWin ? ".exe" : ""}`,
);
// tauri-driver 要的原生 driver 按平台换。**不给未知平台兜底**(设计铁律「绝不回退兜底」):
// macOS 的 WKWebView today 没有可用的 WebDriver,静默挑一个只会在半小时后以看不懂的
// 方式失败,不如当场说清楚。
const nativeDriver = isWin
  ? resolve(here, "drivers/msedgedriver.exe")
  : isLinux
    ? "/usr/bin/WebKitWebDriver"
    : null;
if (nativeDriver === null) {
  throw new Error(
    `e2e 不支持 ${process.platform}:Windows 走 msedgedriver(生产端)、Linux 走 WebKitWebDriver;` +
      `macOS 的 WKWebView 没有可用的 WebDriver,真机验收走 CDP 或手动`,
  );
}
// **Linux 上没有 release 形**(409 白烧一次 9 分钟才发现,411 补这道响亮拒):下面那行
// release 的 base 写死 `http://tauri.localhost`,而那是 **wry 在 Windows/Android 上的
// workaround URL**;Linux/WebKitGTK 的资产源是 `tauri://localhost`(tauri-2.11.2
// `src/manager/mod.rs:338` 原话)。现象是 36 支**全红在同一处**(`before all` 里 goShow 报
// `Could not parse script result`)——看着像整棵树塌了,其实一个产品缺陷都没有。
// ⛔ 不去「修通」它:Linux 本来就判不了发版(WebKitGTK 非生产渲染引擎,396 起口径没变),
// 修通零收益;**响亮拒**才是省下下一个人那 9 分钟的东西(设计铁律:绝不回退兜底)。
if (isLinux && !fast) {
  throw new Error(
    "这台是 Linux,跑不了 release 形的 e2e:release 的资产源在 Linux/WebKitGTK 是 " +
      "tauri://localhost,而本配置(与 wry 在 Windows/Android 的 workaround 一致)写的是 " +
      "http://tauri.localhost —— 硬跑会 36 支全红在 goShow,且与被测代码无关。" +
      "改用 fast 形:先另起一个终端跑 `npm run dev`(只起 vite),再 `YS_E2E_FAST=1 npm run test:e2e`。",
  );
}
const tauriDriverBin = resolve(homedir(), `.cargo/bin/tauri-driver${isWin ? ".exe" : ""}`);
// 115:全量可以分几片同时跑(`--shard=x/y`;每片各给一个 `TEMP`,库与浏览器目录就各是一份)⇒ 驱动端口要能错开。不设 = 4444。
// 配方在 dev-and-testing 的 e2e 那节。
const driverPort = Number(process.env.YS_E2E_PORT ?? 4444);
// A disposable DB so e2e never touches the real notebook (see YS_DB_PATH in lib.rs).
const testDb = resolve(tmpdir(), "ys-nb-e2e.sqlite3");
// 57: with YS_DB_PATH set the app writes window geometry to this separate state
// file (never the real .window-state.json) — wipe it so runs stay deterministic.
// 文件住在 Tauri 的 `app_config_dir`(lib.rs:2143 那段):Windows = %APPDATA%,
// Linux = $XDG_CONFIG_HOME 或 ~/.config。**别用 `resolve(process.env.APPDATA, …)` 一把梭**
// —— Linux 上那个变量是 undefined,resolve 当场抛 TypeError(340 之前踩的就是这个)。
const appConfigDir = isWin
  ? process.env.APPDATA
  : (process.env.XDG_CONFIG_HOME ?? resolve(homedir(), ".config"));
const e2eWindowState = resolve(
  appConfigDir,
  "app.zhujian.notebook/.window-state.e2e.json",
);

// Where the bundled frontend is served: release = Tauri's asset origin, fast =
// the vite dev server. Specs read this via process.env (set below); fail-fast if absent.
process.env.YS_E2E_BASE = fast ? "http://localhost:1420" : "http://tauri.localhost";

/** 本套件自己起的、还活着的 app(按环境里的库路径认,开发时另开着的那只不算)。 */
function ourApps() {
  const pids = spawnSync("pgrep", ["-f", appBinary], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  return pids.filter((pid) => {
    try {
      return readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`YS_DB_PATH=${testDb}`);
    } catch {
      return false; // 问到一半它退了
    }
  });
}

/** Linux:把上一支留下的 app 收掉、等它走干净。驱动收会话有两条路:多半是它亲手杀掉 app;偶尔 app 那头先说「自动化结束了」,它就当
 *  浏览器自己退了、撒手不管(WebKitGTK 2.50 `SessionHostGlib.cpp` 的 `connectionDidClose`)。留下的那只好好地转着,只是没人叫它退
 *  (2026-12-25 run 51900316311 的栈:主线程停在事件循环里),却占着库的写者锁,往后每一支都起不来。Windows 没有这回事。 */
async function reapApps() {
  for (let i = 0; isLinux; i++) {
    const pids = ourApps();
    if (pids.length === 0) return;
    if (i === 60) throw new Error(`上一支的 app 杀了半分钟还没走:${pids}`);
    spawnSync("kill", ["-9", ...pids]);
    await new Promise((r) => setTimeout(r, 500));
  }
}

let tauriDriver;
// launcher 侧的两笔账(worker 里这两个变量恒为初值,别在 worker 里读)。
let systemTempBefore = null;

function portOpen(port) {
  return new Promise((res) => {
    // host 'localhost' so we match vite whether it binds IPv4 (127.0.0.1) or IPv6 (::1).
    const sock = net.connect({ host: "localhost", port });
    sock.on("connect", () => {
      sock.destroy();
      res(true);
    });
    sock.on("error", () => res(false));
  });
}

export const config = {
  runner: "local",
  specs: [resolve(here, "specs/**/*.e2e.js")],
  maxInstances: 1,
  capabilities: [
    {
      "tauri:options": { application: appBinary },
      "wdio:enforceWebDriverClassic": true,
    },
  ],
  logLevel: "error",
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { ui: "bdd", timeout: 120000 },

  // 163/164 accounting: all 25 specs share one accumulating DB with no retry, so a
  // full run occasionally shows 1-2 false reds in non-board specs from cold-start
  // timeouts / environment jitter (they pass when run alone = a fresh session is all
  // it takes). Retry a failed spec FILE once in a fresh session. deferred:false =
  // retry immediately (closest to "green in isolation"; not pushed to the most-
  // accumulated tail). A genuinely broken spec still fails both attempts — only the
  // jitter is absorbed. The alternative root-cause fix (per-spec DB isolation) stays
  // noted in the log; not taken here to avoid a Windows file-lock race on the shared DB.
  specFileRetries: 1,
  specFileRetriesDeferred: false,

  // Talk directly to tauri-driver's WebDriver endpoint.
  hostname: "127.0.0.1",
  port: driverPort,
  path: "/",

  onPrepare: async () => {
    // Windows:给 msedgedriver 一个我们自己的 user data folder 根,并记下动手前
    // `C:\Windows\SystemTemp` 里已有哪些 `scoped_dir`(收尾时靠差集判「本轮有没有漏」)。
    // 理由与失效方式见 `e2e/webview2-profile.js` 头注。
    initProfileRoot();
    systemTempBefore = snapshotSystemTemp();
    rmSync(testDb, { force: true }); // fresh DB each run
    rmSync(e2eWindowState, { force: true });
    // 412:备份的三处路径**按库派生**(lib.rs setup 里那段:e2e 下绝不碰真实用户配置,
    // 也绝不用 `main_db.parent()` —— 那是 /tmp,多个测试库会共享同一个暂存区)。库既然
    // 每趟重来,它们也得一起重来:留着配置的话「首次仪式」那一格下一趟就没得测了。
    // 420:自动备份的设置与**本机产出账**也住这一族(`<db>.backup-auto.json`)。
    // 用户面 136:「导出为 Markdown」在 e2e 下落 `<db>.exports/`(同一族,按库派生)。
    for (const side of [".backup.json", ".backup-auto.json", ".backup-staging", ".backups", ".exports"]) {
      rmSync(`${testDb}${side}`, { force: true, recursive: true });
    }
    if (fast) {
      // Refresh the debug binary so it reflects the latest Rust (incremental, seconds).
      const cargo = resolve(homedir(), `.cargo/bin/cargo${isWin ? ".exe" : ""}`);
      const built = spawnSync(cargo, ["build"], {
        cwd: resolve(root, "src-tauri"),
        stdio: "inherit",
      });
      if (built.status !== 0) throw new Error("fast 模式:cargo build (debug) 失败");
      // The debug WebView loads from the vite dev server — it must already be up.
      if (!(await portOpen(1420))) {
        throw new Error(
          "fast 模式需要 vite 在 :1420 — 先在另一终端跑 `npm run dev`(只起 vite;别用 tauri dev,会抢全局热键)",
        );
      }
    }
  },
  beforeSession: async (_config, capabilities, _specs, cid) => {
    // Windows:每个会话各给一个 user data folder,免得 msedgedriver 自己去
    // `C:\Windows\SystemTemp` 建一个用完不删的(一个 spec 漏 20 MB)。
    // ⚠ 这里改的是 worker 自己那份 `caps`,`_initSession` 就在本钩子之后用它。
    const profile = sessionProfile(cid);
    if (profile) capabilities["tauri:options"].webviewOptions = { userDataFolder: profile };
    await reapApps();
    // 会话没起来时 wdio 不调 afterSession,驱动就一直占着口,往后每一支都连不上、各耗两分钟(2026-12-24 一趟 CI 因此跑满 90 分钟)。
    process.once("exit", () => tauriDriver?.kill());
    tauriDriver = spawn(tauriDriverBin, ["--port", String(driverPort), "--native-port", String(driverPort + 1), "--native-driver", nativeDriver], {
      // 394:整套 spec 的断言都是**中文串**(⋯ 菜单项、筛选 pill、空态文案),而 358 起
      // 语言「自动」档跟 `navigator.language` 走 —— Linux 上那是**进程 locale**。英文
      // locale 的机器上 app 渲染英文,断言一条都对不上:2026-08-16 在 en_US 的容器里
      // 实测 **32/36 红**,同一棵树换成 zh_CN 后 30 passed / 6 failed。故这里把语言钉死,
      // 别让「机器的 locale」变成判绿的隐藏入参(Windows 的 WebView2 语言由系统设置定,
      // 这两个变量它不看 = 生产端那条链一字不变)。
      // 450:**上面那条 locale 钉死自己带了一个副作用,而它一直被本机装的输入法遮着** ——
      // GTK 在 `GTK_IM_MODULE` 没设时**按 locale 自动挑输入法模块**,而 `immodules.cache` 里
      // `im-xim.so` 那条声明的正是 `"ko:ja:th:zh"` ⇒ 钉成 zh_CN 就等于顺手选了 **xim** 那条路。
      // XIM 会把合成出来的键事件按 keycode+state **重新翻译一遍**,而 WebKit 合成时没带 Shift
      // ⇒ **大写 ASCII 到了页面里全变小写**(`"UI 写下的第一句"` 收到 `"ui 写下的第一句"`)。
      // 本机看不见,是因为桌面环境给了 `GTK_IM_MODULE=fcitx` 把那个自动选择顶掉了;
      // 一到干净机器(CI 的 ubuntu-22.04 runner)当场四支红,而**每一支都长得像真缺陷**。
      // ⇒ 与 394 同一个道理:**别让「这台机器碰巧装了什么」变成判绿的隐藏入参**,显式钉死。
      // 阴性对照(450 本机实跑,三格):不设 ⇒ 红 / `=xim` ⇒ 红(= 自动选择那条路)/
      // `=gtk-im-context-simple` ⇒ 绿。⚠ Windows 的 WebView2 不读这个变量,那条链一字不变。
      env: {
        ...process.env,
        YS_DB_PATH: testDb,
        LANG: "zh_CN.UTF-8",
        LC_ALL: "zh_CN.UTF-8",
        GTK_IM_MODULE: "gtk-im-context-simple",
      },
      stdio: [null, process.stdout, process.stderr],
    });
    // Give tauri-driver + the native driver a moment to bind their ports.
    await new Promise((r) => setTimeout(r, 2500));
  },
  // 396:再焊掉一个隐藏入参 —— **上一次会话没记下的 compose 草稿**。
  // 草稿(文字 localStorage / 暂存图 IndexedDB,198+353+393)是**设备本地**的,住在 app 的
  // WebKit 存储里,而 `YS_DB_PATH` 只换掉 SQLite ⇒ 它跨 e2e 运行、跨手动开发会话一直留着。
  // 留着就会翻掉判绿:三个 compose 在挂载时「有草稿就把自己开出来」,而 `#add-task` /
  // 「记下灵感」是**开关**,于是 spec 里那句「点开 compose」反而把它关上 —— 现场是
  // `element ("#compose-input") still not displayed after 5000ms`。阳性/阴性对照(396 §二):
  // 板子桶里种一张暂存图 → board.e2e.js **8 failing**;删掉 → **15 passing 零重试**。
  // 394 记的那只 1/16 抖动就是它,不是时序。
  // ⚠ 代价说清楚:跑一次 e2e 会清掉**本机真实**的未记下草稿(与 SQLite 不同,这份没有影子
  // 目录可换)。可接受 —— 草稿的定位本就是「还没记下的临时暂存」(393 拍板同一取舍),
  // 而文档早已要求跑 e2e 前先退出生产朱简。
  before: async () => {
    // 读字之前先等它看得见(至多 2 秒):列表项、浮条进场是从 opacity:0 浮起来的,正好在头一帧去读,驱动答空串。各支 spec 里
    // 逐处绕过五回,Linux 换了画图路(#135)又红两例 ⇒ 收在这一处。真不可见的,等满了照旧读,该红还红。
    browser.overwriteCommand(
      "getText",
      async function (read) {
        await this.waitForDisplayed({ timeout: 2000 }).catch(() => {});
        return read();
      },
      true,
    );
    // 会话接上那一刻应用还在开窗,两样都得先等齐(#75,都在云端的英文 Windows 上红过):① 三只窗(捕获 / 主窗 / 看大图)都建出来 ——
    // 看大图那只最后才有,漏了它,它就一直是英文;② 每只窗真载入了应用的页 —— 空白页上碰 localStorage 当场抛,而 wdio 把钩子里抛的错
    // 记一笔就接着跑 ⇒ 语言没切、后面的中文断言红得莫名其妙。
    await browser.waitUntil(async () => (await browser.getWindowHandles()).length >= 3, {
      timeout: 20000,
      timeoutMsg: "e2e 开场:三只窗没建齐",
    });
    const back = await browser.getWindowHandle();
    for (const h of await browser.getWindowHandles()) {
      await browser.switchToWindow(h);
      await browser.waitUntil(
        () => browser.execute((base) => location.href.startsWith(base) && document.readyState === "complete", process.env.YS_E2E_BASE),
        { timeout: 20000, timeoutMsg: "e2e 开场:窗里一直没载入应用的页" },
      );
      // 115:394 那条「语言钉死在中文」的 Windows 半边。WebView2 的「自动」档跟 Windows **显示语言**走,上面 env 里那两个变量它不看
      // ⇒ 英文 Windows 上 app 渲染英文,中文断言一条都对不上(整套稳定红三十几支,此前只能整格跳过)。
      // 各窗记下「中文」再重载一次(= 设置里改语言那条路)。系统本来就是中文的机器一步不走。
      if ((await browser.execute(() => navigator.language)).toLowerCase().startsWith("zh")) continue;
      await browser.execute(() => {
        localStorage.setItem("zhujian.lang", "zh");
        window.__e2eBeforeLang = true; // 重载后就没了 = 看到的是新页,不是还没走掉的旧页
        location.reload();
      });
      await browser.waitUntil(
        () => browser.execute(() => !window.__e2eBeforeLang && document.readyState === "complete" && document.documentElement.lang === "zh"),
        { timeout: 20000, timeoutMsg: "e2e 开场把界面切到中文没成" },
      );
    }
    await browser.switchToWindow(back);
    await browser.execute(() => {
      // 603:名单里补上第四个键 `zhujian.capture-mods` —— 捕获窗的**修饰草稿**
      // (`main.ts` 的 `MODS_KEY`:`{mode, tags}`,它自己的头注就写着「与 compose-draft
      // 同体感」),396 立这份名单时漏了它。它只在「成功记下」那条路上被 `resetMods()` 清
      // ⇒ 一支 spec 亮了任务 chip 又没记下(`capture.e2e.js` 那例「面板开着时 Tab 仍只是
      // 执行命令」正是),`{"mode":"task"}` 就留给后面的 spec:那边往捕获窗按回车存出来的是
      // **任务**(`create_task`,进看板)而不是想法 ⇒ `list_ideas` 里找不到。
      // ⛔ **别拿「Windows 上没红过」当没漏的字据**:Windows 每支 spec 换一个新 WebView2
      // profile(`webview2-profile.js` 的 `isWin` 门)⇒ localStorage 跟着清,**这一类泄漏
      // 在那一端结构性地看不见**;Linux/WebKitGTK 全程共用一个 profile,泄漏不但跨 spec、
      // 还**跨整趟 run**(603 实测:上一趟留下的 mode=task 让下一趟 `capture.e2e.js`
      // 的第一例红在「回车后想法未进 Inbox」)。
      for (const k of [
        "zhujian.capture-draft",
        "zhujian.inbox-draft",
        "zhujian.board-draft",
        "zhujian.capture-mods",
        "zhujian.last-server", // 喂过「已连上」假状态的那几支(looks-909 E10 等)会让程序记住那台假服务器,下一趟创建账户页就多露一格地址
      ])
        localStorage.removeItem(k);
      // 截止提醒(39)预置「今天已处理」水位:profile 每支 spec 都是新的,不预置的话
      // 只要墙钟过了默认报点(09:00)、库里又留着别支 spec 的到期卡,每支开跑 10 秒后
      // 都会真弹一条系统通知(e2e 桌面攒一屏 toast)。它的判定与水位由 due-reminder
      // spec 用注入事件专门验,那支自己改写这个键。localToday 同款本地日拼法(勿 toISOString)。
      const d = new Date();
      const p = (n) => String(n).padStart(2, "0");
      localStorage.setItem(
        "zhujian.due-remind.last",
        `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
      );
    });
    // W4 161(D1):app 一起来壳就置一枚「光标进随记页记一笔框」的 take 旗(lib.rs `summon_notebook`,
    // 人手打开朱简那一下),第一只起来的 notebook 页取走它就把光标放进框里。这里先替 spec 取走 ——
    // 否则谁先取是竞速:spec 第一句 goNotebook 重载出来的那页赶在启动那页之前取到,光标就被塞进记一笔框,
    // 之后 `browser.keys` 的单键全打成了字(悬停卡片按 E / D 那一族)。那条行为本身在真实例上验。
    await browser.execute(() => window.__TAURI__.core.invoke("take_summon_focus"));
    // 清**内容**不删库:删库遇上另一窗还开着连接会走 `blocked`,那一路要么挂住要么静默跳过。
    await browser.executeAsync((done) => {
      const req = indexedDB.open("zhujian-compose-draft", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("images");
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("images", "readwrite");
        tx.objectStore("images").clear();
        tx.oncomplete = () => {
          db.close();
          done();
        };
        tx.onabort = () => {
          db.close();
          done();
        };
      };
      req.onerror = () => done();
      req.onblocked = () => done();
    });
  },

  afterSession: () => {
    tauriDriver?.kill();
  },

  // 收掉最后一支留下的 app(Linux);另两件只在 Windows 上有内容:删掉本轮那批 WebView2 profile,并把两个读数印出来
  // —— 「我们那个根收到几个」与「SystemTemp 又长了几个」。两个方向都印,是因为这条链有
  // 三节不在我们手里,而它失效的方式是**安静的绿**(见 `e2e/webview2-profile.js` 头注)。
  onComplete: async () => {
    await reapApps();
    const sessions = sessionProfileCount();
    reportProfiles(sessions, sweepProfiles(systemTempBefore));
  },
};
