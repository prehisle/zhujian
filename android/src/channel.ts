// 渠道接缝(651 立)—— **这份包发给谁**,因而连哪台服务器、隐私政策指哪一份、
// 有没有应用内自升级。
//
// ⛔ **「平台」与「渠道」是两根轴,别合并**:
// · 平台(`platform.ts`)= 这一端有没有那座桥(扫码 / 文本缩放 / SAF / 系统通知);
// · 渠道(本文件)      = 这份包从哪儿发出去、因而受哪套规矩管。
// 判据:安卓将来是**同一个平台、两个渠道**(国内商店 / zhujian.app 官网),
// 平台接缝表达不了它 —— 那正是 651 另开一根轴而不是往 platform.ts 里塞的理由。
//
// 换法与平台接缝**同形**,但这根轴上挂了四份文件:
// · `ohos/vite.config.ts` 的 seam 插件把共用树发出的 `./channel` 改指到
//   `ohos/src/channel.ts`(鸿蒙,恒国内渠道);
// · `android/vite.config.ts` 自己的 seam(668 立)在设了 `ZJ_ANDROID_CHANNEL=cn`
//   时把它改指到 `./channel.cn.ts`(安卓的国内商店渠道包),设 `=play` 时改指到
//   `./channel.play.ts`(Google Play,#123);
// · 不设该变量时安卓就用**这份文件本身**(境外渠道,今天在用的默认路径,零改动)。
// 四份的导出名必须逐个对得上,少一个当场构建期红 —— 否则运行期 `undefined`,
// `vite build` 一声不吭。
//
// 本文件 = **境外渠道**(`zhujian.app` 官网下载的安卓包)。存量用户都在这条渠道上,
// ⛔ 它的值一个都别动 —— 动了就是在替存量设备搬家(用户 2026-09-10 拍板:不迁移)。
//
// ⭐ **668 起 `checkUpdate` 从 `platform.ts` 挪到这根轴**(与 `HAS_SCANNER` 那几条
// 曾经同族)。为什么搬:「有没有应用内自升级」是**店铺政策**不是**设备能力**——国内商店
// 禁自升级,而鸿蒙那端本来就靠 `checkUpdate()` 恒 `null` 让更新条不出现;若再给渠道接缝
// 加一枚 `HAS_SELF_UPDATE` 布尔位,就是同一件事两个开关(「停止扩张线」要防的)。挪过来后
// **一根轴管到底**:哪个渠道禁自升级,让那个渠道自己的 `checkUpdate` 返回 null 即可
// (`channel.cn.ts` / `channel.play.ts` 正是这么做的)。
import { invoke } from "./ipc";

/** 安卓更新清单里的一条(`android.json` 与 `tauri.conf.json` 同源)。 */
export type MobileUpdate = { version: string; versionCode: number; notes: string; url: string };

/** 查更新:有更新回条目、已最新回 null。
 *  ⭐ 161 / W4 Q10 起**整个导出可以是 `null`** = 这条渠道没有应用内更新(国内商店 / 鸿蒙那两份就是 null)。
 *  ⛔ 还是同一根轴、同一个开关(上面头注那条「别再加 HAS_SELF_UPDATE」):启动时查不查、「关于」里那枚「检查更新」
 *  在不在,都只看它是不是 null —— 商店包本来就不查,那枚钮在那儿只会永远说「已是最新」,是假钮。 */
export const checkUpdate: (() => Promise<MobileUpdate | null>) | null = () => invoke<MobileUpdate | null>("check_update");

/** 「创建账户」「加入空间」「网络诊断」三处的默认服务器。 */
export const SYNC_DEFAULT_URL = "wss://sync.zhujian.app";

/** 建账户 / 加入时能直接点选的官方服务器(115;别的地址走「其他」手填)。官网下载版默认连 .app、应用商店版默认连 .cool,
 *  账户各是一套 ⇒ 老设备是哪一版就选哪台。⛔ 国内那两份只列境内那台,包里不许出现境外的地址。 */
export const SYNC_SERVERS: readonly { kind: "site" | "store"; url: string }[] = [
  { kind: "site", url: SYNC_DEFAULT_URL },
  { kind: "store", url: "wss://sync.zhujian.cool" },
];

/** 要加入的账户不在 `SYNC_SERVERS` 那几台上时,加入前先问一句(sync.ts `askOtherServer`)。国内那两份是 `true`:它们的隐私政策写的是
 *  「默认存在境内」,而官网电脑版建的账户在境外 —— 扫码加入就会往外发,得先说清、点了同意才继续。官网版的政策本来就写着在境外 ⇒ 不问。 */
export const ASK_OTHER_SERVER: boolean = false;

/** 首次启动那道隐私政策告知里的链接。⚠ 必须是**活的**页面 —— 审核员和用户都会点它。 */
export const PRIVACY_URL = "https://zhujian.app/privacy.html";

/** 官网根(不带尾斜杠)。设置「关于」里「官网」「更新日志」两行从它拼 ——
 *  ⛔ 别在业务模块里写死域名:国内渠道那两份是 `zhujian.cool`。 */
export const SITE_URL = "https://zhujian.app";

/** 「账户」里给不给「去付款」(开官网的价格页,#140)。只有官网下载的这一份给:应用商店的规矩不许应用指去别处付款。
 *  ⛔ 给的是「开官网的网页」这条路;各商店自己的应用内购买是另一件事,别拿这一枚开关管。 */
export const PAY_ON_SITE: boolean = true;

/** 应用备案号,显示在设置「关于」里、点它去工信部的查询网站。只有国内渠道那两份有:监管要求在应用里标明并能点到查询网站
 *  (工信部信管〔2023〕105 号第八条),国内商店上架也查这一条。官网下载版不显示 ⇒ `null`,那一行整个不出现。 */
export const ICP_FILING: string | null = null;
