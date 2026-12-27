// **手机端的平台接缝**(OH-d/D3 立)。
//
// 两只手机壳(安卓 / 鸿蒙)**共用这一整棵前端源码树** —— 鸿蒙那边的 vite 直接 root 到
// `android/`,不复制一行(判据:8.5k 行 TS 抄两份,UI 每改一次要改两处,而仓里没有
// 任何一道门禁守得住这种规模的复制)。
//
// 绝大多数模块本来就是端无关的,少数带原生桥的也**天生降级**:
//   · `theme.ts` —— `window.__zhujianSystemBars?.setDark(…)`,桥不在就静默跳过。⭐ **它是这一栏里
//     唯一一个真站得住的**:明暗档本身由 CSS 生效(`<html data-theme>`)⇒ 用户选的那档**真的翻了**,
//     选中态没说谎;缺的只是「系统状态栏图标跟着翻」那一格(⚠ 鸿蒙上这格 659 起也有了:
//     `shell/SystemBars.ets` 挂成同名桥 `__zhujianSystemBars`,两端同形;657 那版只按系统档拧、
//     手动档与系统相反时不对,已销 —— 用户面 94);
//   · `saf.ts` —— `hasBridge()` 返 false,备份那一节显式降级(⭐ 说哪一句由 `HAS_SAF_BRIDGE` 定,见下);
//   · `images.ts` —— 走的是 WebView 自己的 `<input type=file>`,压根没有桥。
//
// ⛔ **`textsize.ts` 曾经也被算进"天生降级"那一栏,那是错的**(469 真机逮到,用户面 33):
// 那条桥缺席时,字号那四档**点了会高亮、屏幕上一个像素不动**,冷启后还高亮在你选的那档
// ⇒ **界面在说谎**。⇒ 它不能靠 `?.` 兜,得靠下面的 `HAS_TEXT_ZOOM` 在**构建期**把整节摘掉。
//
// **只有这两样不是** —— 它们是两条 `invoke`(Intent 薄桥的取走端),而这两条命令
// **只在安卓壳里存在**。在鸿蒙上调它们会被 `Command xxx not found` 拒掉,其中
// `take_shared_text` 那条的调用点还会 `showError(...)` ⇒ **每次启动弹一次错**。
// ⚠ 原来还有第三条 `check_update`(`android.json` 更新检查),668 起挪去了
// `channel.ts` —— 「有没有自升级」是渠道政策不是平台能力,见那边头注。
//
// ⛔ **刻意不用「运行期探一下是哪个端」那种写法** —— 那是静默兜底(铁律禁);
// ⛔ **也刻意不在鸿蒙壳里加三条恒返回 null 的假命令** —— 「不做」的意思是**入口不存在**,
//    不是"入口在、只是永远不说话"。
// ⇒ 用**构建期**替换:`ohos/vite.config.ts` 把 `./platform` 这个说明符换成
//    `ohos/src/platform.ts`(那一份逐条写明「这一端没有这条路」)。
//    ⭐ 加新的端专属 `invoke` 时,把它加到这个文件里,**别直接写在业务模块里**。
import { invoke } from "./ipc";
import { onAction, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { decodeQR } from "qr/decode.js";
import { t } from "./i18n";

// ---- 两条原生窄桥「这一端有没有」(471,用户面 33)-----------------------------------
//
// ⭐ 它们与 `HAS_SCANNER` 同族:**构建期常数,不是运行期探测**。为什么不直接问
// `window.__zhujianXxx` 在不在 —— 那答的是「今天挂上没有」,答不了「这一端**该不该**有」,
// 而这两件事的处置**正好相反**:该有却没有 = 构建坏了(要响亮),本来就没有 = 显式降级。

/**
 * 界面字号那四档(251)靠 WebView 的 textZoom,桥在安卓壳的 `MainActivity.kt`。
 *
 * ⛔ **false 时设置面里那一整节(标题 + 四档 + 说明)不渲染** —— 469 在鸿蒙真机上量到:
 * 桥不在时那四档**点了会高亮、整屏文字逐像素不变、冷启后还高亮着**,是「界面在说谎」。
 * ⇒ 同 `HAS_SCANNER` 的处置:入口**不存在**,而不是"入口在、只是永远不说话"。
 */
export const HAS_TEXT_ZOOM = true;

/**
 * 备份落点那条 SAF 桥(§17.5)在不在这一端。⚠ 与 `saf.hasBridge()` **不是一回事**,
 * 两个一起看才分得开备份那一节该说哪句话:
 *   · `HAS_SAF_BRIDGE=true` 而 `hasBridge()=false` ⇒ **该有却没挂上** = 前端与壳版本不配;
 *   · `HAS_SAF_BRIDGE=false` ⇒ **这一端本来就没有备份这条路**(鸿蒙),说的得是这句。
 */
export const HAS_SAF_BRIDGE = true;

// ---- 系统通知(用户面 39①,截止提醒的手机那半)------------------------------------
//
// 与上面两条同族:**构建期常数**。安卓这端挂的是 `tauri-plugin-notification`
// (壳里 `.plugin(tauri_plugin_notification::init())` + capability `notification:default`);
// 鸿蒙壳里没有这个插件 ⇒ 那一端设置面里「截止提醒」那一整节整个不渲染。
// ⛔ 别改成「留着开关、发不出去时静默」:那正是 469 逮到的「界面在说谎」(用户以为
//    每天会响,而它一声不响),铁律禁静默兜底。

/** 这一端有没有系统通知这条路。false ⇒ 设置面「截止提醒」那一节(标题 + 行 + 说明)整节摘掉。 */
export const HAS_NOTIFICATION = true;

/**
 * 这一端能不能把网址交给系统浏览器(`tauri-plugin-opener` 的 `openUrl`;capability 里
 * `opener:default` 那条)。true ⇒ 设置「关于」里官网 / 源码 / 更新日志三行是可点的链接;
 * false ⇒ 同三行只摆地址文字(用户自己抄),⛔ 别渲染成点了没反应的链接。
 */
export const HAS_BROWSER = true;

/**
 * 要一次通知权限;拿不到返回 false(调用方负责说人话)。
 *
 * ⚠ **安卓 13+ 的 `POST_NOTIFICATIONS` 是运行期权限**(桌面没有这一格)——插件把
 * `requestPermission()` 映到系统那道对话框上。⇒ 默认开着的提醒**第一次到点时**会弹一次
 * 授权框(而不是启动就弹),那是刻意的:启动就弹 = 用户还没见过这个功能就被要权限。
 * ⚠ 用户按「不允许」两次之后系统不再弹框、恒答 denied —— 那时只能去系统设置里开,
 * 设置面那句人话说的就是这件事。
 */
export async function notifyPermissionOk(): Promise<boolean> {
  if ((await notifyPermissionGranted()) === true) return true;
  return (await requestPermission()) === "granted";
}

/**
 * 只问「现在许不许」,⛔ 不弹授权框(122):设置面每次打开都要照实画那一行,不能每开一次就要一次权限。
 * true = 许;false = 不许,再要也不弹框了;null = 还没问过(或头一回没答应,还会再问一次)。
 *
 * ⛔ **别换成插件自己那个 `isPermissionGranted()`**:它只在页面载入时问过系统一次,之后一直答那个旧的。
 * 没许之后照红字去系统设置里打开、再回到朱简:红字还挂着;「试一条」按下去就再也不回来(已经许了还去要,
 * 插件的安卓那半不回话),到点的提醒跟着卡住,直到重开朱简(安卓 15)。反过来在系统设置里关掉了,它还答「许」(安卓 12)。
 */
export function notifyPermissionGranted(): Promise<boolean | null> {
  return invoke<boolean | null>("plugin:notification|is_permission_granted");
}

/**
 * 通知栏小图标 = `res/drawable/ic_stat_zhujian.xml`(只有那滴墨),`iconColor` = 应用图标那枚
 * 朱红(与 `values/ic_launcher_background.xml` 逐字同值),Android 12+ 拿它画小图标那枚圆形徽章
 * ⇒ 合起来正是应用图标「朱红底、白墨滴」的关系。⛔ **不给就落系统的 ⓘ**(`ic_dialog_info`),
 * 而那是**安静的**:名字打错 / drawable 没进包都只是回到 ⓘ,不报任何错。
 *
 * ⭐ **刻意逐条带,不走 `tauri.conf.json` 的 `plugins.notification`** —— 官方文档教的是后者,
 * 而 `tauri-plugin-notification` 2.4.0 的 `Builder::new("notification")` 泛型参数是 `()`,
 * 配置里一出现这个对象,`serde_json::from_value::<()>` 当场
 * `invalid type: map, expected unit` ⇒ **app 启动即崩**(实测,progress-log 同号条)。
 * ⛔ 别看见「配置里更该住这个」就搬回去。
 */
export async function showNotification(title: string, body: string): Promise<void> {
  wireNotificationTap();
  sendNotification({ title, body, icon: "ic_stat_zhujian", iconColor: "#B3402B" });
}

/**
 * 点通知(158 G3 / Q10):插件把那一下点击经 `onNewIntent` 报成 `actionPerformed` ⇒ 这里转成一枚
 * window 事件 `zhujian-notif-tap`,main.ts 接住了去看板筛到期(这一端只发截止提醒这一种通知)。
 * ⭐ **走 DOM 事件、不另开导出**:鸿蒙那份 `platform.ts` 没有通知这条路,也就永远不发这枚事件 ——
 *   多一个导出就得两份一起加,而那一端加的只会是一个空函数。
 * ⚠ 懒挂在第一次发通知时(不在模块求值期):启动早段的首个 invoke 可能被丢(main.ts 启动闸那段),
 *   而通知只在 app 开着时发 ⇒ 发之前挂上就接得住它的点击。冷启动(进程被杀后点旧通知)接不到,
 *   那时 app 按平常那样开在原页。
 */
let tapWired = false;
function wireNotificationTap(): void {
  if (tapWired) return;
  tapWired = true;
  void onAction(() => window.dispatchEvent(new Event("zhujian-notif-tap")));
}

/** 系统分享(ACTION_SEND)攒下的文本,取一条走一条;没有了返回 null。 */
export function takeSharedText(): Promise<string | null> {
  return invoke<string | null>("take_shared_text");
}

/** 深链接(ACTION_VIEW 的 `zhujian://`)攒下的 URI;没有返回 null。 */
export function takeDeepLink(): Promise<string | null> {
  return invoke<string | null>("take_deep_link");
}

// ---- 扫码配对(107;125 换掉了底下那只库)------------------------------------------------
//
// 页面自己开后置相机(`getUserMedia`),画面放进扫码层那枚 `<video>`,隔一会儿取一帧交给 `qr` 认 ——
// 零依赖、不联网的小库,画面一帧都不出这台手机。授权框由壳那边弹(wry 的
// `RustWebChromeClient.onPermissionRequest`),清单里的 CAMERA 是它的前提。
// ⛔ **别换回 `tauri-plugin-barcode-scanner`**:它底下是谷歌 ML Kit,扫一次码就往谷歌报设备型号、
// 安装标识和使用事件(125 真机实测),而我们对外写的是「没有第三方 SDK」。⛔ 也别改用网页自带的
// `BarcodeDetector`:安卓上它背后还是谷歌服务那一套。
//
// 鸿蒙那一端是另一条路(系统扫码页,见 `ohos/src/platform.ts`),协议一个字不改。
// `HAS_SCANNER` 为 false 时,两枚「扫码」按钮**整个不渲染**(⛔ 不是禁用、更不是点了报错:
// 那两种都是「入口在、但说了不算」)。今天两端都有,这条路留给将来没有扫码器的端。

/** 这一端有没有摄像头扫码。⚠ 它是**构建期常数**,不是运行期探测。 */
export const HAS_SCANNER = true;

/** 隔多久认一帧。认一帧几毫秒到几十毫秒、人对准要一两秒 ⇒ 每秒六七帧够用,主线程也空得出来。 */
const SCAN_EVERY_MS = 130;

/** 收掉在飞的那次扫码;没有在飞的是 null。 */
let endScan: (() => void) | null = null;

/** 一帧里有没有码。「没认出」是库拿一个普通 Error 说的(它的约定);TypeError / RangeError 是用错了,照抛。 */
function readQr(frame: ImageData): string | null {
  try {
    return decodeQR(frame);
  } catch (e) {
    if (e instanceof TypeError || e instanceof RangeError) throw e;
    return null;
  }
}

/**
 * 开相机扫一枚二维码,返回它的文本。⛔ 怎么收场都得关掉相机。
 * 抛的错分三种:没给相机权限 = 浏览器原样的 `NotAllowedError`;`cancelScan()` 或人离开了这个应用 =
 * `name = "ScanCancelled"`;相机本身不行(没有 / 被占着 / 中途断了)= 一句给人看的话。
 */
export function scanQrContent(): Promise<string> {
  endScan?.();
  const video = document.getElementById("scan-video") as HTMLVideoElement;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  return new Promise<string>((resolve, reject) => {
    let stream: MediaStream | null = null;
    let over = false;
    const finish = (settle: () => void) => {
      if (over) return;
      over = true;
      endScan = null;
      document.removeEventListener("visibilitychange", onHidden);
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      settle();
    };
    const cancel = () => finish(() => reject(Object.assign(new Error("scan cancelled"), { name: "ScanCancelled" })));
    const fail = (e: unknown) => {
      const err = e instanceof Error ? e : new Error(String(e));
      finish(() => reject(err.name === "NotAllowedError" ? err : new Error(t("sync.cameraFailed", { why: err.message }))));
    };
    const onHidden = () => {
      if (document.hidden) cancel();
    };
    endScan = cancel;
    void (async () => {
      const opened = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (over) {
        // 授权框还弹着、相机还没开出来时就按了取消 ⇒ 它这会儿才开,当场关上。
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = opened;
      opened.getVideoTracks()[0].addEventListener("ended", () => fail(new Error("camera ended")));
      document.addEventListener("visibilitychange", onHidden);
      // 拿到画面时页面可能正藏着:授权框刚收(马上就回来),或者人已经切走了 ⇒ 过两秒再看一眼。
      if (document.hidden) setTimeout(onHidden, 2000);
      video.srcObject = opened;
      await video.play();
      while (!over) {
        const { videoWidth: w, videoHeight: h } = video;
        const side = Math.min(w, h); // 只认画面正中那一方:取景框就在那儿
        if (side > 0) {
          if (canvas.width !== side) canvas.width = canvas.height = side;
          ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, side, side);
          const text = readQr(ctx.getImageData(0, 0, side, side));
          if (text !== null) return finish(() => resolve(text));
        }
        await new Promise((next) => setTimeout(next, SCAN_EVERY_MS));
      }
    })().catch(fail);
  });
}

/** 取消在飞的那次扫码:相机当场关,`scanQrContent` 抛 `ScanCancelled`。没有在飞的就什么都不做。 */
export function cancelScan(): void {
  endScan?.();
}

// ---- 剪贴板写入(696;判据被 696 补改口过一次,别只读上半)---------------------------
//
// ⭐ **这一格的判据是两台真机量出来的,而它们结论相反** —— `navigator.clipboard.writeText`
// 在安卓 WebView 上**随 WebView 版本而定**:
//   · **Chrome 110**(MuMu):逐字 `NotAllowedError: Write permission denied.`,
//     而且是在**带真实用户手势**下(`Input.dispatchTouchEvent` 真点,handler 里读到
//     `userActivation.isActive === true`)⇒ 那台上这条路根本不存在,换调用时机也绕不开;
//   · **Chrome 151**(用户那台 vivo 真机):**成功** —— 真手势 + 文档有焦点时回 `ok`,
//     且把它粘回输入框逐字核过(⛔ 没只信 API 的 resolve)。
//     ⚠ 没焦点时报的是另一句 `Document is not focused.` —— **两句错不是一回事**,
//     正是这个差别拦住了「110 上那条结论直接套到 151」。
// ⇒ ⛔ **别把它写成「安卓 WebView 都不行」**(696 一度就是这么写的,696 补当天改口);
//    分界点在 110 与 151 之间的哪一版,**没量过**。
// ⇒ 那为什么还要插件:它是**平台正确的那条路**,两台上都成;Web API 那条只在够新的 WebView 上成,
//    而 `minSdk=30` 的机器里旧 WebView 真实存在。
//
// ⚠ **这不是 696 引入的缺陷,是 696 照出来的**:配对码复制(`sync.ts`)与设备 ID 复制
// (`devices.ts`)历史上走的就是 Web API 那条 ⇒ **在旧 WebView 的机器上一直是坏的**
// (⛔ 不是"所有人都坏" —— 用户自己那台好着)。它们的失败分支只弹一句「复制失败,请长按
// 选中文字手动复制」,看着像偶发,没人量过。⇒ 三处一并改走这里。
//
// ⛔ **为什么是接缝而不是在业务模块里 `try 插件 / catch 回退 navigator`**:那是运行期
// 静默兜底(设计铁律禁),而且它答的是「今天哪条路通」,答不了「这一端**该走**哪条路」。
// ⚠ 鸿蒙那一端**继续走 `navigator.clipboard`**(见 `ohos/src/platform.ts` 同名导出):
// ArkWeb 上它行不行**没量过** —— 那是那一端今天的行为,这一轮**刻意不去改它**
// (改了就是在一个没有验收手段的端上动既有行为)。要动它得先在真机上量,记在 backlog。
import { writeText as pluginWriteText } from "@tauri-apps/plugin-clipboard-manager";

/** 把文本写进系统剪贴板。写不成一律**抛**,调用方自己说人话(⛔ 别在这儿吞)。 */
export function writeClipboard(text: string): Promise<void> {
  return pluginWriteText(text);
}
