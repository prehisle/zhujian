// 对外说过的两句话,拿出来的安装包当场核(#125):
//   ①「应用里没有第三方 SDK」②「只申请这几样权限」(隐私政策里安卓那张表)。
// 两句都会被**一个依赖**悄悄推翻:扫码插件把谷歌 ML Kit 带进包里、扫一次码就往谷歌报一次数据,
// 而源码里一个字都看不出来,也没有任何地方报错。⇒ 判据只认安装包本身,不认依赖表。
// 红了先想那句话还成不成立;真要多一样权限 / 多一只库,先改隐私政策,再改这里。
import { execFileSync } from "node:child_process";

const PKG = "app.zhujian.notebook";
/** 与隐私政策的安卓权限表逐项对应。最后一条是 androidx 给自己包名起的内部权限,用户看不见。 */
const SAID_PERMISSIONS = [
  "android.permission.INTERNET",
  "android.permission.CAMERA",
  "android.permission.POST_NOTIFICATIONS",
  `${PKG}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`,
];
const THIRD_PARTY = /mlkit|barhopper|play-services|firebase|datatransport|transport-(api|runtime|backend)|com[./]google[./]android[./]gms|umeng|bugly|getui|jpush|hms-|appsflyer|sentry/i;

/** 返回不成立的那几条(空数组 = 两句话都成立)。 */
export function brokenPromises(aapt, apk) {
  const run = (args) => execFileSync(aapt, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const bad = [];
  const perms = [...run(["dump", "badging", apk]).matchAll(/^uses-permission(?:-sdk-\d+)?: name='([^']+)'/gm)].map((m) => m[1]);
  const extra = perms.filter((p) => !SAID_PERMISSIONS.includes(p));
  const gone = SAID_PERMISSIONS.filter((p) => !perms.includes(p));
  if (extra.length) bad.push(`多申请了没说过的权限:${extra.join("、")}`);
  if (gone.length) bad.push(`说过要申请、包里却没有的权限:${gone.join("、")}`);
  const libs = run(["list", apk]).split(/\r?\n/).filter((x) => THIRD_PARTY.test(x));
  const parts = run(["dump", "xmltree", apk, "AndroidManifest.xml"]).split(/\r?\n/).filter((x) => THIRD_PARTY.test(x)).map((x) => x.match(/"([^"]+)"/)?.[1] ?? x.trim());
  if (libs.length) bad.push(`包里有第三方库的文件(${libs.length} 个):${libs.slice(0, 6).join("、")}${libs.length > 6 ? " …" : ""}`);
  if (parts.length) bad.push(`清单里登记了第三方组件(${parts.length} 个):${[...new Set(parts)].slice(0, 6).join("、")}`);
  return bad;
}
