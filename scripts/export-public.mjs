#!/usr/bin/env node
// 开源导出:把「拟公开白名单」内的 git 跟踪文件快照复制到公开仓目录。
// 白名单是 fail-closed:新增路径默认不导出,须显式加进 ALLOW 才会公开;
// 每次运行核对被排除的跟踪文件清单(防「以为都公开了」的静默漏配)。
// 用法:node scripts/export-public.mjs [目标目录] [--accept-exclusions]  (默认 ../zhujian-public)
//
// ⭐ 448(ci-plan 阶段 2)把那条「打印的排除清单**逐条过目**」换了形。原因很实:
// 排除清单今天 100+ 条、每轮几乎一模一样,而「每次都要逐条看一遍」的东西人只会越看越快,
// 到最后等于没看 —— 它要防的那件事(**某个本该公开的新文件被默认排除掉了**)恰恰只发生在
// 清单**变了**的那一刻。于是改成与基线 `.export-excluded.json` 比对:
//   · 一模一样  ⇒ 一行带过;
//   · **多出排除项** ⇒ 逐条打印并 **fail-closed 退出**(那正是要人看的那一刻),
//     确认无误后带 `--accept-exclusions` 再跑一趟,把新基线落盘;
//   · 少了排除项(某文件进了 ALLOW、或被删了)⇒ 只提示不拦,同样靠那个开关落基线。
// ⚠ 基线文件**不在 ALLOW 里**(同 `.export-redlines.json`)⇒ 它自己不进公开仓,
//   而它自己也在排除清单里 —— 自指但稳定,别去"修"。
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const acceptExclusions = argv.includes("--accept-exclusions");
// 不认识的开关响亮拒、印用法(backlog 测试与工装 51(p):870 敲 `--help` 想看用法,它照常真跑了)。⛔ 别改回静默吃掉。
{
  const bad = argv.filter((a) => a.startsWith("-") && a !== "--accept-exclusions");
  if (bad.length || argv.filter((a) => !a.startsWith("-")).length > 1) {
    console.error(`不认识的参数 ${(bad.length ? bad : argv).join(" ")} —— 用法:node scripts/export-public.mjs [目标目录] [--accept-exclusions]`);
    process.exit(1);
  }
}
const target = resolve(argv.find((a) => !a.startsWith("--")) ?? join(repoRoot, "..", "zhujian-public"));
// 这道闸守的是「别把自己清空」——下面会把 target 里除 .git 外的东西全删掉。
// ⚠ **按路径分段比,别用裸 `startsWith`**(450 在 Linux 那台真撞上):公开仓的工作副本在
// 那台叫 `/exworkspace/zhujian`,而工作仓叫 `/exworkspace/zhujian-dev` ⇒ 裸字符串前缀
// 判定「工作仓在目标目录里面」**成立**,导出当场被拒。它是**假阳性不是安全洞**(fail-closed
// 那一侧),但它把这台机器整条「导出 → 推公开仓 → CI」的路堵死了。
// ⛔ **而修法本身栽了一次,原样记着**:第一版写的是 `repoRoot.startsWith(target + sep)`,
//    看着对,却把 **`/`** 这一格漏了 —— `resolve("/")` 已经以分隔符结尾,再拼一个就是 `//`,
//    于是 `node scripts/export-public.mjs /` **不再被拒**,当场走进下面那个 `rmSync` 循环
//    (450 的阴性对照真的跑到了那一步;这台没有 root、`/` 又是 root 属主 0755,
//    一个条目都没删成 —— **是环境救的,不是代码救的**)。⇒ 拼分隔符前先看它有没有。
const targetPrefix = target.endsWith(sep) ? target : target + sep;
if (target === repoRoot || repoRoot.startsWith(targetPrefix)) {
  console.error(`目标目录不能是仓库自身或其祖先:${target}`);
  process.exit(1);
}

// 公开白名单(目录以 / 结尾按前缀匹配,其余精确匹配)
const ALLOW = [
  ".github/", "android/", "core/", "e2e/", "ios/", "mobile/", "ohos/", "scripts/", "server/", "site/",
  // 673:两端共用的纯逻辑(第一份 = checklist.ts)。桌面 / 安卓 / 鸿蒙三条构建路都 import 它,
  // 不导出则公开树上三条全红 —— 而闸分支 CI 只有桌面那条会构建前端(测试与工装 99)。
  "shared/",
  "src/", "src-tauri/", "sync-proto/",
  "docs/sync-protocol.md", "docs/design-rules.md", "docs/why-no-framework.md",
  // 385:三道门禁(timing / radius / fs)会 readFileSync 它——§2.2/§2.4/§2.5 那三张表
  // 是**被核对的断言**,不是描述。它不进公开仓,那三道在公开仓的 CI 上就永远 ENOENT
  // (385 探路实测:preflight 红在第五道 check-timing-drift)。内容是纯 UI 规范,无商业/
  // 密钥/服务器信息;用户 2026-08-15 拍板公开。
  "docs/ui-guidelines.md",
  // 646+:面向用户的公开用户指南 —— readme 首屏那句「一件不藏」指的就是它,
  // 不导出的话公开仓 readme 当场多一条死链(copy-plan §6-2)。它是产品说明,
  // 内容与官网 / 商店稿同源,无内部流程、无服务器信息。
  "docs/user-guide.md",
  // 同步/加密核心的接手规范(backlog 代码与结构 62):用户拍「直接放」。它是 sync-protocol 的
  // 「为什么 / 在哪儿」地图,内部文档只点名不链(标「内部文档」),唯一一条链指向 sync-protocol。
  "docs/sync-core-handbook.md",
  // 670:境外那三份协议页产物(`site-app/`)。651 起安卓包把它们**烤进产物**
  // (`android/vite.config.ts` 的 policyAsset 插件,fail-fast:文件不在就拒建),而 CI 在
  // **公开仓**那棵树上构建 —— 不导出,`android-v0.3.40` 那趟就红在 `site-app/privacy.html` 不在
  // (651 之后第一次发安卓版才撞上;闸分支 CI 只 cargo test 安卓壳、不构建 APK,故此前一直看不见)。
  // 内容 = 官网上公开挂着的隐私政策 / 隐私权利 / 用户协议(zhujian.app/privacy.html 那几页),
  // 联系邮箱早已在 readme / user-guide / site/index.html 里公开,红线扫描过零命中。
  // ⛔ 境内那份 `site-cool/` 照旧不导出(国内渠道包只在本机 `--channel-cn` 打,不走 CI)。
  "site-app/",
  // #142:海外安卓商店的店面文字与图。F-Droid 自己来源码仓根的这个目录取(只认发版那棵树)⇒ 得跟着快照出去;
  // 里头全是要贴到商店页上的公开内容。原图与排图脚本(`store-assets/`)照旧不导出。
  "fastlane/",
  "index.html", "notebook.html", "lightbox.html", "package.json", "package-lock.json",
  "tsconfig.json", "vite.config.ts", "readme.md", "readme.en.md", "LICENSE",
  // 713:安全政策。GitHub 只在**仓库根**认它(公开仓那棵树的根就是这儿),不导出 =
  // 仓库页上那枚「Security policy」永远是空的。⛔ 里头只许写已公开的联系邮箱与
  // 已公开的诚实边界,别写内部路径、别写未发布的计划。
  "SECURITY.md",
  ".gitignore", ".gitattributes",
];
// 公开树内容红线:命中即导出失败(个人语境 / 真实局域网网段 / 历史遗留密钥名)。
// 模式清单存在 .export-redlines.json —— 它**不在下面的 ALLOW 里**,故清单本身不进公开仓,
// 这样才敢往里放「真实网段」这类不宜公开的字面量(296:模式写在本文件里时,能公开的只有
// 抓不着真东西的粗规则)。缺文件 / 解析失败 / 空清单一律 fail-closed:宁可发不出去,
// 不可静默地不扫。
function loadRedlines() {
  const p = join(repoRoot, ".export-redlines.json");
  let patterns;
  try {
    patterns = JSON.parse(readFileSync(p, "utf8")).patterns;
  } catch (e) {
    console.error(`红线模式文件读不动,拒绝导出:${p}\n  ${e.message}`);
    process.exit(1);
  }
  if (!Array.isArray(patterns) || patterns.length === 0 || patterns.some((s) => typeof s !== "string")) {
    console.error(`红线模式清单不是非空字符串数组,拒绝导出:${p}`);
    process.exit(1);
  }
  try {
    return new RegExp(patterns.join("|"));
  } catch (e) {
    console.error(`红线模式拼不成正则,拒绝导出:${e.message}`);
    process.exit(1);
  }
}
const FORBIDDEN = loadRedlines();

// ALLOW 里那几条以 `/` 结尾的是**整目录**放行,于是偶尔会有一份「住在放行目录里、却明显不该公开」
// 的文件。DENY 就是给这种逐条挖的洞 —— **它不削弱 fail-closed**:被挖掉的文件照样落进下面的
// 排除清单,基线变了一样要人签字。⛔ 别拿它当「先放行再挑刺」的口子,每条都要写清为什么。
const DENY = [
  // 换机器搬迁工装:它逐条点名作者本机上私钥/凭据的落点(~/.tauri 那几把、memory 目录)。
  // 对开源用户零用处,对旁人则是一张「钥匙都放在哪」的清单 ⇒ 不公开。
  "scripts/migrate-machine.mjs",
  // 开会话状态钩子 / 一次性迁移脚本:⚠ 与上一条的理由**不同** —— 那条是"不该公开",这两条是"公开了也没法用":
  // 前者比的是 `origin/master`(公开仓只有 `main`)、挂它的 `.claude/settings.json` 本来就不在 ALLOW 里;
  // 后者读的 `docs/backlog.md` 不在 ALLOW 里、写的是私有仓 Issues。⛔ 别把它读成"内部工装一律不公开" ——
  // `run-on-desktop.ps1` / `lib/win-desktop.cs` 同样是内部工装,
  // 但它们跑的是这个项目自己的 e2e,对着公开仓那棵树是成立的,故照旧公开。
  "scripts/session-start.mjs",
  "scripts/migrate-backlog-to-issues.mjs",
  // 同一类"公开了也没法用":只跑私有仓那份 `mcp/` 与 `pay/`(不在 ALLOW 里),job 上还有 `if: github.repository == 'prehisle/zhujian-dev'`。
  ".github/workflows/mcp.yml",
  ".github/workflows/pay.yml",
  // 576:`zhujian.cool` 境内备案站那两支。理由是**第一类**(不该公开,不是"没法用"):
  // 生成器里写着备案主体的**实名与联系邮箱**(`FILL`),发布脚本里写着**境内服务器的
  // root 地址与站根路径**。⚠ 那些值最终会印在公开网页上,但「印在自己网站的页脚」与
  // 「躺在一个开源仓里可被全量检索」是两件事;服务器地址则从头到尾不该出去。
  // ⛔ 别因为「反正网站上有」就把它们放行。
  "scripts/build-site-cool.mjs",
  "scripts/deploy-site-cool.mjs",
  // 811:境外站那支。地址从 `docs/deploy.md` 读(那份不在 ALLOW 里 ⇒ 公开了也没法用),还写着站根与备份路径。
  "scripts/deploy-site-app.mjs",
  // #154:收反馈、回信那支。写着境外服务器的 root 地址和两边放反馈的目录(第一类),公开了也没法用。
  "scripts/feedback.mjs",
  // 按账户号开通那支。同样写着境外服务器的 root 地址和令牌放在哪。
  "scripts/grant.mjs",
  // 发版最后一段、从开发机传安装包那支(#164)。同样写着境外服务器的 root 地址。
  "scripts/release-push.mjs",
];

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot })
  .toString("utf8").split("\0").filter(Boolean);
const allowed = tracked.filter(
  (p) => !DENY.includes(p) && ALLOW.some((a) => (a.endsWith("/") ? p.startsWith(a) : p === a)),
);
const excluded = tracked.filter((p) => !allowed.includes(p));

// 清空目标(保留其 .git,公开仓自身历史不动)
mkdirSync(target, { recursive: true });
for (const entry of readdirSync(target)) {
  if (entry === ".git") continue;
  rmSync(join(target, entry), { recursive: true, force: true });
}

let copied = 0;
for (const rel of allowed) {
  const dst = join(target, rel);
  mkdirSync(dirname(dst), { recursive: true });
  cpSync(join(repoRoot, rel), dst);
  copied++;
}

// 内容红线扫描(只扫小于 2MB 的文件,二进制按 utf8 宽松解码——正则命中率只增不减)
const hits = [];
for (const rel of allowed) {
  // 扫描器自身也扫(296 起模式外置,它不再含红线字面量,那条豁免随之取消)
  const dst = join(target, rel);
  if (statSync(dst).size > 2 * 1024 * 1024) continue;
  if (FORBIDDEN.test(readFileSync(dst, "utf8"))) hits.push(rel);
}

console.log(`已导出 ${copied} 个文件 → ${target}`);

if (hits.length) {
  console.error(`\n❌ 内容红线命中,导出树不可发布:`);
  for (const p of hits) console.error(`  - ${p}`);
  process.exit(1);
}
console.log("内容红线扫描通过。");

// ---- 排除清单与基线比对(448 起,替代「每轮逐条过目」)----------------------------
const baselinePath = join(repoRoot, ".export-excluded.json");
let baseline = null;
try {
  const raw = JSON.parse(readFileSync(baselinePath, "utf8"));
  if (Array.isArray(raw?.excluded) && raw.excluded.every((s) => typeof s === "string")) {
    baseline = new Set(raw.excluded);
  }
} catch {
  // 缺文件 / 解析不动 ⇒ 当作"没有基线",走下面 fail-closed 那支要人签一次字。
}

const nowSorted = [...excluded].sort();
const added = baseline ? nowSorted.filter((p) => !baseline.has(p)) : nowSorted;
const removed = baseline ? [...baseline].filter((p) => !excluded.includes(p)).sort() : [];

function writeBaseline() {
  writeFileSync(
    baselinePath,
    `${JSON.stringify(
      {
        note: "export-public.mjs 的排除清单基线:白名单外、故不进公开仓的跟踪文件。变了才提醒,新增即 fail-closed。改它的唯一正当方式是 `node scripts/export-public.mjs --accept-exclusions`。",
        excluded: nowSorted,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

if (!baseline) {
  console.error(`\n❌ 读不到排除清单基线 ${baselinePath} —— 这是第一次,得有人签一次字。`);
  console.error(`   白名单外的跟踪文件共 ${nowSorted.length} 个:`);
  for (const p of nowSorted) console.error(`  - ${p}`);
  if (!acceptExclusions) {
    console.error(`\n   逐条确认「这些确实都不该公开」之后,重跑一次并带上 --accept-exclusions。`);
    process.exit(1);
  }
  writeBaseline();
  console.log(`\n✅ 已落基线 → ${baselinePath}(${nowSorted.length} 条)`);
} else if (added.length === 0 && removed.length === 0) {
  console.log(`排除清单与基线一致(${nowSorted.length} 条,未导出的跟踪文件)。`);
} else {
  if (removed.length) {
    console.log(`\nℹ 少了 ${removed.length} 条排除项(进了 ALLOW,或文件被删):`);
    for (const p of removed) console.log(`  - ${p}`);
  }
  if (added.length) {
    console.error(`\n❌ 多出 ${added.length} 条排除项 —— **这就是要你看一眼的那一刻**:`);
    for (const p of added) console.error(`  - ${p}`);
    console.error(`   逐条问一句「它该公开吗」:该公开就把路径加进本脚本的 ALLOW;`);
    console.error(`   确实不该公开,就带 --accept-exclusions 再跑一趟把新基线落盘。`);
  }
  if (!acceptExclusions) process.exit(added.length ? 1 : 0);
  writeBaseline();
  console.log(`\n✅ 已落新基线 → ${baselinePath}(${nowSorted.length} 条)`);
}
