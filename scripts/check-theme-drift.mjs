#!/usr/bin/env node
// 设计令牌漂移门禁:同一枚令牌写在几份文件里的,必须逐字对齐。
//
//   颜色:shared/palettes.css —— 真相源。五套配色,电脑、手机两端都直接引它,不抄;
//         官网是单独部署的静态页,引不到它,抄的是默认那套「朱墨」⇒ 核的就是这份抄本。
//   字体 / 圆角 / 字号:桌面 src/theme.css(真相源)、安卓 android/index.html、官网 site/index.html 各一份。
//
// 五套之间谁也不抄谁,这里只拿朱墨去比;别的四套键齐不齐、写没写错形,scripts/lib/palettes.mjs 读的时候就抛;
// 看不看得清归 check-contrast。
//
// # 它挡的是什么(有真判例)
//
// `--font-serif` 在官网上从上线第一笔(94)起就把 `SimSun` 和 `Songti SC` 的顺序写反了,
// 而客户端那份从建仓起没变过 —— **两者从未一致过,三年没人发现**。同时装了两种宋体的
// 机器上官网与 app 的想法原文字体不是同一个。327 那轮做三份比对时才量出来,同轮改齐。
//
// 用法:node scripts/check-theme-drift.mjs
// 全对齐 = 退出 0;漂移 / 未登记的令牌 / 点名的文件缺失 = 非零响亮。
// 发版门禁之一(与 check-lock-drift 并列,见 docs/dev-and-testing.md 与 skill zhujian-ops)。

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultPalette } from "./lib/palettes.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 暗色档的两种挂法。客户端由 theme-mode 单点写 data-theme 属性(明暗三档要它);
 * 官网没有那一层,直接 @media 跟随系统。**两种都主动去找**,找到哪种算哪种。
 */
const DARK_FORMS = [':root[data-theme="dark"]', "@media (prefers-color-scheme: dark)"];

/**
 * 四份令牌表(「配色表」由 lib/palettes.mjs 读,别的三份就地解析)。`dark` = 这一份**应该**有暗色档 —— 它是个会被核对的断言,不是配置:
 * 声称有却找不到、或声称没有却找得到,两个方向都红。
 *
 * ⚠ 336 修正:官网原登记为 `dark: false`,理由写「刻意不做明暗三档」。**三档**
 * (自动/亮/暗 用户可选)确实没有 —— 那要偏好持久化;但它**有暗色档**。于是官网那
 * 12 个暗色令牌从上线起没被任何门禁看过(今天碰巧还对齐,靠的是运气不是这道闸)。
 * 同轮的阴性对照还量出:光把这里改对不够 —— 旧版把 `dark:false` 当**配置**用,谁翻
 * 回去都不会响。所以现在两个方向都核。
 */
const SOURCES = [
  { name: "配色表", file: "shared/palettes.css", dark: true, read: defaultPalette },
  { name: "桌面", file: "src/theme.css", dark: true }, // 只剩阴影与分段选择器分明暗
  { name: "安卓", file: "android/index.html", dark: false },
  { name: "官网", file: "site/index.html", dark: true },
];

const ALL = SOURCES.map((s) => s.name);
const COLOR = ["配色表", "官网"]; // 颜色
const SHAPE = ["桌面", "安卓", "官网"]; // 字体 / 圆角 / 字号
const APPS = ["桌面", "安卓"]; // 两个客户端(官网除外)

// 全部令牌的登记表。**新增令牌 = 这里加一行**,否则门禁当场拒(逼人当场决定它归谁)。
//   in   —— 哪几份**应该**有它;不是 COLOR / SHAPE 整组的必须写 why
//   dark —— 暗色档要不要也定义一份(实际比对的份集 = in ∩ 支持暗色的份)
const TOKENS = [
  // ---- 颜色:官网抄「朱墨」的那几枚,逐字相同 ----
  ...["--paper", "--raised", "--sunken", "--ink", "--ink-soft", "--ink-faint", "--line", "--line-strong",
    "--seal", "--on-seal", "--seal-tint", "--seal-line"].map((name) => ({ name, in: COLOR, dark: true })),

  // ---- 颜色:只有应用用得着的(官网没有这几种东西) ----
  ...[
    [["--seal-ink", "--seal-ink-on-seal-tint"], "主色当字用,和压在选中底上的那枚;官网的链接靠下划线认、没有选中的药丸"],
    [["--tick", "--due", "--due-on-tint"], "勾过的方框、过期的日子;官网没有清单和看板"],
    [["--side", "--side-on", "--side-on-ico", "--bar"], "电脑侧栏与手机顶栏的底"],
    [["--paper-veil", "--ink-veil"], "手机上两层半透明(底栏、按下去那一下)。写成现成的 rgba,⛔ 别改回 color-mix:老手机的网页部件不认,整条作废"],
    [["--bad", "--on-bad", "--bad-ink", "--bad-tint", "--bad-tint-strong", "--bad-line"], "报错与删除;官网没有"],
    [["--ok", "--ok-tint", "--ok-tint-strong"], "连着 / 成功,与长文比对里新增的那段;官网没有"],
    [["--tag-red", "--tag-amber", "--tag-olive", "--tag-green", "--tag-blue", "--tag-violet", "--tag-pink", "--tag-grey"], "标签的八个颜色(shared/tag-paint.ts);官网没有标签"],
  ].flatMap(([list, why]) => list.map((name) => ({ name, in: ["配色表"], dark: true, why }))),
  ...["--side-ink", "--side-soft", "--side-faint", "--side-line", "--side-on-ink", "--side-ok", "--side-bad"].map((name) => ({
    name, in: ["配色表"], dark: false, why: "侧栏里的字与线:从别的令牌推出来,跟着明暗自己翻;只有「花青,深侧栏」改写",
  })),

  // ---- 字体:三份同字栈;暗色不重定义(字体与明暗无关) ----
  { name: "--font-sans", in: SHAPE, dark: false },
  { name: "--font-serif", in: SHAPE, dark: false },

  // ---- 圆角阶(341):三份同阶;暗色不重定义(几何与明暗无关) ----
  // 用法那一层由 `scripts/check-radius-drift.mjs` 管(这道只核定义)。
  { name: "--radius-xs", in: SHAPE, dark: false },
  { name: "--radius-sm", in: SHAPE, dark: false },
  { name: "--radius-md", in: SHAPE, dark: false },
  { name: "--radius-lg", in: SHAPE, dark: false },
  { name: "--radius-pill", in: SHAPE, dark: false },
  { name: "--radius-circle", in: SHAPE, dark: false },

  // ---- 字号阶(342):三份同阶;暗色不重定义(字号与明暗无关) ----
  // 用法那一层由 `scripts/check-fs-drift.mjs` 管(这道只核定义)。
  // 最小档 12px 不是随手取的:它就是 §2.2 第一条「信息性文字最小 12px」,阶下无档。
  { name: "--fs-12", in: SHAPE, dark: false },
  { name: "--fs-13", in: SHAPE, dark: false },
  { name: "--fs-14", in: SHAPE, dark: false },
  { name: "--fs-15", in: SHAPE, dark: false },
  { name: "--fs-16", in: SHAPE, dark: false },
  { name: "--fs-17", in: SHAPE, dark: false },
  { name: "--fs-18", in: SHAPE, dark: false },
  { name: "--fs-20", in: SHAPE, dark: false },
  { name: "--fs-24", in: SHAPE, dark: false },
  { name: "--fs-30", in: SHAPE, dark: false },

  // ---- 各端专用 / 尚未铺到的:逐条写明归谁、为什么 ----
  {
    name: "--focus-ring",
    in: ["桌面"],
    dark: false,
    why: "键盘焦点圈(918):只有桌面有键盘焦点那套;值是 color-mix(var(--ink-soft)) 挂 :root、随暗色档的 --ink-soft 自己翻,不另写暗色份",
  },

  {
    name: "--float-shadow",
    in: ["桌面", "官网"],
    dark: true,
    why: "浮在别的东西上面的才有阴影(菜单、对话框、官网的小纸条);安卓的浮层贴边或全屏,不做悬浮投影",
  },
  {
    name: "--slip-shadow",
    in: ["桌面"],
    dark: true,
    why: "快捷记一笔那只小窗的投影,照它的窗口留边算的;别的端没有这只窗",
  },
  // 英文档的界面字(C6 / 用户面 127),三份各经一条 `:root:lang(en)` 接进 --font-sans。
  // ⚠ 那条转接不在本闸的解析面里(只读 :root 与暗色档),只核值 ⇒ 值必须住 :root,⛔ 别把字面栈写进 :lang 块。
  {
    name: "--font-sans-en",
    in: SHAPE,
    dark: false,
  },
  {
    name: "--font-brush",
    in: ["官网"],
    dark: false,
    why: "楷体品牌字面,只用在官网标题(app 内不做第三层字面,界面里楷体可读性差)",
  },
  {
    name: "--wrap",
    in: ["官网"],
    dark: false,
    why: "官网单页的内容区最大宽度,是布局尺寸不是颜色令牌;app 侧宽度由窗口/屏幕定",
  },
  {
    name: "--font-display",
    in: ["官网"],
    dark: false,
    why: "官网改版(site-redesign-plan 1a)的标题字体:自托管的霞鹜文楷子集,认不到时退系统楷体。\
app 两端不装网页字体(界面字走系统黑体),故只官网有",
  },
  {
    name: "--bezel",
    in: ["官网"],
    dark: true,
    why: "官网手机截图外那圈机身色(site-redesign-plan 1b):画的是一台黑色手机,不是纸面。暗色档另给一个\
比纸面亮一级的深灰(progress-log 896)—— 亮档那枚正好等于暗档的 --paper,不换的话机身在暗色页上隐形。\
app 里没有「截图里的手机」这种东西",
  },
  // 官网首页「承诺」那块深色带(site-redesign-plan 2b)。两档都是深底,暗色档再深一级 ⇒ 前景也得是同族
  // 令牌(借 --ink 的话暗色档里墨是浅的,会变成浅字压浅底以外的另一种错配)。app 里没有这种整条深色带。
  ...["--band", "--band-ink", "--band-soft", "--band-line"].map((name) => ({
    name,
    in: ["官网"],
    dark: true,
    why: "官网首页「承诺」深色带的底 / 字 / 次级字 / 分隔线(改版 2b),两档都深、暗色档再深一级",
  })),
  {
    name: "--btn",
    in: APPS,
    dark: false,
    why: "次要按钮的底:压在纸上 = --raised,压在白卡 / 白面板上的容器就地换成一层淡墨。官网的次要按钮只有两处,直接写",
  },
  ...["--seal-hover", "--bad-hover"].map((name) => ({
    name, in: ["桌面"], dark: false, why: "实心钮的悬停:主色往纸面退一点,color-mix 推出来、随明暗自己翻。手机没有悬停,官网用透明度",
  })),
  { name: "--seg", in: ["桌面"], dark: false, why: "分段选择器那条槽;手机同一件事用 --ink-veil(老网页部件不认 color-mix)" },
  { name: "--seg-on", in: ["桌面"], dark: true, why: "分段选择器选中那格:白天是白,夜里往亮处浮;手机那份在控件自己身上写" },
  {
    name: "--card-tint-a",
    in: ["安卓"],
    dark: false,
    why: "卡片颜色那层淡底的浓度(16%)。桌面同一件事是 board.css 里 color-mix 的 18%;⛔ 别把两端的数「对齐」—— 手机单列整屏宽,同浓度读起来更重",
  },
  // 官网那两层半透明(顶栏、选中的字)是写死的 rgba:官网是**任意手机浏览器**打开的,含 var() 的 color-mix 在老引擎上整条作废、不回退。
  // ⛔ 别复用 --paper-veil 这个名字:浓度不同(82% / 95%),同名不同值会让这道闸看不见它们。
  {
    name: "--topbar-veil",
    in: ["官网"],
    dark: true,
    why: "官网吸顶栏那层「纸纱」= --paper 带 82% alpha(安卓同族那枚是 95%,⛔ 别互相对齐)。\
⛔ 别改回 `color-mix(… var(--paper) …)`:\
含 var() 的值到**计算期**才失败(IACVT)⇒ 属性归 unset、⛔ 不回退到前一条兜底。而官网是**任意手机\
浏览器**打开的(Chrome ≤110 / Safari ≤16.1 / 微信 X5 那一族都不认 color-mix)—— 84 量出来:退成\
unset 之后顶栏是**字叠字**,同屏最大色差 208/255(2x 设备像素)。桌面/安卓的顶栏各有自己的一份",
  },
  {
    name: "--seal-select",
    in: ["官网"],
    dark: true,
    why: "官网选区底 = --seal 带 26% alpha(比 --seal-tint 深一档,理由见桌面 src/theme.css\
那条 ::selection 注释)。⚠ 退成 unset 时选区底是 **transparent 而不是 UA 默认蓝** ⇒ 选中了看不出来,\
这一处是**功能**不是装饰。桌面那份 ::selection 今天仍写着 color-mix —— 它跑在 WebView2(常青)上,\
不在 84 的面内,⛔ 别顺手改成引这个官网令牌",
  },
  {
    name: "--shot-veil",
    in: ["官网"],
    dark: false,
    why: "官网「点开看大图」那层浮层的遮罩底(653)。⛔ **刻意不随明暗档翻面**,所以 dark:false ——\
它压的是截图不是纸面,亮色档下翻成浅色 = 图与底糊在一起、也不再有「这是一层浮层」的信号。\
值与桌面客户端那只看大图窗(src/lightbox.css 的 .img-lightbox)逐字相同;桌面那处今天是**写死**的、\
不是令牌,⛔ 别为了对齐把它改成引这一枚 —— 两个工程各自独立部署,官网引不到 src/ 的 CSS",
  },
  {
    name: "--sat",
    in: ["安卓"],
    dark: false,
    why: "状态栏让位那一格的高度(用户面 83)。默认值是 `env(safe-area-inset-top)`,安卓壳里\
由原生下发的状态栏真值覆盖 —— ⛔ 别直接用 env():Chromium 把 safe-area 映到**显示屏挖孔**、\
不是状态栏,没挖孔的机器上它恒 0,顶栏会压着系统时钟。与 --wrap / --wc-w 同族:布局尺寸不是颜色\
令牌,故 dark:false。桌面/官网不在系统栏底下画东西",
  },
  {
    name: "--keys",
    in: ["安卓"],
    dark: false,
    why: "屏幕底部系统那三个键(返回 / 主页 / 最近)的高。安卓壳原生下发,手势导航的机器与别的端恒 0。\
布局尺寸不是颜色令牌,同 --sat",
  },
  {
    name: "--sab",
    in: ["安卓"],
    dark: false,
    why: "底边让位那一格的高度 = 手势条(env)与系统三个键(--keys)取大的。布局尺寸不是颜色令牌,同 --sat",
  },
  {
    name: "--wc-w",
    in: ["桌面"],
    dark: false,
    why: "单颗自绘窗控按钮的宽(notebook 壳 .wc)。344 收:此前 46px 写在壳里、而各视图头\
「右侧躲开 3×46=138px」那笔账只存在于三处复制的注释里,窗控加宽会让视图头静默钻底。\
安卓/官网没有自绘窗控。与 --wrap 同族:布局尺寸不是颜色令牌",
  },
  {
    name: "--winctl-dead",
    in: ["桌面"],
    dark: false,
    why: "窗控死区 = calc(3 × --wc-w) = 138px,四个视图头的右 padding 从它派生(+ 各自的\
呼吸量)。派生常量不是审美值 —— 344 有意只把这类跨文件派生约束收成令牌,间距不建阶\
(判据分析见 progress-log 344)",
  },
  {
    name: "--gut",
    in: ["桌面"],
    dark: false,
    why: "一页的左右留白:页头、筛选条、正文共用一份,宽窗口居中时各页在 controls.css 里改它。布局尺寸不是颜色令牌,同 --winctl-dead",
  },
  {
    name: "--nav-clear",
    in: ["安卓"],
    dark: false,
    why: "悬浮层给底栏让出的高度(64px 眼估余量,实高约 57px+安全区):此前 body 底 padding /\
更新条 / 确认条三处各写死一份、上次底栏改高人工追改过一轮。与 --winctl-dead 同族:跨处派生\
约束收成令牌(344 的形)。FAB 走 ResizeObserver 实测的 --nav-h,两套的合并待拍板",
  },
  {
    name: "--content-max",
    in: ["安卓"],
    dark: false,
    why: "511:宽屏(平板 / 横屏)上内容列的上限宽(775 起 960px,此前 640)。四处布局(#filterbar / #timeline /\
.sync / .compose)加 FAB 的右偏移都从它派生 —— 同 --nav-clear / --winctl-dead 那一族的判据:\
**跨处派生的约束才收成令牌**,不是审美值(间距仍不建阶)。⭐ 它不是断点:窄屏上 max-width \
压根不生效、auto 边距解出 0,手机竖屏一像素不变(实测 360/412 两档:宽度==可用宽、边距 0px、\
FAB 恰 16px,跑手 scripts/cdp-acceptance-wide-column.mjs)。⛔ 只在安卓那份 —— 桌面走的是\
容器查询(504)与侧栏折叠(501),不是同一套机制;鸿蒙壳共用安卓这棵前端树,故自动吃到",
  },
  {
    name: "--wide",
    in: ["安卓"],
    dark: false,
    why: "「现在是不是宽屏」给 JS 的读数(tablet-plan:断点只写在 CSS 一处 ⇒ 窄 0 / 宽 1,由 android/index.html \
「宽屏」那段 @media 翻,main.ts::isWide 读它)。不是颜色也不是尺寸,是一面旗子;住 :root 是为了在这里被登记、\
改名时两头一起红。桌面不按视口宽换排法(504 起是容器查询),官网没有 JS 要问这件事",
  },
  {
    name: "--tall",
    in: ["安卓"],
    dark: false,
    why: "「此刻的视口是不是高屏」(宽屏且高 ≥ 600,tablet-plan 格 4:三座底部层浮在屏中)给 JS 的读数,同 --wide 一面旗子,\
由「宽屏」那段 @media 里套的那层翻,main.ts::isTall 读它、打 body.tallscreen(键盘起着时沿用上一次的判断)。\
桌面与官网没有底部层",
  },
];

// ---- 解析 ---------------------------------------------------------------------------

/** 取出 `选择器 { … }` 那一块的块体(花括号配平);找不到返回 null。 */
function blockBody(src, selector) {
  const at = src.indexOf(selector);
  if (at === -1) return null;
  const open = src.indexOf("{", at);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  // 配不平 = 看不懂的形状,一律响亮(别猜)。
  throw new Error(`${selector} 的 { 没有配平的 } —— 解析器看不懂这个形状`);
}

/** 一份文件里的令牌:{ light, dark, darkForm }。值做空白折叠后逐字比对。 */
function tokensOf(text, file) {
  const pick = (body) => {
    const bag = {};
    if (body === null) return bag;
    for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      bag[m[1]] = m[2].trim().replace(/\s+/g, " ");
    }
    return bag;
  };
  // `:root {` 与 `:root{` 两种写法都认。
  const lightBody = blockBody(text, ":root {") ?? blockBody(text, ":root{");
  if (lightBody === null) throw new Error(`${file} 里找不到 :root { … } 块 —— 令牌表搬走了?`);
  // 两种挂法都探,别听登记表说 —— 「这份有没有暗色档」自己就是要被核的那件事。
  for (const form of DARK_FORMS) {
    let darkBody = blockBody(text, form);
    if (darkBody === null) continue;
    if (form.startsWith("@media")) {
      darkBody = blockBody(darkBody, ":root {") ?? blockBody(darkBody, ":root{");
    }
    const dark = pick(darkBody);
    if (Object.keys(dark).length > 0) return { light: pick(lightBody), dark, darkForm: form };
  }
  return { light: pick(lightBody), dark: {}, darkForm: null };
}

// ---- 门禁 ---------------------------------------------------------------------------

const problems = [];
const parsed = new Map();

for (const s of SOURCES) {
  // 缺文件不吞:点名的文件必须在(fail-fast,别让门禁静默变窄)。
  const own = s.read?.();
  const t = own ? { ...own, darkForm: "暗色那一块" } : tokensOf(readFileSync(resolve(root, s.file), "utf8"), s.file);
  // 反向探针:哪份都不该解析出空表。正则或选择器写错时这一条第一个响。
  if (Object.keys(t.light).length === 0) {
    problems.push(`${s.name}(${s.file})的 :root 里一个令牌都没解析到 —— 提取器失灵,不是那里真的空着`);
  }
  // `dark` 是断言不是配置,两个方向都核 —— 336 的阴性对照证明:只把登记改对不够,
  // 旧版把它当配置用,谁翻回 false 都不会响,那 12 个暗色令牌就又静默出局了。
  if (s.dark && t.darkForm === null) {
    problems.push(`${s.name}(${s.file})登记为有暗色档,却两种挂法(${DARK_FORMS.join(" / ")})都没找到`);
  }
  if (!s.dark && t.darkForm !== null) {
    problems.push(
      `${s.name}(${s.file})登记为没有暗色档,却在 ${t.darkForm} 里找到了 ` +
        `${Object.keys(t.dark).length} 个暗色令牌 —— 那它们从来没被比对过,改登记表`,
    );
  }
  parsed.set(s.name, t);
}

const registered = new Set(TOKENS.map((t) => t.name));

// ① 登记表自身的卫生:名字不重、非全集的必须写理由、in 里的名字得是真的份。
const seen = new Set();
for (const tk of TOKENS) {
  if (seen.has(tk.name)) problems.push(`TOKENS 里 ${tk.name} 出现了两次`);
  seen.add(tk.name);
  for (const who of tk.in) {
    if (!ALL.includes(who)) problems.push(`${tk.name} 的 in 里有不存在的份「${who}」`);
  }
  if (tk.in !== COLOR && tk.in !== SHAPE && !tk.why?.trim()) {
    problems.push(`${tk.name} 不是整组都有,却没写 why —— 空理由 = 没想过,不许过`);
  }
  if (tk.in.length === 0) problems.push(`${tk.name} 的 in 是空的 —— 那它什么都不守,删掉它`);
}

// ② 文件里出现但没登记的令牌 = 红(逼人当场决定它归谁,而不是又长出第四处漂移点)。
for (const s of SOURCES) {
  const t = parsed.get(s.name);
  for (const mode of ["light", "dark"]) {
    for (const name of Object.keys(t[mode])) {
      if (!registered.has(name)) {
        problems.push(
          `${s.name}(${s.file})的${mode === "light" ? "亮色" : "暗色"}档里有未登记的令牌 ${name}` +
            ` —— 新令牌要在 scripts/check-theme-drift.mjs 的 TOKENS 里登记(它归哪几份、为什么)`,
        );
      }
    }
  }
}

// ③ 该有的必须有且逐字相等;不该有的必须没有。
for (const tk of TOKENS) {
  for (const mode of ["light", "dark"]) {
    if (mode === "dark" && !tk.dark) {
      // 声明「暗色不重定义」的令牌,任何一份都不许偷偷定义一个暗色值(那是隐形分叉)。
      for (const s of SOURCES) {
        if (parsed.get(s.name).dark[tk.name] !== undefined) {
          problems.push(
            `${tk.name} 登记为「暗色不重定义」,但 ${s.name} 的暗色档里定义了它` +
              ` —— 要么改登记表(dark: true),要么删掉那一行`,
          );
        }
      }
      continue;
    }
    // 实际该有它的份 = in ∩(亮色所有份 / 暗色则再 ∩ 支持暗色的份)
    const expect = SOURCES.filter(
      (s) => tk.in.includes(s.name) && (mode === "light" || s.dark),
    ).map((s) => s.name);
    const values = new Map();
    for (const s of SOURCES) {
      const v = parsed.get(s.name)[mode][tk.name];
      const should = expect.includes(s.name);
      if (should && v === undefined) {
        problems.push(`${tk.name}(${mode === "light" ? "亮色" : "暗色"})在 ${s.name} 里缺失,登记表说它该有`);
      } else if (!should && v !== undefined) {
        problems.push(
          `${tk.name}(${mode === "light" ? "亮色" : "暗色"})出现在 ${s.name} 里,登记表说它不该有` +
            (tk.why ? `(理由:${tk.why})` : "") +
            ` —— 要么把 ${s.name} 加进 in,要么删掉那一行`,
        );
      } else if (should) {
        values.set(s.name, v);
      }
    }
    const uniq = [...new Set(values.values())];
    if (uniq.length > 1) {
      const lines = [...values.entries()].map(([n, v]) => `      ${v}   ← ${n}`).join("\n");
      problems.push(
        `${tk.name}(${mode === "light" ? "亮色" : "暗色"})几份不一致:\n${lines}\n` +
          `    —— 真相源:颜色 = shared/palettes.css,字体 / 圆角 / 字号 = src/theme.css;改那里,再把别的抄齐`,
      );
    }
  }
}

// ④ 反向探针下半:登记表里的每一项都得真的被至少一份用上(打错字的条目什么都不守)。
for (const tk of TOKENS) {
  const used = SOURCES.some(
    (s) => parsed.get(s.name).light[tk.name] !== undefined || parsed.get(s.name).dark[tk.name] !== undefined,
  );
  if (!used) {
    problems.push(`TOKENS 里的 ${tk.name} 今天一份都没在用:要么是打错了字(那它什么都不守),要么该删掉`);
  }
}

if (problems.length) {
  console.error("设计令牌漂移门禁:不过\n");
  for (const p of problems) console.error("  ✗ " + p);
  console.error(`\n共 ${problems.length} 处。`);
  process.exit(1);
}

const n = TOKENS.filter((t) => t.in.length > 1).length;
console.log(`设计令牌门禁通过:${TOKENS.length} 个令牌已登记,其中 ${n} 个写在不止一份里、逐字相同(${SOURCES.map((s) => s.name).join(" / ")})。`);
