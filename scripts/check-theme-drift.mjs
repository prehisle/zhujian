#!/usr/bin/env node
// 设计令牌漂移门禁:仓里**三份**「纸与朱墨」令牌表必须逐字对齐。
//
//   桌面 src/theme.css      —— 真相源(三个窗口壳共用,最全)
//   安卓 android/index.html —— 内联 <style>(安卓是独立 npm 工程)
//   官网 site/index.html    —— 内联 <style>(纯静态单页,scp 部署)
//
// # 为什么是三份而不是一份
//
// 官网那份**物理上合不成一份**:静态单文件、scp 部署,引用不了仓内别处的 CSS;安卓那份立闸时
// 判的是「独立 vite 工程,要引仓根文件得动 fs.allow + rollup 输入 + tauri 打包三处」—— ⚠ 673 实测
// 只有 `server.fs.allow` 一处(673 起 TS 纯逻辑可以搬进仓根 `shared/`、两端 import 同一份(只要安卓 dev server 放行仓根;rollup 与 tauri 打包一行不用改),搬不搬见 backlog 代码与结构 8),但 CSS 令牌表是内联进 `android/index.html` 的,
// 今天仍是三份。最多做到「一份源 + 构建期复制到三处」,而复制出来的副本**照样会在有人手改时漂**
// —— 那时仍然需要这只门禁。所以先做必需的这件,物理合并是可选的后话。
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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * 暗色档的两种挂法。客户端由 theme-mode 单点写 data-theme 属性(明暗三档要它);
 * 官网没有那一层,直接 @media 跟随系统。**两种都主动去找**,找到哪种算哪种。
 */
const DARK_FORMS = [':root[data-theme="dark"]', "@media (prefers-color-scheme: dark)"];

/**
 * 三份令牌表。`dark` = 这一份**应该**有暗色档 —— 它是个会被核对的断言,不是配置:
 * 声称有却找不到、或声称没有却找得到,两个方向都红。
 *
 * ⚠ 336 修正:官网原登记为 `dark: false`,理由写「刻意不做明暗三档」。**三档**
 * (自动/亮/暗 用户可选)确实没有 —— 那要偏好持久化;但它**有暗色档**。于是官网那
 * 12 个暗色令牌从上线起没被任何门禁看过(今天碰巧还对齐,靠的是运气不是这道闸)。
 * 同轮的阴性对照还量出:光把这里改对不够 —— 旧版把 `dark:false` 当**配置**用,谁翻
 * 回去都不会响。所以现在两个方向都核。
 */
const SOURCES = [
  { name: "桌面", file: "src/theme.css", dark: true },
  { name: "安卓", file: "android/index.html", dark: true },
  { name: "官网", file: "site/index.html", dark: true },
];

const ALL = SOURCES.map((s) => s.name);
const APPS = ["桌面", "安卓"]; // 两个客户端(官网除外)

// 全部令牌的登记表。**新增令牌 = 这里加一行**,否则门禁当场拒(逼人当场决定它归谁)。
//   in   —— 哪几份**应该**有它;不是 ALL 的必须写 why
//   dark —— 暗色档要不要也定义一份(实际比对的份集 = in ∩ 支持暗色的份)
const TOKENS = [
  // ---- 表面 / 墨 / 发丝线 / 朱砂:三份必须逐字相同,这是「同一个产品」的视觉底座 ----
  { name: "--paper", in: ALL, dark: true },
  { name: "--raised", in: ALL, dark: true },
  { name: "--raised-edge", in: ALL, dark: true },
  { name: "--ink", in: ALL, dark: true },
  { name: "--ink-soft", in: ALL, dark: true },
  { name: "--ink-faint", in: ALL, dark: true },
  { name: "--line", in: ALL, dark: true },
  { name: "--line-strong", in: ALL, dark: true },
  { name: "--seal", in: ALL, dark: true },
  { name: "--seal-tint", in: ALL, dark: true },
  { name: "--seal-line", in: ALL, dark: true },
  // 压在朱砂上的字。336 之前三份各写各的白(桌面 #fdf6ee / 安卓 #fff / 官网 #faf6ec)——
  // 令牌表逐字对齐,用法却是三个值,那正是这道门禁看不见的那一层(现由 check-contrast 管)。
  { name: "--on-seal", in: ALL, dark: true },

  // ---- 字体:三份同字栈;暗色不重定义(字体与明暗无关) ----
  { name: "--font-sans", in: ALL, dark: false },
  { name: "--font-serif", in: ALL, dark: false },

  // ---- 圆角阶(341):三份同阶;暗色不重定义(几何与明暗无关) ----
  // 用法那一层由 `scripts/check-radius-drift.mjs` 管(这道只核定义)。
  { name: "--radius-xs", in: ALL, dark: false },
  { name: "--radius-sm", in: ALL, dark: false },
  { name: "--radius-md", in: ALL, dark: false },
  { name: "--radius-lg", in: ALL, dark: false },
  { name: "--radius-pill", in: ALL, dark: false },
  { name: "--radius-circle", in: ALL, dark: false },
  { name: "--radius-seal", in: ALL, dark: false },

  // ---- 字号阶(342):三份同阶;暗色不重定义(字号与明暗无关) ----
  // 用法那一层由 `scripts/check-fs-drift.mjs` 管(这道只核定义)。
  // 最小档 12px 不是随手取的:它就是 §2.2 第一条「信息性文字最小 12px」,阶下无档。
  { name: "--fs-12", in: ALL, dark: false },
  { name: "--fs-13", in: ALL, dark: false },
  { name: "--fs-14", in: ALL, dark: false },
  { name: "--fs-15", in: ALL, dark: false },
  { name: "--fs-16", in: ALL, dark: false },
  { name: "--fs-17", in: ALL, dark: false },
  { name: "--fs-18", in: ALL, dark: false },
  { name: "--fs-20", in: ALL, dark: false },
  { name: "--fs-24", in: ALL, dark: false },
  { name: "--fs-30", in: ALL, dark: false },

  // ---- 各端专用 / 尚未铺到的:逐条写明归谁、为什么 ----
  {
    name: "--focus-ring",
    in: ["桌面"],
    dark: false,
    why: "键盘焦点圈(918):只有桌面有键盘焦点那套;值是 color-mix(var(--ink-soft)) 挂 :root、随暗色档的 --ink-soft 自己翻,不另写暗色份",
  },

  {
    name: "--card-shadow",
    in: ["桌面", "官网"],
    dark: true,
    why: "安卓的卡片用发丝线描边而不是投影(移动端小屏上投影会糊成一片),故它那份没有这一格",
  },
  {
    name: "--float-shadow",
    in: ["桌面", "官网"],
    dark: true,
    why: "同 --card-shadow:安卓的浮层贴边或全屏,不做悬浮投影",
  },
  {
    name: "--slip-shadow",
    in: ["桌面"],
    dark: true,
    why: "快捷记一笔那只小窗的投影,照它的窗口留边算的;别的端没有这只窗",
  },
  {
    name: "--grain",
    in: ["桌面", "官网"],
    dark: false,
    why: "纸纹噪点是桌面窗口与官网大版面的质感;手机屏小、且那张 SVG 每帧重绘不划算,安卓没铺",
  },
  // 英文档的界面字(C6 / 用户面 127),三份各经一条 `:root:lang(en)` 接进 --font-sans。
  // ⚠ 那条转接不在本闸的解析面里(只读 :root 与暗色档),只核值 ⇒ 值必须住 :root,⛔ 别把字面栈写进 :lang 块。
  {
    name: "--font-sans-en",
    in: ALL,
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
    name: "--band-accent",
    in: ["官网"],
    dark: false,
    why: "深色带里的朱砂(小标题与记号)。底两档都是深的 ⇒ 用暗色档那一档亮朱砂、不翻面(改版 2b)",
  },
  {
    name: "--ok",
    in: APPS,
    dark: true,
    why: "「成功/正向」绿,两个客户端的同步状态点「已连」在用。339 兑现了上一版这条 why 里\
写的话 —— 桌面此前写死 #4c9a6a 且两档同一个值,已把安卓那份的值抄过来。官网没有同步状态",
  },
  {
    name: "--paper-veil",
    in: ["安卓"],
    dark: true,
    why: "顶栏 / 底栏那层「纸纱」= --paper 带 94% alpha(与 --seal-tint 同一种写法)。⛔ 别改回\
`color-mix(… var(--paper) …)`:含 var() 的值到**计算期**才失败(IACVT)⇒ 属性归 unset、\
⛔ 不回退到前一条兜底 —— Chrome ≤110 上那两条就是整个透明的(用户面 82,MuMu 实测)。\
桌面/官网不在系统栏底下画东西,也没有这层贴边的半透明条",
  },
  {
    name: "--seal-tint-strong",
    in: ["安卓"],
    dark: true,
    why: "长文历史比对里删掉那几个字的底(= --seal 带 26% alpha)。桌面同一件事是 docs.css 的 color-mix(WebView2 认),\
手机最老那台 Chrome 110 不认 color-mix,来路同 --paper-veil(longform-plan 第 4 格)",
  },
  {
    name: "--ok-tint",
    in: ["安卓"],
    dark: true,
    why: "长文历史比对里新增那一块的底(= --ok 带 13% alpha);来路同 --seal-tint-strong",
  },
  {
    name: "--ok-tint-strong",
    in: ["安卓"],
    dark: true,
    why: "长文历史比对里新增那几个字的底(= --ok 带 30% alpha);来路同 --seal-tint-strong",
  },
  {
    name: "--ink-veil",
    in: ["安卓"],
    dark: true,
    why: "分段钮未选中态那层极淡的墨底 = --ink 带 4% alpha;来路同 --paper-veil(用户面 82)。\
桌面那边分段控件走的是另一套(.seg 只在手机端)",
  },
  // 卡片颜色标记(用户面 110)。安卓四枚是一组:桌面淡底走 color-mix()(WebView2 认),
  // 手机台架 MuMu 是 Chrome 110 不认 ⇒ 拆成「三个整数 + alpha 令牌」;补偿值是对着这个浓度算的。
  // 用户面 130 起桌面也补了小字:--seal-tint-solid 两端同值共用,soft / faint 两端各一对(见下)。
  {
    name: "--card-tint-a",
    in: ["安卓"],
    dark: true,
    why: "卡片颜色那层淡底的 alpha(亮 0.15 / 暗 0.2,MuMu 上逐档量的,理由在 android/index.html 的 .card.tinted)。桌面同一件事是 board.css 里 color-mix 的百分比(18% / 20%,WebView2 上量的),⛔ 别把两端的数「对齐」—— 手机单列整屏宽,同浓度读起来更重,是分别量出来的",
  },
  {
    name: "--ink-soft-on-tint",
    in: ["安卓"],
    dark: true,
    why: "染色卡里就地顶替 --ink-soft 的补偿值:往 --ink 压到七色里最紧那张的对比度 ≥ 无色卡上的原值 (12px 时间戳 / 截止 chip 不因上色跌破 §2.2 小字底线)。对着 --card-tint-a 与七色算的,改哪个都得重算",
  },
  {
    name: "--ink-faint-on-tint",
    in: ["安卓"],
    dark: true,
    why: "同 --ink-soft-on-tint,顶替 --ink-faint(已完成卡的淡字不因上色更淡)",
  },
  {
    name: "--seal-tint-solid",
    in: APPS,
    dark: true,
    why: "--seal-tint 叠在 --raised 上的实色:染色卡里顶替 --seal-tint,朱砂 chip 的底不再透出卡片色 ⇒ 对比度回到无色卡上的值(半透明那层叠在淡底上会把朱砂字压到 3.8 / 桌面 3.3)。两个客户端 --seal-tint 与 --raised 同值 ⇒ 这枚也同值(用户面 130 桌面补上,与安卓同名同义)。官网没有卡片颜色",
  },
  {
    name: "--seal-ink",
    in: APPS,
    dark: true,
    why: "朱砂当小字、直接压在纸面(--paper / --raised / --raised-edge 渐变)上时的字色(用户面 132):--seal 压这几层底够不上 §2.2 小字 5.0(亮压纸底 4.93、渐变底端 4.75;暗压 --raised 4.87、底端 4.41),往 --ink 压到最不利那层底 ≥ 5.0(亮 4.5% / 暗 13.1%)。⛔ --seal 本身不动(按钮 / 描边 / 淡朱底在用)。两个客户端输入令牌同值 ⇒ 同名同值;官网没有这一族小字",
  },
  {
    name: "--seal-ink-on-seal-tint",
    in: APPS,
    dark: true,
    why: "朱砂字压在自己那层淡朱底(--seal-tint / 染色卡里的 --seal-tint-solid)上的 chip / 选中态字色(用户面 133):亮档往 --ink 压 16.3% 使淡朱底叠在最不利那层纸面(渐变底端 --raised-edge)上 ≥ §2.2 小字 5.0;暗档刻意等于暗档 --seal(用户看对比图拍板:压到过线会变橙粉、与实心逾期 chip 不再同一个红)。两个客户端输入令牌同值 ⇒ 同名同值;官网没有这一族",
  },
  // 桌面那两枚(用户面 130):同一件事、同一种算法,但**对着桌面的 18% / 20% 浓度与 --raised → --raised-edge
  // 渐变**算的 ⇒ 值与安卓那两枚不同,故另起名字(同名不同值本闸会红,那是对的)。⛔ 别把两端的值「对齐」。
  {
    name: "--ink-soft-on-tint-tcard",
    in: ["桌面"],
    dark: true,
    why: "桌面染色卡(.v-board .tcard.tinted)里就地顶替 --ink-soft 的补偿值:往 --ink 压到七色 × 渐变顶底两端都 ≥ 无色卡同一端的原值(12px 截止 / 优先级 chip 不因上色跌破 §2.2 小字底线)。对着 board.css 的浓度、card-color.ts 七色算的,改哪个都得重算;安卓那枚叫 --ink-soft-on-tint(浓度 15%、单色底,值不同)",
  },
  {
    name: "--ink-faint-on-tint-tcard",
    in: ["桌面"],
    dark: true,
    why: "同 --ink-soft-on-tint-tcard,顶替 --ink-faint(⋯ 钮等淡字不因上色更淡);安卓那枚叫 --ink-faint-on-tint",
  },
  // 官网那三层「纱」(用户面 84)。⚠ 与安卓的 --paper-veil / --ink-veil **同一个病、同一种修法,
  // 但不是同一个令牌** —— 强度不同:官网顶栏 82%、安卓顶栏/底栏 94%,各是各拍的。
  // ⛔ 别为了「看起来该合并」把某一份的 alpha 改成另一份的:那是改设计不是消漂移;
  // 也⛔ 别在官网复用 --paper-veil 这个名字 —— 同名不同值会让这道闸从此看不见它们(登记表按名字比)。
  // ⚠ 644 补:这段原本写着「安卓那层没有模糊」——**是错的,当轮没查就写下的**
  // (`android/index.html` 的 header 与 #bottombar 都有 `backdrop-filter: blur(6px)`,
  // 官网是 blur(8px))。⇒ 两份的差只有 alpha 一项,别再拿「有没有模糊」当理由。
  {
    name: "--topbar-veil",
    in: ["官网"],
    dark: true,
    why: "官网吸顶栏那层「纸纱」= --paper 带 82% alpha(安卓同族那枚是 94%,⛔ 别互相对齐)。\
⛔ 别改回 `color-mix(… var(--paper) …)`:\
含 var() 的值到**计算期**才失败(IACVT)⇒ 属性归 unset、⛔ 不回退到前一条兜底。而官网是**任意手机\
浏览器**打开的(Chrome ≤110 / Safari ≤16.1 / 微信 X5 那一族都不认 color-mix)—— 84 量出来:退成\
unset 之后顶栏是**字叠字**,同屏最大色差 208/255(2x 设备像素)。桌面/安卓的顶栏各有自己的一份",
  },
  {
    name: "--band-veil",
    in: ["官网"],
    dark: true,
    why: "官网「几件事先说清」那条横带的底 = --raised 带 55% alpha;来路同 --topbar-veil。\
⚠ 它退成 unset 只是掉一层极淡的抬色(84 量:最大色差 16/255,上下两条 --line 分隔还在)——\
**跟着一起修是因为同一份文件里不该两种写法**,不是因为它难看。app 两端没有这条横带",
  },
  {
    name: "--seal-select",
    in: ["官网"],
    dark: true,
    why: "官网选区底 = --seal 带 26% alpha(比 --seal-tint 的 10% 深一档,理由见桌面 src/theme.css\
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
  {
    name: "--sunken",
    in: ["安卓"],
    dark: true,
    why: "比纸面低一层的底:宽屏看板每列那层淡底(tablet-plan 格 2)。亮 = --paper 叠 4% --ink 的实色;暗档刻意\
不照这个算(会与卡片 --raised 几乎同色),往黑里沉同样的明度差。⛔ 必须不透明:列头吸顶时拿它当底,得盖住底下滚过的卡。\
桌面看板的列不铺底,官网没有看板",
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
  const text = readFileSync(resolve(root, s.file), "utf8");
  const t = tokensOf(text, s.file);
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
  if (tk.in.length !== ALL.length && !tk.why?.trim()) {
    problems.push(`${tk.name} 不是三份都有,却没写 why —— 空理由 = 没想过,不许过`);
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
        `${tk.name}(${mode === "light" ? "亮色" : "暗色"})三份不一致:\n${lines}\n` +
          `    —— 桌面 src/theme.css 是真相源,改这里就把另两份抄齐`,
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

const n = TOKENS.filter((t) => t.in.length === ALL.length).length;
console.log(
  `设计令牌门禁通过:${TOKENS.length} 个令牌已登记,其中 ${n} 个三份共有且逐字相同` +
    `(${SOURCES.map((s) => s.name).join(" / ")})。`,
);
