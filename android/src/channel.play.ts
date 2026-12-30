// 渠道接缝的**安卓 · Google Play** 那一份(#123)—— 配套 `android/src/channel.ts`(官网下载版,真相源),
// 由 `android/vite.config.ts` 的 seam 在设了 `ZJ_ANDROID_CHANNEL=play` 时换进共用那棵树
// (`node scripts/build-android.mjs --channel-play` 帮你置)。⛔ 导出名必须与 `channel.ts` **逐个对得上**(插件会比)。
//
// 与官网版只差一处:**不查更新**。谷歌不许商店里的应用自己更新自己(手册 `docs/platform-playbook.md` 第三章)。
// 其余逐字同值 —— 连同一台服务器、认同一份隐私政策,两种包的账户是通的。

/** 与 `channel.ts` 逐字同值。 */
export const SYNC_DEFAULT_URL = "wss://sync.zhujian.app";

/** 与 `channel.ts` 逐字同值。 */
export const SYNC_SERVERS: readonly { kind: "site" | "store"; url: string }[] = [
  { kind: "site", url: SYNC_DEFAULT_URL },
  { kind: "store", url: "wss://sync.zhujian.cool" },
];

/** 与 `channel.ts` 逐字同值。 */
export const ASK_OTHER_SERVER: boolean = false;

/** 与 `channel.ts` 逐字同值。 */
export const PRIVACY_URL = "https://zhujian.app/privacy.html";

/** 与 `channel.ts` 逐字同值。 */
export const SITE_URL = "https://zhujian.app";

/** 不给「去付款」:谷歌不许应用指去它以外的地方付款(为什么见 `channel.ts`)。 */
export const PAY_ON_SITE: boolean = false;

/** 与 `channel.ts` 逐字同值。 */
export const ICP_FILING: string | null = null;

// ⚠ 故意不 import(理由见 `channel.cn.ts` 同一处:seam 的提取只认直接声明)。
export type MobileUpdate = { version: string; versionCode: number; notes: string; url: string };

/** 查更新:归 Google Play,这只包自己不查 ⇒ 整个导出就是 `null`(「关于」里那枚「检查更新」也跟着不在,见 `channel.ts`)。 */
export const checkUpdate: (() => Promise<MobileUpdate | null>) | null = null;
