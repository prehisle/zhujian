// 打微软商店版的安装包(#128):拿**已经编好的正式形 exe**(与官网版同一只)装进 MSIX 包,不另编一遍。
//
// 用法(只在 Windows 上,要有 Windows SDK):
//   npm run tauri -- build --no-bundle          先编 exe(发版时 CI 那一趟编的就是它)
//   node scripts/build-msix.mjs                 → src-tauri/target/msix/zhujian_<版本>_x64.msix,交微软后台;它会代签名,不用我们签
//   node scripts/build-msix.mjs --trial         本机试装:只摆出目录、换成试装的身份,打印怎么装上 / 卸掉(要开着「开发人员模式」)
//
// 版本号:微软不收第一段是 0 的 ⇒ 0.2.51 写成 1.2.51.0(第四段它留着自己用,恒 0)。
// 核三处(清单与代码各写一份、错了不会报错只会安静失灵):开机启动那一格的名字、开机参数、链接协议名。
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, cpSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src-tauri/msix");
const OUT = join(ROOT, "src-tauri/target/msix");
const LAYOUT = join(OUT, "layout");
const EXE = join(ROOT, "src-tauri/target/release/app.exe");
const trial = process.argv.includes("--trial");
const die = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const only = (text, re, what) => {
  const all = [...text.matchAll(re)].map((m) => m[1]);
  if (all.length !== 1) die(`${what}:该恰好有一处,找到 ${all.length} 处`);
  return all[0];
};

if (process.platform !== "win32") die("只能在 Windows 上打(要 Windows SDK 的 makeappx / makepri)");
if (!existsSync(EXE)) die(`没有 ${EXE} —— 先跑 npm run tauri -- build --no-bundle`);

const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
const [major, minor, patch] = conf.version.split(".").map(Number);
const version = `${major + 1}.${minor}.${patch}.0`;

// ---- 清单与代码对得上吗 ----
let manifest = readFileSync(join(SRC, "AppxManifest.xml"), "utf8");
const pairs = [
  ["开机启动那一格的名字", only(manifest, /TaskId="([^"]+)"/g, "清单 TaskId"), only(read("src-tauri/src/ms_store.rs"), /const STARTUP_TASK: &str = "([^"]+)"/g, "ms_store.rs STARTUP_TASK")],
  ["开机参数", only(manifest, /uap10:Parameters="([^"]+)"/g, "清单 uap10:Parameters"), only(read("src-tauri/src/lib.rs"), /const AUTOSTART_ARG: &str = "([^"]+)"/g, "lib.rs AUTOSTART_ARG")],
  ["链接协议名", only(manifest, /Protocol Name="([^"]+)"/g, "清单 Protocol"), conf.plugins["deep-link"].desktop.schemes.join()],
];
for (const [what, a, b] of pairs) if (a !== b) die(`${what}对不上:清单写的是 ${a},代码里是 ${b}`);

const set = (re, to) => {
  if (!re.test(manifest)) die(`清单里找不到 ${re}`);
  manifest = manifest.replace(re, to);
};
set(/Version="0\.0\.0\.0"/, `Version="${version}"`);
if (trial) set(/<Identity Name="[^"]+" Publisher="[^"]+"/, `<Identity Name="ZhujianTrial" Publisher="CN=ZhujianTrial"`);

// ---- 摆目录 ----
rmSync(LAYOUT, { recursive: true, force: true });
mkdirSync(join(LAYOUT, "Assets"), { recursive: true });
copyFileSync(EXE, join(LAYOUT, "app.exe"));
for (const f of conf.bundle.resources) {
  mkdirSync(dirname(join(LAYOUT, f)), { recursive: true });
  copyFileSync(join(ROOT, "src-tauri", f), join(LAYOUT, f));
}
cpSync(join(SRC, "Strings"), join(LAYOUT, "Strings"), { recursive: true });
writeFileSync(join(LAYOUT, "AppxManifest.xml"), manifest);

// 图标全从 icons/icon.png 现缩。targetsize 那两套(深色 / 浅色)不带底板,任务栏、开始菜单、Alt-Tab 用的就是它们。
const TARGET = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256];
const SCALED = { StoreLogo: 50, Square44x44Logo: 44, Square150x150Logo: 150 };
const iconDir = join(OUT, "icons");
rmSync(iconDir, { recursive: true, force: true });
const sizes = [...new Set([...TARGET, ...Object.values(SCALED).flatMap((n) => [n, n * 2])])];
execFileSync(process.execPath, [join(ROOT, "node_modules/@tauri-apps/cli/tauri.js"), "icon", join(ROOT, "src-tauri/icons/icon.png"), "-o", iconDir, ...sizes.flatMap((n) => ["-p", String(n)])], { cwd: ROOT, stdio: "pipe" });
const icon = (size, name) => copyFileSync(join(iconDir, `${size}x${size}.png`), join(LAYOUT, "Assets", name));
for (const [name, n] of Object.entries(SCALED)) {
  icon(n, `${name}.scale-100.png`);
  icon(n * 2, `${name}.scale-200.png`);
}
for (const n of TARGET) for (const form of ["", "_altform-unplated", "_altform-lightunplated"]) icon(n, `Square44x44Logo.targetsize-${n}${form}.png`);

// ---- 索引 + 打包 ----
const KITS = "C:/Program Files (x86)/Windows Kits/10/bin";
const sdk = existsSync(KITS) ? readdirSync(KITS).filter((v) => existsSync(join(KITS, v, "x64/makeappx.exe"))).sort().at(-1) : undefined;
if (!sdk) die(`没找到 Windows SDK 的 makeappx(${KITS})`);
const tool = (name, args) => {
  try {
    return execFileSync(join(KITS, sdk, "x64", name), args, { cwd: LAYOUT, encoding: "utf8", stdio: "pipe" });
  } catch (e) {
    die(`${name} 失败:\n${e.stdout}${e.stderr}`);
  }
};
const priConfig = join(OUT, "priconfig.xml");
tool("makepri.exe", ["createconfig", "/cf", priConfig, "/dq", "en-US", "/pv", "10.0.0", "/o"]);
// 它默认按语言、按缩放拆成几份(给「拆分包」用的)。我们只有一个包 ⇒ 去掉拆分那一节,全编进一份,不然中文名和高分屏图标没人认。
const cfg = readFileSync(priConfig, "utf8");
if (!/<packaging>[\s\S]*<\/packaging>/.test(cfg)) die("makepri 的配置里没有 <packaging> 那一节了,核一下它现在怎么拆");
writeFileSync(priConfig, cfg.replace(/<packaging>[\s\S]*<\/packaging>/, ""));
tool("makepri.exe", ["new", "/pr", LAYOUT, "/cf", priConfig, "/mn", join(LAYOUT, "AppxManifest.xml"), "/of", join(LAYOUT, "resources.pri"), "/o"]);
rmSync(join(LAYOUT, "Strings"), { recursive: true }); // 字已编进 resources.pri

const sha1 = (p) => createHash("sha1").update(readFileSync(p)).digest("hex").slice(0, 12);
console.log(`exe  sha1 ${sha1(EXE)}  ${statSync(EXE).mtime.toISOString()}  包版本 ${version}`);
if (trial) {
  console.log(`试装目录:${LAYOUT}
装上(PowerShell):Add-AppxPackage -Register "${join(LAYOUT, "AppxManifest.xml")}"
启动:           Start-Process "shell:AppsFolder\\$((Get-AppxPackage ZhujianTrial).PackageFamilyName)!App"
卸掉:           Get-AppxPackage ZhujianTrial | Remove-AppxPackage`);
} else {
  const msix = join(OUT, `zhujian_${conf.version}_x64.msix`);
  tool("makeappx.exe", ["pack", "/d", LAYOUT, "/p", msix, "/o"]);
  console.log(`✓ ${msix}  ${statSync(msix).size} 字节  sha1 ${sha1(msix)}`);
}
