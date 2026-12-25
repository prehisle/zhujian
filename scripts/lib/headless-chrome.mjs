// 起无头 Chrome 都走这里(`copyright-materials.mjs` 除外,它本来就自带一个固定目录)。
//
// ⛔⛔ **每次都给同一个 `--user-data-dir`,别让它用全新的配置。** Chrome 每碰到一份全新的配置,
// 就拿空密码试登一次 Windows(它要记下「这个系统账户有没有设密码」,记在 `Local State` 的
// `password_manager.os_password_*` 里),试一次 = 一条登录失败。不给这个开关 = 每起一次都是全新
// 配置;而 Windows 11 默认 10 分钟内错 10 次就把账户锁 10 分钟。
// 真锁过(2026-12-25):官网多了价格页以后 `check-site-i18n-render` 一趟正好起 10 次,跑一趟就把
// 用户锁在自己的电脑外面。量法 = 读账户的 BadPasswordAttempts(`[ADSI]"WinNT://<机器>/<用户>,user"`,
// 不用管理员):Chrome 159 不给目录每次 +1;给固定目录头一次 +1,以后 +0。
// ⇒ **一次性脚本要起 Chrome,也照样给它一个固定的目录。**
// 应用自己的 WebView2(桌面版、e2e)没有这一步:用过的 profile 里没有那两个字段。
//
// 目录 = 仓根 `.chrome-profile/<名字>/`(不进 git,每棵工作树各一份)。名字一只脚本一个:同一个目录上
// 同时起两次,后一次会把活交给前一次、自己空着手退出(退出码还是 0)。

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function findChrome() {
  const cands = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    // ⚠ 真二进制排在 /usr/bin/google-chrome 前面:那个是发行版包的壳脚本,有台机器上的那只往
    // 命令行里塞了 `--user-data-dir`(空值)与别的开关,--dump-dom 直接报「Multiple
    // targets are not supported in headless mode」。壳脚本的参数不归我们管。
    "/opt/google/chrome/chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const hit = cands.find((p) => existsSync(p));
  if (!hit) {
    console.error("找不到 Chrome。这只工装靠真浏览器干活,没有它就没有结果 —— 用 CHROME=<路径> 指一个。试过:");
    for (const c of cands) console.error(`  ${c}`);
    process.exit(2);
  }
  return hit;
}
const CHROME = findChrome();

/** 起一次无头 Chrome,等它干完。`profile` = 这只脚本自己的名字;`args` 与 `opts` 原样交给 execFileSync。 */
export function headlessChrome(profile, args, opts) {
  return execFileSync(
    CHROME,
    ["--headless=new", "--disable-gpu", `--user-data-dir=${join(root, ".chrome-profile", profile)}`, ...args],
    opts,
  );
}
