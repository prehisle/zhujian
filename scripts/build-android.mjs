// 安卓构建统一入口(2026-07-14)——把「发版干净包」与「验收 devtools 调试包」分成
// 两条明确路径,堵死两个坑:
//   ① 误发 devtools 包:产物旁写 build-profile.json 作构建来源标记,
//      gen-android-update-manifest.mjs 见到 devtools:true 硬拒发版。
//   ② 干净包备份被 gradle clean 清掉(2026-07-14 翻过一次):干净包统一复制到
//      构建目录外的 android/apk-out/(gitignore),下次 gradle clean 清不到。
//
// devtools feature = WebView 远程调试(Chrome DevTools 协议),只给真机 UI 验收用
// (见 scripts/android-cdp.mjs);发版包绝不能带(WebView 可被任意调试是安全风险)。
//
// 668 起再加一条独立轴:`--channel-cn` 出**国内商店渠道包**(华为应用市场/小米/
// OPPO/vivo 等,见 android/src/channel.cn.ts)—— 连境内同步服务器、不带应用内自升级
// (国内商店审核规范禁自升级)、产物落**另一个目录** `android/apk-out-cn/`,绝不会被
// 境外渠道那条 `gen-android-update-manifest.mjs` 流水线误捡到。⚠ 它与 devtools
// 是两根独立的轴,能叠加(`--channel-cn --devtools` = 国内渠道的真机验收包)。
// `--channel-play`(#123)同理:Google Play 那只(android/src/channel.play.ts,只差不查更新)。
// 谷歌收的是 AAB ⇒ 这条渠道同一趟连 APK 一起编:下面几道核对看 APK,交上去的是 AAB。
//
// 用法:
//   node scripts/build-android.mjs               # 干净发版包(默认,境外渠道,不带 devtools)
//   node scripts/build-android.mjs --devtools     # 验收调试包(WebView 远程可调试)
//   node scripts/build-android.mjs --channel-cn   # 国内商店渠道包(干净、不带自升级)
//   node scripts/build-android.mjs --channel-play # Google Play 的 AAB(干净、不带自升级)
import {
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  mkdirSync,
  copyFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { pickBuildTools, describeBuildToolsPick } from "./lib/build-tools.mjs";
import { brokenPromises } from "./lib/apk-promises.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const devtools = process.argv.includes("--devtools");
// 国内商店渠道包(668;android/src/channel.cn.ts):不带自升级、连境内服务器。
// ⚠ 与 devtools 是独立轴,只影响**哪份 channel.ts 被编进去**与**产物落哪儿**,
// 不影响「干不干净」的判据 —— 这仍是一份完整的发版质量产物,只是给另一条流水线用。
const channelCn = process.argv.includes("--channel-cn");
const channelPlay = process.argv.includes("--channel-play");
if (channelCn && channelPlay) {
  console.error("--channel-cn 与 --channel-play 是两家商店的包,一趟只能编一种。");
  process.exit(1);
}
if (channelCn) process.env.ZJ_ANDROID_CHANNEL = "cn";
if (channelPlay) process.env.ZJ_ANDROID_CHANNEL = "play";

// ── 1. 三处版本号一致(与 gen-android-update-manifest.mjs 同锚,构建前先拦) ──
const pkg = JSON.parse(readFileSync(join(root, "android/package.json"), "utf8")).version;
const conf = JSON.parse(
  readFileSync(join(root, "android/src-tauri/tauri.conf.json"), "utf8"),
).version;
const cargo = readFileSync(join(root, "android/src-tauri/Cargo.toml"), "utf8").match(
  /^version\s*=\s*"([^"]+)"/m,
)?.[1];
if (!(pkg === conf && conf === cargo)) {
  console.error(`版本号不一致:package.json=${pkg} tauri.conf.json=${conf} Cargo.toml=${cargo}`);
  console.error("安卓发版前三处必须同步 bump(android-plan §8)。");
  process.exit(1);
}
const version = pkg;
const parts = version.split(".").map(Number);
if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) {
  console.error(`版本号「${version}」不是 x.y.z 三段数字。`);
  process.exit(1);
}
const versionCode = parts[0] * 1_000_000 + parts[1] * 1_000 + parts[2];

// ── 2. 构建 ──
console.log(
  `构建安卓${devtools ? "验收调试包(devtools)" : channelCn ? "国内渠道发版包" : channelPlay ? "Google Play 发版包" : "发版干净包"}` +
    ` v${version} / versionCode ${versionCode}…`,
);
const args = ["tauri", "android", "build", "--apk", ...(channelPlay && !devtools ? ["--aab"] : []), "--target", "aarch64"];
const feats = [];
if (devtools) feats.push("devtools");
if (feats.length) args.push("--features", feats.join(","));
execFileSync("npx", args, { cwd: join(root, "android"), stdio: "inherit", shell: true });

// ── 3. aapt 验产物 versionCode(与 gen 脚本同一 aapt 定位) ──
const apkDir = join(
  root,
  "android/src-tauri/gen/android/app/build/outputs/apk/universal/release",
);
const apkPath = join(apkDir, "app-universal-release.apk");
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (!sdk) {
  console.error("未设 ANDROID_HOME/ANDROID_SDK_ROOT,找不到 aapt 核验 APK。");
  process.exit(1);
}
const btDir = join(sdk, "build-tools");
// ⛔ 别改回 `.sort().at(-1)`(字典序,见 scripts/lib/build-tools.mjs 头注三种挑错)。
const btPick = pickBuildTools(readdirSync(btDir));
for (const line of describeBuildToolsPick(btPick)) console.error(line);
if (!btPick.name) {
  console.error(`${btDir} 底下一个认得出版本号的 build-tools 都没有——核不了 versionCode,停。`);
  process.exit(1);
}
const bt = btPick.name;
const aapt = join(btDir, bt, process.platform === "win32" ? "aapt.exe" : "aapt");
const badging = execFileSync(aapt, ["dump", "badging", apkPath], { encoding: "utf8" });
const apkCode = badging.match(/versionCode='(\d+)'/)?.[1];
if (Number(apkCode) !== versionCode) {
  console.error(`APK versionCode=${apkCode} 与预期 ${versionCode} 不符——构建异常。`);
  process.exit(1);
}

// 对外说过的「没有第三方 SDK」「只要这几样权限」,出包时当场核(#125;判据与由来在那份头注)。
const broken = brokenPromises(aapt, apkPath);
if (broken.length) {
  console.error("这只包和我们对外说的不符,停:\n  · " + broken.join("\n  · "));
  process.exit(1);
}

// ── 4. 产物旁写构建来源标记(发版护栏的真相源) ──
// **凡带任一台架 feature 的包都不许发版**,故 `clean` 是一个总闸而不是逐个 feature
// 判——发版脚本只要问「干不干净」这一个问题,以后再加台架 feature 也不会漏掉它
// (305 加过一枚 `probe305` 埋点 feature,验完撤了;这个总闸的形就是那时定的)。
const tainted = devtools;
const profile = {
  profile: tainted ? "devtools" : "release",
  clean: !tainted,
  devtools,
  // 独立于 clean:哪个渠道编的(见上面 668 那段)。gen-android-update-manifest.mjs
  // 拿它挡「商店渠道包被误传进境外那条自升级流水线」,与 clean 答的不是同一个问题。
  channel: channelCn ? "cn" : channelPlay ? "play" : "overseas",
  version,
  versionCode,
};
writeFileSync(join(apkDir, "build-profile.json"), JSON.stringify(profile, null, 2) + "\n");

// ── 5. 干净包复制到构建目录外(gradle clean 清不到;发版从这里取) ──
if (!tainted) {
  // 国内渠道包落**另一个目录**(gitignore 同款),文件名也带 `_cn` 后缀 —— 双重保险,
  // 绝不会被境外渠道发版那条 `rm -f zhujian_*_aarch64.apk` 式的 glob 扫进去(deploy §7.2)。
  const outDir = join(root, channelCn ? "android/apk-out-cn" : channelPlay ? "android/apk-out-play" : "android/apk-out");
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const outApk = join(outDir, channelPlay ? `zhujian_${version}_play.aab` : `zhujian_${version}_aarch64${channelCn ? "_cn" : ""}.apk`);
  copyFileSync(channelPlay ? join(root, "android/src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab") : apkPath, outApk);
  writeFileSync(join(outDir, "build-profile.json"), JSON.stringify(profile, null, 2) + "\n");
  if (channelPlay) {
    console.log(`\n✔ Google Play 的 AAB 已就位(不带自升级):`);
    console.log(`  ${outApk}`);
    console.log(`  它自己装不了;要在手机上看,走手册第三章「先在自己手上试装一遍」。`);
  } else if (channelCn) {
    console.log(`\n✔ 国内渠道发版包已就位(不带自升级、连境内服务器):`);
    console.log(`  产物 ${apkPath}`);
    console.log(`  副本 ${outApk}`);
    console.log(`  ⛔ 别把它喂进 gen-android-update-manifest.mjs —— 那是境外渠道的发版清单流水线,`);
    console.log(`     且脚本本身见到 channel:"cn" 会硬拒。上架走对应商店各自的提交流程。`);
  } else {
    console.log(`\n✔ 干净发版包已就位:`);
    console.log(`  产物 ${apkPath}`);
    console.log(`  副本 ${outApk}(构建目录外,gradle clean 清不到)`);
    console.log(`  下一步:node scripts/gen-android-update-manifest.mjs "更新说明"`);
  }
} else {
  console.log(`\n✔ 验收包已就位(${profile.profile}${channelCn ? " · 国内渠道" : channelPlay ? " · Google Play" : ""}):`);
  console.log(`  ${apkPath}`);
  console.log(`  装机后:adb install -r <apk> → node scripts/android-cdp.mjs forward`);
  console.log(`  ⚠ 此包带台架 feature,gen-android-update-manifest.mjs 会拒绝用它发版。`);
}
