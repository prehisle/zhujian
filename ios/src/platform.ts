// 平台接缝的苹果那份。与 `android/src/platform.ts` 同一个导出面,由 `ios/vite.config.ts` 在构建期换进共用那棵树;
// 两端做法相同的直接指回安卓那份(这一行 import 不经接缝,拿到的就是它),这里只写不一样的。
//
// ⛔ 「还没有」的一律写成构建期就不在(`HAS_xxx = false` ⇒ 那块界面整个不渲染),别写成点了没反应 ——
// 理由在安卓那份的头注。给 iPhone 补上其中一样时,改的是这个文件和 `src-tauri/src/native.rs`。
import { invoke } from "../../android/src/ipc";
import * as phone from "../../android/src/platform";

/** 界面字号:桥在壳的开场脚本里(`src-tauri/src/lib.rs` 的 `__zhujianTextSize`)。 */
export const HAS_TEXT_ZOOM = true;

/** 备份:放进「文件」应用里「朱简」那个文件夹,前端那半换成 `ios/src/saf.ts`。 */
export const HAS_SAF_BRIDGE = true;

export const HAS_NOTIFICATION = true;
export const HAS_BROWSER = true;
export const HAS_SCANNER = true;

export const notifyPermissionOk = phone.notifyPermissionOk;
export const notifyPermissionGranted = phone.notifyPermissionGranted;
export const showNotification = phone.showNotification;
/** 扫码和安卓同一条路:页面自己开相机认码。授权框里那句话在 `gen/apple` 的 InfoPlist.strings。 */
export const scanQrContent = phone.scanQrContent;
export const cancelScan = phone.cancelScan;
export const writeClipboard = phone.writeClipboard;

/** 从别的应用分享进来:要另做一只分享扩展,还没有(#141)⇒ 恒无待取。 */
export function takeSharedText(): Promise<string | null> {
  return Promise.resolve(null);
}

/** 点 `zhujian://` 链接打开:系统交来的那一条先存在壳里,取一次就没了。 */
export function takeDeepLink(): Promise<string | null> {
  return invoke<string | null>("take_deep_link");
}

// 苹果的网页内核:打中文按回车选字,那一记回车是**先** `compositionend`、**后** `keydown`,到手时 `isComposing` 已经是
// false,只剩 `keyCode === 229` ⇒ 只看 `isComposing` 会把半截拼音当场存下(Mac 版 2026-12-24 实录,判据同 `src/keys.ts` 的
// `armImeGuard`)。在最外层截住,共用页面里那几处 `isComposing` 不用改。
// ⛔ 别搬到共用那棵树里:安卓软键盘几乎每个键都报 229,一搬回车就全没了。
window.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation();
  },
  true,
);

// 长按图片、网址时系统自己弹的那张菜单(存到「照片」、共享、拷贝),和按着能拖走的影子:只在点开的大图上给。
// 卡片上的小图只有 192 像素,在那儿存下的就是这张小图;网址一长按,系统先去把那个网页取回来做预览。关掉以后,长按网址变成选中这几个字。
// ⚠ 大图上弹不弹,系统要先认完图里有没有字,过了半秒还没认完这一下就不弹(云端模拟器慢,二十回里有十三回;真机要看一眼,#141)。
const style = document.createElement("style");
style.textContent =
  "html{-webkit-touch-callout:none}img,a{-webkit-user-drag:none}" +
  "#viewer{-webkit-touch-callout:default}#viewer img{-webkit-user-drag:auto}" +
  // iOS 17 及更老自带的样式给每枚钮左右各留一个字宽(18 起和 Chrome 一样是 6px)⇒ 右下角 56px 的「＋」被撑成椭圆、字歪在一边。
  // 照 Chrome 的数写死;带类名、带 id 的规则照旧盖过它。过滤框左边那枚放大镜也是它自带的,占掉的正是提示字的地方。
  "button{padding:1px 6px}input::-webkit-search-decoration{-webkit-appearance:none}";
document.head.append(style);

// iOS 17 及更老:手指点下去,系统在指头周围另挑一枚**更小的**钮来收这一下 ⇒ 点有留言的卡的标题正中,开成了留言
// (16.4 / 17.5 模拟器;18 起没有这回事)。样式拦不住(`:active`、`cursor` 四种写法都试过)⇒ 抬手那一刻记下指头底下真正是什么:
// 是卡上的字,就把这一下还给字。
let words: Element | null = null;
let lifted = 0;
window.addEventListener(
  "touchend",
  (e) => {
    const t = e.changedTouches[0];
    const el = document.elementFromPoint(t.clientX, t.clientY);
    words = el !== null && el.closest(".card .content") !== null && el.closest("button, a") === null ? el : null;
    lifted = e.timeStamp;
  },
  { capture: true, passive: true },
);
window.addEventListener(
  "click",
  (e) => {
    const el = words;
    words = null;
    if (el === null || !e.isTrusted || e.timeStamp - lifted > 600 || (e.target as Element).closest("button, a") === null) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  },
  true,
);
