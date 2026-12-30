// 渠道接缝的**国内渠道**那一份(651 立)—— 配套 `android/src/channel.ts`,
// 由 `ohos/vite.config.ts` 的 seam 插件在构建期换进共用那棵树。
// ⛔ 导出名必须与那一份**逐个对得上**(插件会比,少一个当场红)。
//
// 谁走这条渠道:**华为应用市场**上架的那只 HAP。它连的是**境内**同步服务器,
// 一个字节都不出境 —— 这正是 651 改路线的全部意义(9-04 华为驳回里「用户隐私」
// 两条 + 备案一条都指向数据出境这条线)。
//
// ⛔⛔ **这两个值绝不许指回 `zhujian.app`**:那台在境外,而国内版的隐私政策、
// 隐私标签、备案三处都按「不出境」写。填错不会报错,只会让上架时说的话变成假话。

/** 「创建账户」「加入空间」「网络诊断」三处输入框的默认服务器地址。
 *  境内那台 = 118.195.194.64(与备案官网同机),运维见 `ops/zhujian-cool/`。 */
export const SYNC_DEFAULT_URL = "wss://sync.zhujian.cool";

/** 能直接点选的官方服务器:只有境内这台(说明见 `android/src/channel.ts`)。境外那台上的账户照旧能加:扫码自带地址,或选「其他」照抄。 */
export const SYNC_SERVERS: readonly { kind: "site" | "store"; url: string }[] = [{ kind: "store", url: SYNC_DEFAULT_URL }];

/** 加入别的服务器上的账户之前先问一句(为什么见 `android/src/channel.ts`)。⚠ 境内版隐私政策第四节第 3 条写着「加入之前会写明是哪一台、
 *  点了同意才继续」,关掉它那句就成了假话。 */
export const ASK_OTHER_SERVER: boolean = true;

/** 首次启动那道隐私政策告知里的链接 —— 备案站上那份(境内版正文)。 */
export const PRIVACY_URL = "https://zhujian.cool/privacy.html";

/** 官网根(不带尾斜杠),设置「关于」里「官网」「更新日志」两行从它拼 —— 备案站。 */
export const SITE_URL = "https://zhujian.cool";

/** 不给「去付款」(为什么见 `android/src/channel.ts`)。 */
export const PAY_ON_SITE: boolean = false;

/** 应用备案号(为什么要显示见 `android/src/channel.ts`)。⚠ 是**应用**那条 `-2A`,不是网站那条;与 `channel.cn.ts` 逐字同值。 */
export const ICP_FILING: string | null = "湘ICP备2026039137号-2A";

/** 与安卓那份同名同形(那边是 `android.json` 里的一条)。 */
export type MobileUpdate = { version: string; versionCode: number; notes: string; url: string };

/**
 * 查更新:**这一端没有更新通道**(668 起从 `platform.ts` 挪来这根轴,原因见
 * `android/src/channel.ts` 头注 —— 有没有自升级是渠道政策不是平台能力)⇒ 整个导出就是 `null`
 * (161 / W4 Q10 起;此前是一个恒回 null 的函数 —— 「关于」里多了一枚手动「检查更新」,这一端它不该在)。
 *
 * 鸿蒙自用装机走 `hdc file send` + `bm install`(还绕不过华为 ID 与设备 UDID 白名单,
 * backlog「鸿蒙(HarmonyOS)适配」)⇒ **没有可以比对的清单**,也没有"下载装上"这个动作。
 */
export const checkUpdate: (() => Promise<MobileUpdate | null>) | null = null;
