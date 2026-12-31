// 朱简鸿蒙端构建入口(OH-c/C3)——「前端 → Rust .so → HAP」三步一条龙。
//
// ⭐ **为什么不走 tauri CLI**:`cargo tauri ohos` 那套今天还在 Eclipse Oniro 手里做,
// 而朱简的鸿蒙工程本来就是**手写 `gen/ohos/`**(照 `android/` 的形)。460 已证实
// 「手写 gen 目录 + hvigorw assembleHap」这条路全程走得通、且不必开 DevEco 图形界面。
//
// ⛔ **本机路径一律走环境变量,不写死进仓**(memory `memory-scope-repo-vs-machine`):
// 缺哪个就当场响亮说缺哪个,别猜、别找默认值。台架配方(SDK 落点 / 包装器 / 四个
// 环境变量)在 memory `zhujian-ohos-feasibility-2026-07-17`。
//
//   必需:
//     OHOS_NDK_HOME                                   例 %LOCALAPPDATA%\ohos-sdk\native
//     DEVECO_HOME                                     「Command Line Tools」解出来的 command-line-tools 目录,
//                                                     或 DevEco Studio 的安装目录(两种摆法都认)
//     CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER  例 %LOCALAPPDATA%\ohos-sdk\wrappers\aarch64-ohos-clang.bat
//     CC_aarch64_unknown_linux_ohos / CXX_… / AR_…    同上族
//
// 签名:仓里那份 `build-profile.json5` 恒是**未签名形**。本机把签名段放进
// `ohos/src-tauri/gen/ohos/signing.local.json5`(gitignore),本脚本构建期临时注进去、
// 结束原样还回。⚠ **未签名 HAP 装不进纯血鸿蒙**(`not trusted app source`),那是
// 平台规矩不是故障。
//
// 用法:node scripts/build-ohos.mjs [--skip-frontend] [--skip-cargo] [--c4] [--devtools] [--app] [--x86_64]
//
// ⭐ `--app` = 出**上架包 `.app`**(hvigor 的 `assembleApp`),不是平时装机那只 `.hap`。
// AGC「软件版本 → 版本选取」收的是 `.app`,`.hap` 传上去解析不了。两条硬闸焊在这条路上:
// **没有 signing.local.json5 就当场死**(未签名的 `.app` 传上去必被拒,白等一趟构建)、
// **`--app` 与 `--c4` 互斥**(验收命令面绝不许进上架包)。
//
// ⚠ `--c4` = 带上 `c4-harness` feature 编(C4 真机验收那批命令)。**默认不带**:
// 那批里有 `c4_plant`(往数据目录里放半截文件)与明文回报备份码,做成运行期开关
// 迟早有人忘在生产包里,做成 feature 则「忘了关」在产物里根本不存在(判据同 433
// 在安卓那边立的编译期故障注入先例)。⛔ 别为了省事把它改成默认开。
//
// ⚠ `--devtools` = 带上 `devtools` feature(→ `tauri/devtools` → 依赖的 Web builder 调
// `setWebDebuggingAccess(true)`),页面可经 `hdc fport` 接 Chrome DevTools 读 DOM / 执行 JS
// (用户面 117:ArkWeb 上的读数只有这样量得到)。同安卓 devtools 包:只进验收包,**与 `--app` 互斥**。

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync, statSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ohosRoot = join(repoRoot, "ohos");
const crateDir = join(ohosRoot, "src-tauri");
const hapProject = join(crateDir, "gen", "ohos");
const argv = process.argv.slice(2);

const die = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

// ⛔ 两条互斥先判,别等构建跑完两分钟才说(`--c4` 那批命令面里有 `c4_plant` 与明文
// 回报备份码,进了上架包就是把后门交给商店审核)。
const wantApp = argv.includes("--app");
if (wantApp && argv.includes("--c4")) die("--app 与 --c4 互斥:上架包里绝不许带 c4-harness 验收命令面。");
if (wantApp && argv.includes("--devtools")) die("--app 与 --devtools 互斥:上架包的网页绝不许开远程调试。");
// `--x86_64` = 给 DevEco 的鸿蒙模拟器出包(模拟器是 x86;商店截图的平板那套就在 MatePad Pro 13 模拟器上拍)。
// 要 `CARGO_TARGET_X86_64_UNKNOWN_LINUX_OHOS_LINKER` / `CC_x86_64_unknown_linux_ohos` / `CXX_…` / `AR_…`
// 那一族环境变量(包装器同 aarch64 那族,`x86_64-ohos-clang.bat`)。⛔ 上架包只有 arm64,故与 `--app` 互斥。
const wantX86 = argv.includes("--x86_64");
if (wantApp && wantX86) die("--app 与 --x86_64 互斥:上架包只出 arm64(真机);x86_64 只给模拟器。");

// ---- 环境 ------------------------------------------------------------------

const need = (name) => process.env[name] ?? die(`环境变量 ${name} 没设 —— 台架配方见 memory zhujian-ohos-feasibility-2026-07-17`);
const devecoHome = need("DEVECO_HOME");
// 两种摆法:DevEco Studio 把 hvigor / ohpm / node 收在 `tools/` 底下;单独下的「Command Line Tools」
// 直接摊在根上,node 在 `tool/node`(单数)。打包只要后一种(一只压缩包,不必装图形界面)。
const isClt = existsSync(join(devecoHome, "tool", "node"));
const toolsDir = isClt ? devecoHome : join(devecoHome, "tools");
const nodeHome = isClt ? join(devecoHome, "tool", "node") : join(toolsDir, "node");
need("OHOS_NDK_HOME");
need("CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER");

// ⚠ Git Bash 上从 node 起 `.bat` 只有一种可用形:**绝对路径 + shell:true**
// (memory `gradle-bat-from-node-on-git-bash`)——两种自然写法都静默失败成假红。
const hvigorw = join(toolsDir, "hvigor", "bin", "hvigorw.bat");
const ohpm = join(toolsDir, "ohpm", "bin", "ohpm.bat");
for (const [name, p] of [["hvigorw", hvigorw], ["ohpm", ohpm]]) {
  if (!existsSync(p)) die(`找不到 ${name}:${p}(DEVECO_HOME 指对了吗)`);
}
const devecoEnv = {
  ...process.env,
  DEVECO_SDK_HOME: join(devecoHome, "sdk"),
  OHOS_BASE_SDK_HOME: join(devecoHome, "sdk", "default", "openharmony"),
  NODE_HOME: nodeHome,
  PATH: [
    nodeHome,
    join(toolsDir, "ohpm", "bin"),
    join(toolsDir, "hvigor", "bin"),
    process.env.PATH,
  ].join(";"),
};

const run = (label, cmd, args, opts = {}) => {
  // ⚠ `shell: true` 下带空格的可执行文件路径**必须自己加引号**(DevEco 装在
  // `F:\Program Files\…`)——不加会被 cmd 从第一个空格切开,报的是
  // 「'F:\Program' 不是内部或外部命令」,与「找不到 DevEco」长得完全不像。
  const quoted = cmd.includes(" ") ? `"${cmd}"` : cmd;
  console.log(`\n── ${label}\n   ${quoted} ${args.join(" ")}`);
  const r = spawnSync(quoted, args, { stdio: "inherit", shell: true, ...opts });
  if (r.status !== 0) die(`${label} 失败(退出码 ${r.status ?? r.signal})`);
};

// ---- 1. 前端 ---------------------------------------------------------------

// ⛔⛔ **`--skip-cargo` 会连前端一起跳过,哪怕这一步真的重跑了 vite** ——
// `--features tauri/custom-protocol` 下前端产物是**在 cargo 编译期烤进 `.so`** 的
// (`generate_context!` 把 `dist/` 整个嵌进二进制),`dist/` 更新了而 cargo 不重编
// = 装到机器上的还是上一版页面。**它不报错,只是给你一个旧界面**(2026-08-23 真栽:
// 改完版式 `--skip-cargo` 重打包,截图与改之前逐像素一样,查了半天才想起这条)。
// ⇒ **动了前端就别带 `--skip-cargo`**(OH-d/D3 起「前端」= 共用那棵树 `android/index.html`
//    + `android/src/`,不再只是 `ohos/src/`)。
//
// ⭐ **`--c4` 同时决定前端出哪一页**(OH-d/D3):`ZJ_OHOS_C4=1` 让 `ohos/vite.config.ts`
// 把 root 从共用那棵树切回 `ohos/`,出的是验收面板。⇒ 验收命令面(`c4-harness` feature)
// 与验收按钮**成对出现、成对消失**,⛔ 不会有「包里有后门命令但没按钮」或反过来的半态。
if (!argv.includes("--skip-frontend")) {
  run("前端 vite build", "npm", ["run", "build"], {
    cwd: ohosRoot,
    env: { ...process.env, ZJ_OHOS_C4: argv.includes("--c4") ? "1" : "" },
  });
}

// ---- 2. Rust .so -----------------------------------------------------------

const TRIPLE = wantX86 ? "x86_64-unknown-linux-ohos" : "aarch64-unknown-linux-ohos";
const ABI = wantX86 ? "x86_64" : "arm64-v8a";
const soName = "libzhujian_ohos_lib.so";
const soPath = join(crateDir, "target", TRIPLE, "release", soName);
const startedAt = Date.now();

const withC4 = argv.includes("--c4");
if (withC4) {
  console.log(`\n⚠⚠ 本趟带 **c4-harness** 验收命令面 —— 出来的是验收包,不是正式包。`);
}
const withDevtools = argv.includes("--devtools");
if (withDevtools) {
  console.log(`\n⚠⚠ 本趟带 **devtools**(网页可远程调试)—— 出来的是验收包,不是正式包。`);
}

if (!argv.includes("--skip-cargo")) {
  // ⚠ `--features tauri/custom-protocol` 不能省:dev/prod 由 `dev = !custom-protocol`
  // 这个 feature 决定,平时靠 tauri CLI 代传;手编不带它,装到设备上的包会去连
  // localhost:1420(白屏,且不报错)。
  const extra = [withC4 && "c4-harness", withDevtools && "devtools"].filter(Boolean);
  const features = ["tauri/custom-protocol", ...extra].join(",");
  run(
    `cargo build(${TRIPLE}, release${extra.map((f) => ` + ${f}`).join("")})`,
    "cargo",
    ["build", "--lib", "--release", "--target", TRIPLE, "--features", features],
    { cwd: crateDir },
  );
}
if (!existsSync(soPath)) die(`没有产物:${soPath}`);
// 产物鲜度自证(memory `verify-artifact-predates-fix`):⛔ 这不是「必须重编」——
// Rust 一个字没动时 cargo 不重编正是对的答案;这里只是把读数摆出来让人自己判。
const soAgeS = Math.round((statSync(soPath).mtimeMs - startedAt) / 1000);
const freshness = soAgeS >= 0 ? `本次重编(开跑后 ${soAgeS}s 落盘)` : `**沿用旧产物**(比本次开跑早 ${-soAgeS}s)`;
console.log(`\n   ${soName}:${(statSync(soPath).size / 1048576).toFixed(1)} MB,${freshness}`);

const libsDir = join(hapProject, "entry", "libs", ABI);
// ⛔ 另一种 ABI 的库目录每趟清掉:`entry/libs` 不进版本库、跨趟留着 ⇒ 给模拟器打过一次 x86_64,
// 下一只上架包就会安静地多带一份旧的 x86_64 `.so`(体积翻倍、内容还是旧的)。一趟只放一种。
for (const other of ["arm64-v8a", "x86_64"].filter((a) => a !== ABI)) {
  rmSync(join(hapProject, "entry", "libs", other), { recursive: true, force: true });
}
mkdirSync(libsDir, { recursive: true });
copyFileSync(soPath, join(libsDir, soName));
console.log(`   → ${join(libsDir, soName)}`);

// ---- 3. 版本号 + 签名段(都是「构建期临时改 tracked 文件」)-----------------

const profilePath = join(hapProject, "build-profile.json5");
const localSigning = join(hapProject, "signing.local.json5");
const appScopePath = join(hapProject, "AppScope", "app.json5");
const originalProfile = readFileSync(profilePath, "utf8");
const originalAppScope = readFileSync(appScopePath, "utf8");
let signed = false;

// ---- 2b. 要的系统函数,最低支持的那版系统上得有 -----------------------------
//
// 动态链接是整只 `.so` 一起过的:少一个系统函数 = 整只库装不进来 = 打开就是一张白纸,应用里一句
// 报错都没有,而编译、打包、在新机器上跑全是好的。2026-12-25 在云端的 HarmonyOS 5.0 真机上撞见:
// 一个 `@since 18` 的日志函数,让 5.0.x 的人从上架那天起就打不开。⇒ 每趟都对着 SDK 头文件的 `@since` 核。
{
  const floor = Number(/"compatibleSdkVersion":\s*"[^"(]*\((\d+)\)"/.exec(originalProfile)?.[1]);
  if (!floor) die("build-profile.json5 里读不出 compatibleSdkVersion 的 API 号 —— 仓里那份被改过?");
  const nm = spawnSync(join(process.env.OHOS_NDK_HOME, "llvm", "bin", "llvm-nm.exe"), ["-D", "--undefined-only", soPath], { encoding: "utf8" });
  if (nm.status !== 0) die(`llvm-nm 没跑成:${nm.error ?? nm.stderr}`);
  const since = new Map(nm.stdout.split(/\s+/).filter((s) => /^(OH_|HMS_|napi_)/.test(s)).map((s) => [s, null]));
  const walkHeaders = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walkHeaders(p);
      else if (e.name.endsWith(".h")) {
        // 一段文档注释紧跟一句声明(中间没有别的语句),取注释里最后一个 @since。
        for (const m of readFileSync(p, "utf8").matchAll(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/([^;{}]*?)\b(\w+)\s*\(/g)) {
          const v = [...m[1].matchAll(/@since\s+(\d+)/g)].at(-1)?.[1];
          if (since.has(m[3]) && v) since.set(m[3], Number(v));
        }
      }
    }
  };
  walkHeaders(join(devecoHome, "sdk", "default", "openharmony", "native", "sysroot", "usr", "include"));
  const bad = [...since].filter(([, v]) => v === null || v > floor);
  if (bad.length) {
    die(`这只 .so 要的系统函数,最低支持的系统(API ${floor})上没有:\n   ${
      bad.map(([s, v]) => `${s} —— ${v === null ? "头文件里找不到它的 @since" : `API ${v} 才有`}`).join("\n   ")}\n⛔ 换一个老系统也有的,或者把 compatibleSdkVersion 抬上去。`);
  }
  console.log(`   系统函数 ${since.size} 个,API ${floor} 上都有`);
}

// ⛔ **鸿蒙这端的版本号不许手改 `AppScope/app.json5`** —— 它是构建期从
// `ohos/src-tauri/tauri.conf.json` 的 `version` 派生的,仓里那份只是占位。
// 立这条的由头(2026-09-01 上架前实查):app.json5 停在 `versionCode 1 / "0.1.0"`,
// 而产品已到桌面 0.2.39 / 安卓 0.3.35 ⇒ 打出来的包对外显示 0.1.0,**且一声不吭**。
//
// ⚠ **换算公式与安卓逐字同源**(`scripts/build-android.mjs` / `gen-android-update-manifest.mjs`:
// `major*1_000_000 + minor*1_000 + patch`),但**两端各自一条版本线** ——
// ⛔ 别把鸿蒙的数绑死到安卓那个数上:商店审核驳回后重传要求 versionCode 递增,
// 那时得单独 +1,而安卓根本没在发版。
const ohosVersion = JSON.parse(readFileSync(join(crateDir, "tauri.conf.json"), "utf8")).version;
const vParts = String(ohosVersion).split(".").map((s) => Number(s));
if (vParts.length !== 3 || vParts.some((n) => !Number.isInteger(n) || n < 0 || n > 999)) {
  die(`ohos/src-tauri/tauri.conf.json 的 version = ${JSON.stringify(ohosVersion)},不是 x.y.z(每格 0-999)—— 换算不出 versionCode。`);
}
const versionCode = vParts[0] * 1_000_000 + vParts[1] * 1_000 + vParts[2];

// ⛔⛔ **还原必须挂在 `process.on("exit")` 上,不能只靠 `finally`** —— 这是踩出来的:
// `die()` 走的是 `process.exit(1)`,而 **`process.exit` 不跑 `finally`**。第一次
// hvigor 失败时,签名材料(证书路径 + DevEco 加密口令)就这么留在了工作区里,
// 而 `build-profile.json5` 是 **tracked** 文件 ⇒ 一次 `git add -A` 就提交进仓、
// 再随 `sync-public` 推上**公开仓**。
// ⭐ 判据可直接套用:**凡是「临时改一个 tracked 文件」的脚本,还原点要挂在进程退出上,
// 别挂在控制流上** —— 控制流有 `process.exit` / 未捕获异常 / 信号三条绕过它的路。
let patchedFiles = false;
process.on("exit", () => {
  if (!patchedFiles) return;
  writeFileSync(profilePath, originalProfile);
  writeFileSync(appScopePath, originalAppScope);
});

if (existsSync(localSigning)) {
  // json5 里有注释与尾逗号 ⇒ 不能用 JSON.parse;这里只做**文本级**替换,替换点是
  // 仓里那份自己写死的两个锚,替换不中就当场死(⛔ 别静默出一个没签名的包)。
  // ⚠ 两个锚都写成对行尾免疫的正则:仓里这份是 LF,但经 git autocrlf 检出可能是 CRLF,
  // 而「锚匹配不中」在这条路上会被 die 挡住 —— 挡住是对的,但为一个行尾字符挡住是白挡。
  const local = readFileSync(localSigning, "utf8").trim();
  const anchor = /"signingConfigs":\s*\[\],/;
  if (!anchor.test(originalProfile)) die('build-profile.json5 里找不到 "signingConfigs": [], —— 仓里那份被改过?');
  let patched = originalProfile.replace(anchor, `"signingConfigs": ${local},`);
  const prodAnchor = /("name":\s*"default",\r?\n\s*)("compatibleSdkVersion")/;
  if (!prodAnchor.test(patched)) die("build-profile.json5 里找不到 products 锚 —— 仓里那份被改过?");
  patched = patched.replace(prodAnchor, '$1"signingConfig": "default",\n        $2');
  patchedFiles = true; // ⚠ 先置位再落盘:置位晚一行,中间崩掉就还原不了。
  writeFileSync(profilePath, patched);
  signed = true;
  console.log(`\n── 签名段已临时注入(来源 signing.local.json5)`);
} else {
  if (wantApp) die("--app 要出的是上架包,而没有 signing.local.json5 ⇒ 只能出未签名 .app,AGC 必拒。先配签名。");
  console.log(`\n── ⚠ 没有 signing.local.json5 ⇒ 出的是 **unsigned HAP**`);
  console.log(`   纯血鸿蒙默认不允许侧载,未签名包装机会报 not trusted app source。`);
}

// AppScope/app.json5 的三格都是构建期算出来的,**一次写完**(版本号恒改;bundleName 只在
// 本机那份 profile 绑了别的名字时才改)。仓里那份永远是真身份 + 占位版本号。
{
  let appScope = originalAppScope;
  const codeAnchor = /"versionCode":\s*\d+/;
  const nameAnchor = /"versionName":\s*"[^"]*"/;
  if (!codeAnchor.test(appScope)) die("AppScope/app.json5 里找不到 versionCode —— 仓里那份被改过?");
  if (!nameAnchor.test(appScope)) die("AppScope/app.json5 里找不到 versionName —— 仓里那份被改过?");
  appScope = appScope.replace(codeAnchor, `"versionCode": ${versionCode}`);
  appScope = appScope.replace(nameAnchor, `"versionName": "${ohosVersion}"`);

  // ⚠ debug profile **绑 bundleName**。本机那份若绑的不是 app.zhujian.notebook,
  // 在 signing.local.json5 旁边放一个 bundle-name.local.txt 写上要用的名字。
  const bundleOverride = join(hapProject, "bundle-name.local.txt");
  if (signed && existsSync(bundleOverride)) {
    const name = readFileSync(bundleOverride, "utf8").trim();
    const after = appScope.replace(/"bundleName":\s*"[^"]*"/, `"bundleName": "${name}"`);
    if (after === appScope) die("AppScope/app.json5 里找不到 bundleName —— 仓里那份被改过?");
    appScope = after;
    console.log(`   ⚠ bundleName 临时改成 ${name}(仓里那份仍是 app.zhujian.notebook)`);
  }

  patchedFiles = true; // ⚠ 先置位再落盘(同上:置位晚一行,中间崩掉就还原不了)。
  writeFileSync(appScopePath, appScope);
  console.log(`\n── 版本号已临时注入:versionName ${ohosVersion} / versionCode ${versionCode}`);
  console.log(`   来源 ohos/src-tauri/tauri.conf.json —— ⛔ 别去手改 AppScope/app.json5。`);
}

// ---- 4. 依赖:⛔ ohpm 必须在仓外跑,这不是洁癖 -----------------------------
//
// **现象**:在 `G:\yj2026\zhujian\` 里跑 `ohpm install`,**确定性**失败于
//   `EPERM: operation not permitted, rename '…/@ohos-rs/ability.<pid>.<n>' -> '…/@ohos-rs/ability'`
// 同一条命令在仓外一次就过。三格分诊已做:①仓外 OK / 仓内失败;②与**路径深度无关**
// (仓根下建一个浅目录同样失败);③普通目录改名在仓内是好的 ⇒ 不是权限、不是 MAX_PATH。
//
// **因**:仓根有一只 `vite` dev server(`npm run dev`)在跑,它的文件监视**递归**盯着
// 整个仓 —— 新建目录一出现就被按住,于是「解包到临时名 → 立刻 rename 就位」这个形踩空。
// 同族旁证:那期间 `rm -rf` 那个目录报的是 `Device or resource busy`。
// ⚠ 这与 CLAUDE.md 里 e2e 那条「跑动期间别在同一台机器上并行跑会抢焦点的命令」是同一族,
// 只是这次抢的不是焦点是**文件句柄**。
//
// **解**:在仓外的固定 scratch 目录里装,再**解引用**拷回来(ohpm 装出来的
// `entry/oh_modules/@ohos-rs/ability` 是指向 store 的符号链接,直接拷会得到一串
// 指向 scratch 的死链;`dereference: true` 把内容真拷过来)。
// ⛔ **别改成「让用户先关掉 dev server」** —— 那是把环境耦合写进流程,而 hvigor 本身
// 在同样的环境下打包是好的(实测),只有 ohpm 这一步踩。
// ⚠ scratch 用**固定名字**不是每次新建(memory `zhujian-test-tempdir-leak-cleanup`:
// 临时目录堆过两次,一次 30 GB)。

function ohpmInstallOutOfTree() {
  const scratch = join(tmpdir(), "zhujian-ohpm-scratch");
  console.log(`\n── ohpm install(仓外 scratch:${scratch};理由见本文件注释)`);
  mkdirSync(join(scratch, "entry"), { recursive: true });
  // ohpm 从 build-profile.json5 读模块清单,再各自读 oh-package.json5。
  copyFileSync(join(hapProject, "oh-package.json5"), join(scratch, "oh-package.json5"));
  copyFileSync(join(hapProject, "build-profile.json5"), join(scratch, "build-profile.json5"));
  copyFileSync(join(hapProject, "entry", "oh-package.json5"), join(scratch, "entry", "oh-package.json5"));
  run("ohpm install", ohpm, ["install"], { cwd: scratch, env: devecoEnv });
  for (const rel of [["oh_modules"], ["entry", "oh_modules"]]) {
    const from = join(scratch, ...rel);
    if (!existsSync(from)) continue;
    cpSync(from, join(hapProject, ...rel), { recursive: true, dereference: true, force: true });
  }
  for (const rel of [["oh-package-lock.json5"], ["entry", "oh-package-lock.json5"]]) {
    const from = join(scratch, ...rel);
    if (existsSync(from)) copyFileSync(from, join(hapProject, ...rel));
  }
  console.log(`   → oh_modules 已解引用拷回 ${hapProject}`);
}

// ---- 4b. ⭐ 给 WebView 开 DOM 存储(468/OH-d 真机逮到的平台缺陷)----------------
//
// **现象**:装上产品包,界面永远停在启动闸那一屏「正在检查这台上的空间…」。
// 屏幕上看不出任何异常 —— 那句中文是 `index.html` 里的静态原文(163 契约:壳里保留
// 中文防首帧闪),**它在 JS 一行都没跑的情况下照样显示**。
//
// **真因**(hilog 的 `ARKWEB-CONSOLE` 标签,⛔ 不是猜的):
// ```text
// Uncaught TypeError: Cannot read properties of null (reading 'getItem')
//   source: tauri://localhost/ (20)      ← index.html 明暗档内联脚本
//   source: .../assets/index-*.js (3)    ← bundle 模块顶层
// ```
// ⇒ **ArkWeb 上 `localStorage` 是 `null`**:`@ohos-rs/ability` 建 `Web(...)` 组件时设了
// `.javaScriptAccess(...)` 却没设 `.domStorageAccess(...)`,而那个属性在 ArkWeb 上
// **默认 false**。于是前端在第一行就抛,整棵树没起来。
//
// ⛔ **刻意不做 localStorage 的 JS shim**:那会是个「看起来能用、重启就丢」的静默兜底
// (铁律禁),而且要给两处内联脚本 + bundle 各垫一份。这里补的是**根因**,补完
// `localStorage` 就是 ArkWeb 自己那份,**真的落盘**。
//
// ⚠ **为什么是构建期打补丁而不是改仓里的文件**:那一行住在 `oh_modules/`(ohpm 装出来的
// 依赖,gitignore)。形照本文件对 `build-profile.json5` 那套:**fail-closed 找锚**,
// 找不到就当场红 —— ⛔ 别改成「找不到就跳过」,那样哪天包升级换了形,症状会是
// 「装上去又停在启动闸」,而构建一声不吭。
// ⚠ 它**幂等**:每趟构建都跑,已经打过就跳过(`ohpm install` 每趟重新解引用拷贝)。
// ⚠ **两处都要扫**(769 真栽):hvigor 编的是 `entry/oh_modules/@ohos-rs/ability` 那份。老树里它是
// 早年留下的目录联接、指回 `.ohpm` ⇒ 只扫 `.ohpm` 也打得着;**新检出的树**(新机器 / worktree)里
// 上面 `cpSync(dereference)` 拷出的是一份实体目录 ⇒ 只扫 `.ohpm` 就漏掉它,包装上去 localStorage
// 是 null,构建一声不吭。walk 不跟联接(`isDirectory()` 对联接是 false),老树那只联接不会被重复计。
function enableDomStorage() {
  const roots = [
    join(hapProject, "oh_modules", ".ohpm"),
    join(hapProject, "entry", "oh_modules"),
  ];
  const hits = [];
  const walk = (dir, depth) => {
    if (depth > 8) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name === "DefaultWebview.ets") hits.push(p);
    }
  };
  for (const rel of roots) {
    if (!existsSync(rel)) die(`没有 ${rel} —— ohpm install 那步没跑?`);
    walk(rel, 0);
  }
  if (hits.length === 0) die("找不到 DefaultWebview.ets —— @ohos-rs/ability 换形了?(见本函数头注)");
  let patched = 0;
  for (const f of hits) {
    const before = readFileSync(f, "utf8");
    if (before.includes(".domStorageAccess(")) continue;
    const anchor = ".javaScriptAccess(data?.javascriptEnable)";
    if (!before.includes(anchor)) die(`${f} 里找不到 javaScriptAccess 锚 —— 包换形了,别猜,去读那份源码`);
    writeFileSync(f, before.replace(anchor, `${anchor}\n    .domStorageAccess(true)`), "utf8");
    patched++;
  }
  console.log(`\n── WebView DOM 存储:${patched} 处已开(共 ${hits.length} 份;0 = 本来就开着)`);
}

// ---- 5. 打包 ---------------------------------------------------------------

const task = wantApp ? "assembleApp" : "assembleHap";
const packStartedAt = Date.now();
try {
  ohpmInstallOutOfTree();
  enableDomStorage();
  run(`hvigorw ${task}`, hvigorw, [task, "--no-daemon"], { cwd: hapProject, env: devecoEnv });
} finally {
  // 正常路径上早点还原(退出钩子里那份是兜底,两处都要有:钩子挡的是 process.exit,
  // 这里挡的是「后面还有代码要跑,而它读到的应当已经是仓里那份」)。
  if (patchedFiles) {
    writeFileSync(profilePath, originalProfile);
    writeFileSync(appScopePath, originalAppScope);
    patchedFiles = false;
  }
}

if (wantApp) {
  // ⛔ **不写死 `.app` 的落点**:`assembleApp` 的输出目录 hvigor 版本之间挪过位置,
  // 而写死一条路径的失败形是「打包说成功了,但没有产物」—— 看着像构建坏了,其实只是
  // 找错地方。这里改成**扫本趟新落盘的 `.app`**,再拿三条 fail-closed 判:
  // 0 个 = 真没出;>1 个 = 说不清该传哪个,一律停,⛔ 别自作主张挑一个。
  const all = [];
  const walkApp = (dir, depth) => {
    if (depth > 8 || !existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walkApp(p, depth + 1);
      else if (e.name.endsWith(".app")) all.push(p);
    }
  };
  walkApp(join(hapProject, "build"), 0);
  walkApp(join(hapProject, "entry", "build"), 0);
  // ⚠ `assembleApp` **一趟产两只**:`*-signed.app` 与 `*-unsigned.app`(2026-09-01 首次真跑
  // 才看见的形 —— 第一版「本趟新落盘的恰好 1 只」当场被自己逮住)。要传的只有签名那只。
  const fresh = all.filter((p) => statSync(p).mtimeMs >= packStartedAt);
  const found = fresh.filter((p) => !p.endsWith("-unsigned.app"));
  // ⚠ 「一个都没有」与「只有上一趟那只」是两种不同的处境,**分开说** ——
  // 后者是 hvigor 判输入没变跳过了打包,而**把旧包传上商店**正是 memory
  // `verify-artifact-predates-fix` 那一族最贵的错(不报错,只给一个看着合理的旧答案)。
  if (found.length === 0 && fresh.length > 0) {
    die(`本趟只出了未签名的 .app,没有签名那只:\n   ${fresh.join("\n   ")}\n⛔ 别传未签名包(AGC 必拒)。签名段是不是没注进去?`);
  }
  if (found.length === 0 && all.length > 0) {
    die(`本趟没有新落盘的 .app,但底下有旧的(hvigor 多半判输入没变、跳过了打包):\n   ${
      all.map((p) => `${p}(${new Date(statSync(p).mtimeMs).toISOString()})`).join("\n   ")
    }\n⛔ 别把旧包传上去。先 hvigorw clean 再重跑,或自己确认这就是要的那一只。`);
  }
  if (found.length === 0) die(`assembleApp 说成功了,但 ${hapProject} 底下一个 .app 都没有 —— 去 build/outputs 底下自己看一眼。`);
  if (found.length > 1) die(`扫到 ${found.length} 个本趟新落盘的 .app,说不清该传哪个:\n   ${found.join("\n   ")}`);
  const app = found[0];
  console.log(`\n✔ 上架包 .app:${app}`);
  console.log(`   ${(statSync(app).size / 1048576).toFixed(1)} MB · 版本 ${ohosVersion}(versionCode ${versionCode})· 已签名`);
  console.log(`\n传到 AGC:「我的应用 → 朱简 → 软件版本 → 版本选取」上传这只 .app。`);
  console.log(`⚠ 传之前先确认 signing.local.json5 用的是**发布证书**(不是 DevEco 那份调试的):`);
  console.log(`   发布证书 CN 带 ",Release"、且发布 Profile 的设备列表是空的。`);
  process.exit(0);
}

const outDir = join(hapProject, "entry", "build", "default", "outputs", "default");
const hap = join(outDir, signed ? "entry-default-signed.hap" : "entry-default-unsigned.hap");
if (!existsSync(hap)) die(`打包说成功了,但没有产物:${hap}`);
console.log(`\n✔ HAP:${hap}`);
console.log(`   ${(statSync(hap).size / 1048576).toFixed(1)} MB · 版本 ${ohosVersion}(versionCode ${versionCode})· ${signed ? "已签名,可装机" : "未签名,装不进设备"}`);
if (signed) {
  console.log(`\n装机(MSYS_NO_PATHCONV=1 破 hdc 的远端路径转换坑;hdc 在 ${join(devecoHome, "sdk", "default", "openharmony", "toolchains")}):`);
  console.log(`   MSYS_NO_PATHCONV=1 hdc file send '${hap}' /data/local/tmp/zj.hap`);
  console.log(`   MSYS_NO_PATHCONV=1 hdc shell "bm install -p /data/local/tmp/zj.hap"`);
}
