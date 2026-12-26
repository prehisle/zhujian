// 平台接缝的苹果那份。与 `android/src/platform.ts` 同一个导出面,由 `ios/vite.config.ts` 在构建期换进共用那棵树;
// 两端做法相同的直接指回安卓那份(这一行 import 不经接缝,拿到的就是它),这里只写不一样的。
//
// ⛔ 「还没有」的一律写成构建期就不在(`HAS_xxx = false` ⇒ 那块界面整个不渲染),别写成点了没反应 ——
// 理由在安卓那份的头注。给 iPhone 补上其中一样时,改的是这个文件和 `src-tauri/src/native.rs`。
import { invoke } from "@tauri-apps/api/core";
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
