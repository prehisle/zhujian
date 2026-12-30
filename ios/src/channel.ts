// 渠道接缝的 App Store 那份(说明见 `android/src/channel.ts`;导出名要逐个对得上,`ios/vite.config.ts` 会比)。
// ⚠ 中国区要不要默认连境内那台,等用户拍(建议:中国区连境内、其余连境外);今天一律连境外那台。

export type MobileUpdate = { version: string; versionCode: number; notes: string; url: string };

/** App Store 自己管更新,应用里不查、也没有那枚钮。 */
export const checkUpdate: (() => Promise<MobileUpdate | null>) | null = null;

export const SYNC_DEFAULT_URL = "wss://sync.zhujian.app";

export const SYNC_SERVERS: readonly { kind: "site" | "store"; url: string }[] = [
  { kind: "site", url: SYNC_DEFAULT_URL },
  { kind: "store", url: "wss://sync.zhujian.cool" },
];

/** 与官网版同一份隐私政策(写着数据在境外)⇒ 加入别的服务器之前不另问。 */
export const ASK_OTHER_SERVER: boolean = false;

export const PRIVACY_URL = "https://zhujian.app/privacy.html";

export const SITE_URL = "https://zhujian.app";

/** 不给「去付款」:苹果不许应用指去别处付款(为什么见 `android/src/channel.ts`)。应用内购买是另一件事(`docs/iap-plan.md`)。 */
export const PAY_ON_SITE: boolean = false;

/** 苹果这一份还没有应用备案(要先有苹果的证书,#129)。 */
export const ICP_FILING: string | null = null;
