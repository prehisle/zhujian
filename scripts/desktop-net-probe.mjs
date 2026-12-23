// 桌面版(Windows)自己会不会往外连:起一只全新的,量画界面那个组件发过的每一个网络请求。
//
// 官网首页、「安全」页和隐私政策都写着「不开同步时只连 zhujian.app 查新版本」。这句话不只看我们的代码:界面由 Windows 自带的
// WebView2 组件显示,它自己会在后台连微软取实验配置、查部件更新(#126)。现在靠两个启动参数关掉(lib.rs::WEBVIEW2_ARGS),
// 而微软写明这类参数「随时可能去掉或改掉」⇒ **每次发桌面版前跑一遍**,量要发的那只 exe。
//
// 跑法(约 2 分钟;起在隔离桌面上,不占用户的屏):
//   npm run tauri -- build --no-bundle
//   node scripts/desktop-net-probe.mjs [--exe <路径>] [--secs 120]
// 退出码:0 = 一个对外请求都没有 / 1 = 有(逐条印)/ 2 = 没量成。
//
// 怎么量:空库 + 空的组件目录,让组件把自己的网络日志写到盘上(`--log-net-log`),到点读它。
// ⚠ 时长别往短了调:查部件更新那一路要到第 63 秒才出去。
// ⚠ 只管组件那一半。`app.exe` 自己连哪儿是我们写的(查更新 + 同步),看代码就知道。
// 阴性对照(2026-12-23):拿改之前那只 exe 跑 ⇒ 退出码 1,`config.edge.skype.com` 与 `edge.microsoft.com` 两条都点名。
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const exe = resolve(arg("--exe", join(root, "src-tauri/target/release/app.exe")));
const secs = Number(arg("--secs", 120));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const giveUp = (why) => {
  console.error(`没量成:${why}`);
  process.exit(2);
};
if (process.platform !== "win32") giveUp("WebView2 只在 Windows 上");

console.log(`量的是 ${exe}\n  sha1 ${createHash("sha1").update(readFileSync(exe)).digest("hex").slice(0, 12)} · 编于 ${statSync(exe).mtime.toISOString()}`);

const dir = mkdtempSync(join(tmpdir(), "zj-net-probe-"));
const profile = join(dir, "profile");
const netlog = join(dir, "netlog.json");
const host = spawn(
  "powershell",
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "scripts/run-on-desktop.ps1"), "-Desktop", "zje2e", "-CommandLine", `"${exe}"`],
  {
    stdio: "ignore",
    env: {
      ...process.env,
      YS_DB_PATH: join(dir, "probe.sqlite3"),
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--log-net-log=${netlog} --net-log-capture-mode=Default`,
    },
  },
);

/** 只认这一趟自己起的:组件进程的命令行里带着这趟的目录,它的爹就是那只 app.exe。 */
const mine = () => {
  const q = "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress";
  const all = JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command", q], { encoding: "utf8", maxBuffer: 1 << 26 }).trim() || "[]");
  return [].concat(all).filter((p) => (p.CommandLine ?? "").includes(profile));
};
const kill = (pid) => {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* 已经走了 */
  }
};

console.log(`开着 ${secs} 秒……`);
await sleep(secs * 1000);
const web = mine();
const ids = new Set(web.map((p) => p.ProcessId));
const browser = web.find((p) => !ids.has(p.ParentProcessId));
if (browser) kill(browser.ParentProcessId);
await sleep(2000);
for (const p of mine()) kill(p.ProcessId);
host.kill();
if (!browser) giveUp("没见到这一趟的组件进程(app 没起来?)");

let log;
try {
  const raw = readFileSync(netlog, "utf8");
  try {
    log = JSON.parse(raw);
  } catch {
    log = JSON.parse(raw.trimEnd().replace(/,$/, "") + "]}"); // 进程是杀掉的,日志少一个收尾
  }
} catch (e) {
  giveUp(`网络日志读不出来(${e.message})`);
}
const asked = new Map();
for (const e of log.events) {
  const url = e.params?.url;
  if (typeof url !== "string" || !/^(https?|wss?):/.test(url)) continue;
  const u = new URL(url);
  asked.set(u.host + u.pathname, (asked.get(u.host + u.pathname) ?? 0) + 1);
}
const inside = [...asked.keys()].filter((k) => /^(tauri|ipc|asset)\.localhost\//.test(k));
const outside = [...asked.keys()].filter((k) => !inside.includes(k));
if (inside.length === 0) giveUp("日志里连自己的页面都没有,记的不是这一趟");

for (let i = 0; i < 40; i++) {
  try {
    rmSync(dir, { recursive: true, force: true });
    break;
  } catch {
    await sleep(500); // 组件进程刚杀掉,还占着目录一小会儿
  }
}
console.log(`参数:${(browser.CommandLine.match(/--disable-[\w-]+(=[^ ]*)?/g) ?? []).join(" ")}`);
console.log(`应用自己的页面与命令 ${inside.length} 种;往外的请求 ${outside.length} 种`);
for (const k of outside) console.log(`  ✗ ${k}`);
console.log(outside.length ? "结论:它自己往外连了 —— 和我们写的不符,先别发" : "结论:一个往外的请求都没有");
process.exitCode = outside.length ? 1 : 0;
