// 朱简 iPhone 版构建入口。只能在 Mac 上跑,要 Xcode 26(⛔ 27 那一支另说:它的模拟器在 GitHub 的机器上画不出网页)。
//
//   node scripts/build-ios.mjs          真机那一支:前端 + Rust 编一遍,不签名、不打包 —— CI 上守「编得过」
//   node scripts/build-ios.mjs --sim    模拟器用的一只 .app,带走查口子(feature `probe`,往 127.0.0.1:9777 发脚本)
//
// ⛔ 走查口子只跟着 `--sim`:它能在页面里跑任意脚本,交给别人的包里不许有。真机那一支编完当场核它不在。
// 选哪份 Xcode:认环境变量 DEVELOPER_DIR;没给就挑 /Applications 里最新的那份 26 —— 不动系统的 xcode-select。
// 签名 / 出商店包还没有(要先有苹果开发者账号),在 #141。

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const iosRoot = join(repoRoot, "ios");
const crateDir = join(iosRoot, "src-tauri");
const apple = join(crateDir, "gen", "apple");
const sim = process.argv.includes("--sim");
const TARGET = sim ? "aarch64-apple-ios-sim" : "aarch64-apple-ios";

const die = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};
const extra = process.argv.slice(2).filter((a) => a !== "--sim");
if (extra.length) die(`不认识的参数:${extra.join(" ")}`);
if (process.platform !== "darwin") die("iPhone 版只能在 Mac 上编(GitHub 的 macos-15 / macos-26,或那台 Mac)。");

const run = (cmd, args, cwd, env = {}) => {
  console.log(`\n$ ${cmd} ${args.join(" ")}   (${cwd.replace(repoRoot, ".") || "."})`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) die(`${cmd} ${args[0]} 没过(退出码 ${r.status})`);
};
const read = (cmd, args, env = {}) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });

const DEVELOPER_DIR =
  process.env.DEVELOPER_DIR ??
  readdirSync("/Applications")
    .filter((n) => /^Xcode.*\.app$/.test(n))
    .map((n) => `/Applications/${n}/Contents/Developer`)
    .map((dir) => ({ dir, v: read("xcodebuild", ["-version"], { DEVELOPER_DIR: dir }).stdout?.match(/Xcode (\d+)\.(\d+)/) }))
    .filter((x) => x.v?.[1] === "26")
    .sort((a, b) => Number(b.v[2]) - Number(a.v[2]))[0]?.dir;
if (!DEVELOPER_DIR) die("没找到 Xcode 26(/Applications/Xcode*.app)。");
console.log(`Xcode:${DEVELOPER_DIR}`);
for (const d of ["android", "ios"]) if (!existsSync(join(repoRoot, d, "node_modules"))) die(`${d}/node_modules 不在:先 (cd ${d} && npm ci)`);
run("rustup", ["target", "add", TARGET], repoRoot);

if (sim) {
  // git 不存空目录,而工程里引着这两个
  for (const d of ["assets", "Externals"]) mkdirSync(join(apple, d), { recursive: true });
  run("npx", ["tauri", "ios", "build", "--debug", "--target", "aarch64-sim", "--ci", "--features", "probe"], iosRoot, { DEVELOPER_DIR, CI: "true" });
  const app = read("find", [join(apple, "build"), "-maxdepth", "5", "-name", "*.app"]).stdout.trim().split("\n")[0];
  if (!app) die("编完了却没找到 .app");
  console.log(`\n✔ 模拟器用的包:${app}`);
} else {
  run("npm", ["run", "build"], iosRoot);
  // 里头的 C(sqlite、ring)照最低系统版本编;不给就按这份 Xcode 的最新系统编,老系统上可能一用到新函数就崩(打包那条路由 Xcode 自己给)
  const IPHONEOS_DEPLOYMENT_TARGET = JSON.parse(readFileSync(join(crateDir, "tauri.conf.json"), "utf8")).bundle.iOS.minimumSystemVersion;
  run("cargo", ["build", "--release", "--lib", "--target", TARGET], crateDir, { DEVELOPER_DIR, IPHONEOS_DEPLOYMENT_TARGET });
  const lib = join(crateDir, "target", TARGET, "release", "libapp_lib.a");
  if (readFileSync(lib).includes("PROBE listening")) die("真机那一支里带着走查口子");
  console.log(`\n✔ 真机那一支编得过(没签名、没打包):${lib}`);
}
