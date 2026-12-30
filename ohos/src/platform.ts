// **鸿蒙那一份平台接缝**(OH-d/D3)。与 `android/src/platform.ts` 同一个导出面 ——
// 那一份是真实现,这一份逐条写明「这一端没有这条路」。
//
// ⭐ **它是怎么被用上的**:`ohos/vite.config.ts` 里一个 resolve 插件,把从
// `android/src/**` 发出的 `./platform` 说明符改指到本文件。⇒ 产品前端那 8.5k 行 TS
// **一份源码两端共用**,零复制。
//
// ⛔ **这里的每一条都不许"看起来能用"**:返回 null 的两条是**真的没有待取的东西**
// (这一端根本没有系统分享 / 深链接那两条入口),不是"暂时取不到";
// `HAS_SAF_BRIDGE = false` 那一族会让对应那块 UI **整个不渲染**,而不是渲染出来点了报错。
// ⭐ 扫码是这一端**第一条真接上的桥**(658,Scan Kit),形见文末那一节;字号、通知是 #114 接上的。
//
// ⚠ 将来真给鸿蒙接上其中某一条时,**改的是这个文件**,不是去业务模块里加 if。

// ---- 原生窄桥:这一端有哪几条 ---------------------------------------------------------
//
// 三条窄桥长在安卓壳的 `MainActivity.kt` 上(`__zhujianSystemBars` / `__zhujianTextSize` /
// `__zhujianSaf`)。鸿蒙壳里前两条都有了(659 / #114;字号那条在壳的开场脚本里 —— 不碰 ArkWeb 自己的缩放,
// 把 `--fs-*` 那组令牌整组乘上倍数,见 `ohos/src-tauri/src/lib.rs::text_size`),`__zhujianSaf` 没有 ⇒ 下面那个 false
// **不是"还没接"的占位**,它就是这一端今天的事实;真接上时改的是这个文件。

/**
 * ⛔ 这一端没有 SAF(那是安卓的文档选择器,鸿蒙的对位物要另写一条 ArkTS 桥)。
 * ⇒ 备份那一节说的是「这一端还没有备份」,⛔ **不是**安卓那句「前端与壳版本不配」
 * (468 补记到的那格:说法错、虽然没骗人)。备份要在电脑版上做,同 backup-plan §17.2 那条边界。
 */
export const HAS_SAF_BRIDGE = false;

/**
 * 这一端交得出网址(W5 A54 起):共用前端调的 `@tauri-apps/plugin-opener` 的 `openUrl` 在这一端
 * **不是真插件** —— 真插件的 Rust 那半去调 `xdg-open`,鸿蒙上恒错(651 真机实撞 `os error 2`,
 * `.claude/rules/mobile.md` 平台事实②);`ohos/vite.config.ts` 的 opener 接缝把它换成
 * `ohos/src/opener.ts`,经壳里的 `__zhujianOpener` 桥拉起系统浏览器 / 邮件应用。
 * ⇒ 「关于」官网 / 源码 / 更新日志三行、长文里的链接、反馈那一页的邮箱与安卓一样是可点的链接。
 * ⚠ 那座桥没挂上时点了会响亮报错(`opener.ts`),不会「点了没反应」。
 */
export const HAS_BROWSER = true;

// ---- 系统通知(#114)---------------------------------------------------------------
//
// 截止提醒用。安卓走 `tauri-plugin-notification`,这一端三样都经壳里 `shell/NoticeBridge.ets` 那座桥。
// 形同外链那座(`opener.ts`):页面发号、发令,成败由壳 `runJavaScript` 回推。
// 点了那条通知 = 壳的 `EntryAbility.onNewWant` 发一枚 `zhujian-notif-tap`(与安卓同名)。

/** 与壳 `NoticeBridge.ets` 的 `NoticeOutcome` 逐字对应,改一边就改另一边。 */
type NoticeOutcome = { id: number; ok: boolean; value?: boolean; code?: number; message?: string };

/** 不许发通知的错误码:用户在系统那道框里点了「不允许」,或者点过以后再问(系统不再弹,直接答这个)。 */
const NOTICE_REFUSED = 1600004;

const asked = new Map<number, { resolve: (v: boolean) => void; reject: (e: Error) => void }>();
let nextNotice = 1;

function notice(say: (bridge: NonNullable<Window["__zhujianNotice"]>, id: number) => void): Promise<boolean> {
  const bridge = window.__zhujianNotice;
  // ⛔ 响亮:桥缺席 = 壳没接上(`ZhujianXComponent.bridges()` 没跑到),不是「这一端没有通知」。
  if (!bridge) return Promise.reject(new Error("壳没接上通知桥(window.__zhujianNotice 缺席)"));
  const id = nextNotice++;
  return new Promise<boolean>((resolve, reject) => {
    asked.set(id, { resolve, reject });
    say(bridge, id);
  });
}

window.__zhujianNoticeDone = (out) => {
  const p = asked.get(out.id);
  if (!p) return; // 不是本页发的号(页面重载过):没人等它
  asked.delete(out.id);
  if (out.ok) {
    p.resolve(out.value === true);
    return;
  }
  const err = new Error(`notification failed (${out.code ?? "?"}): ${out.message ?? ""}`);
  if (out.code === NOTICE_REFUSED) err.name = "NoticeRefused";
  p.reject(err);
};

/** 系统那道框弹过没有。鸿蒙自己分不出来:从没问过和点过「不允许」,它答的都是「不许」⇒ 弹过了自己记一笔。 */
const ASKED_KEY = "zhujian.notice-asked";

/** 要一次通知权限;许了答 true。没问过才弹系统那道框;点过「不允许」以后系统不再弹,恒答 false(那时只能去系统设置里开)。 */
export async function notifyPermissionOk(): Promise<boolean> {
  if ((await notifyPermissionGranted()) === true) return true;
  let ok = false;
  try {
    ok = await notice((b, id) => b.ask(id));
  } catch (e) {
    if (!(e instanceof Error && e.name === "NoticeRefused")) throw e;
  }
  localStorage.setItem(ASKED_KEY, "1");
  return ok;
}

/** 只问「现在许不许」,不弹框。三种答法同安卓那份:true 许、false 不许(再要也不弹框了)、null 还没问过。 */
export async function notifyPermissionGranted(): Promise<boolean | null> {
  if (await notice((b, id) => b.allowed(id))) return true;
  return localStorage.getItem(ASKED_KEY) === null ? null : false;
}

/** 发一条系统通知。新的顶掉旧的,通知栏里至多躺着一条。 */
export async function showNotification(title: string, body: string): Promise<void> {
  await notice((b, id) => b.show(id, title, body));
}

/**
 * 系统分享:**这一端没有这条入口**。
 *
 * 安卓那半是 MainActivity 接 `ACTION_SEND` 落一个文件、Rust 侧取走;鸿蒙要接的是
 * ability 的 `want`,那是 ArkTS 侧的活,今天不存在(OH-e)。⇒ 恒无待取。
 */
export function takeSharedText(): Promise<string | null> {
  return Promise.resolve(null);
}

/**
 * 深链接(`zhujian://`):**这一端没有这条入口**,同上(要在 `module.json5` 里声明
 * skill、再由 ability 的 `want` 送进来)。⇒ 恒无待取。
 */
export function takeDeepLink(): Promise<string | null> {
  return Promise.resolve(null);
}

// ---- 扫码配对:走华为 Scan Kit 的系统扫码页(658 起) ------------------------------
//
// 安卓那端是页面自己开相机认码(125);这一端走**另一座桥**,用系统自带的扫码页,本 app 不碰相机:
// 壳里 `shell/ScanBridge.ets` 经 `registerJavaScriptProxy` 挂成 `window.__zhujianScan`,
// 页面调 `start()` 发令、结果由壳 `runJavaScript` 回推到 `window.__zhujianScanDone`
// (ArkWeb 的异步接口拿不到返回值,只能这么来回)。扫到的文本喂给同一条 `parsePairQr` →
// 加入路,协议一个字不改。
//
// ⚠ 与安卓那条的三处形差,调用方(`sync.ts::startScan`)不用知道:
//   · 相机权限:Scan Kit 默认界面拿的是系统预授权,本 app 不申请;
//   · 取景框:系统扫码页整页盖上来,`#scan` 那层黑底取景框被盖在底下(不碍事,也不用摘);
//   · 取消:系统页自带返回,`cancelScan` 无事可做;用户按返回时 Scan Kit 以错误码回来,
//     这里把它翻成 `name = "ScanCancelled"` 的错,`startScan` 见到就静默收场。

/** 这一端有摄像头扫码(经 Scan Kit)。⚠ 构建期常数,不是运行期探测。 */
export const HAS_SCANNER = true;

/** 与壳 `ScanBridge.ets` 的 `ScanOutcome` 逐字对应,改一边就改另一边。 */
type ScanOutcome = { ok: boolean; text?: string; code?: number; message?: string };

declare global {
  interface Window {
    __zhujianScan?: { start(): void };
    __zhujianScanDone?: (out: ScanOutcome) => void;
    __zhujianNotice?: { allowed(id: number): void; ask(id: number): void; show(id: number, title: string, body: string): void };
    __zhujianNoticeDone?: (out: NoticeOutcome) => void;
  }
}

/** Scan Kit 报「用户退出扫码页」用的错误码(1000500002 "The user canceled the barcode scanning.",
 *  Mate 60 Pro 真机实测,见 progress-log 658;⚠ 网上两种说法 201 / 1300006 都不对,别照抄)。 */
const SCAN_CANCEL_CODES = new Set<number>([1000500002]);

/** 拉起系统扫码页,扫到一枚二维码就返回它的文本。 */
export function scanQrContent(): Promise<string> {
  const bridge = window.__zhujianScan;
  // ⛔ 响亮:桥缺席 = 壳没接上(`ZhujianXComponent.bridges()` 没跑到),不是"这一端没有扫码"。
  if (!bridge) return Promise.reject(new Error("壳没接上扫码桥(window.__zhujianScan 缺席)"));
  return new Promise<string>((resolve, reject) => {
    window.__zhujianScanDone = (out) => {
      window.__zhujianScanDone = undefined;
      if (out.ok && typeof out.text === "string") {
        resolve(out.text);
        return;
      }
      const err = new Error(`扫码失败(${out.code ?? "?"}):${out.message ?? ""}`);
      if (out.code !== undefined && SCAN_CANCEL_CODES.has(out.code)) err.name = "ScanCancelled";
      reject(err);
    };
    bridge.start();
  });
}

/** 系统扫码页自带返回,这一端没有可从页面取消的在飞扫码。 */
export function cancelScan(): void {}

// ---- 剪贴板写入(696)-------------------------------------------------------------
//
// 这一端走 `navigator.clipboard.writeText`,**真点的时候成**:5.0.0.112(内核 Chrome 114)与 7.0.0.130
// (Chrome 144)两台模拟器上真点「复制账户号」,粘出来一字不差(2026-12-25)。不是从点击里来的照样被拒
// (`Write permission denied.`)⇒ ⛔ 别从定时器里调它。
// 安卓那端改走插件是另一回事:那边带真手势也拒;那只插件的依赖又写死 `target_os = android|ios`,在这一端没试过能不能编。

/** 把文本写进系统剪贴板。写不成一律**抛**,调用方自己说人话(⛔ 别在这儿吞)。 */
export function writeClipboard(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}
