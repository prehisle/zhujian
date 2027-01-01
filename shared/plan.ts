// 「账户」那几行的纯逻辑(#140),两端同一份:用量怎么写、到哪天、要不要在首页提一句、付款的网址。
// ⛔ 这里不放文案(两端各有字典),也不写任何服务器 / 官网地址(国内渠道的包里不许出现境外的,由各端自己交进来)。

/** 服务器告诉这台的账户样子(core `sync::transport::AccountFace` 的镜像)。 */
export type AccountFace = {
  /** 设过的档位;`null` = 从没付过。 */
  tier: string | null;
  /** 到哪天(RFC3339);`null` = 不过期。过了期这一格照样在。 */
  expires_at: string | null;
  /** 最多几台。现有几台读名册的长度。 */
  seat_quota: number;
  /** 本月已经用掉的字节数(经服务器传的才算)。 */
  used: number;
  /** 本月不变慢的字节数。 */
  quota: number;
  /** 这个月的量什么时候重新算(RFC3339,UTC 月初)。 */
  period_end: string;
};

/** 本月用超了 = 正在变慢(不会断)。与服务器同一条线(hub.rs `used > quota`)。 */
export function overQuota(a: AccountFace): boolean {
  return a.used > a.quota;
}

/** 字节 → 人看的量:满 1 GB 写 GB,否则写 MB,至多一位小数、往上进(用过一点点也写 0.1 MB,不写成 0)。 */
export function sizeText(bytes: number): string {
  const MB = 1024 * 1024;
  const gb = bytes >= 1024 * MB;
  return `${Math.ceil((bytes / (gb ? 1024 * MB : MB)) * 10) / 10} ${gb ? "GB" : "MB"}`;
}

/** 首页 / 侧栏提一句的日子:到期前 30 天起、到期后 30 天止。再往后只有账户页写着 —— 不打算续的人别一直被催。 */
const NOTICE_MS = 30 * 86_400_000;

/** 有效期此刻的样子;`null` = 不过期。⚠ 比的是本机时钟:到点那一刻服务器不会专门推一枚状态来。 */
export function expiryOf(a: AccountFace, now: number = Date.now()): { past: boolean; notice: boolean } | null {
  if (a.expires_at === null) return null;
  const left = Date.parse(a.expires_at) - now;
  return { past: left <= 0, notice: Math.abs(left) <= NOTICE_MS };
}

/** 那一天(本机时区):「2028年1月12日」「1月1日」/ "Jan 12, 2028" "Jan 1"。 */
export function dayText(iso: string, lang: "zh" | "en", withYear: boolean): string {
  const opts: Intl.DateTimeFormatOptions = { month: lang === "zh" ? "long" : "short", day: "numeric" };
  if (withYear) opts.year = "numeric";
  return new Intl.DateTimeFormat(lang, opts).format(new Date(iso)).replace(/ /g, "\u00a0"); // 英文的「Jan 1」别拆成两行
}

/** 官网开卖了没有。没开卖就不给「去付款」:那一页虽然写着还不能付,带着账户号打开却真能走到收银台。
 *  ⛔ 开卖那天翻成 true,连同 e2e/specs/account-140 英文那例的断言(#160)。 */
const SELLING = false;

/** 能不能自己付款:开卖了、没付过、到期了、或付的就是网页上卖的那一档(带到期日)。人手工设的、还没到期的不给:付款小服务不动那种
 *  (pay/src/work.rs),付了也不生效。 */
export function payable(a: AccountFace): boolean {
  const due = expiryOf(a);
  return SELLING && (a.tier === null || due?.past === true || (a.tier === "plus" && due !== null));
}

/** 此刻付款有没有用处:没付过、快到期、到期了。离到期还早时也能付(往后加一年),只是那枚钮不用显眼。 */
export function payMatters(a: AccountFace): boolean {
  const due = expiryOf(a);
  return due === null || due.past || due.notice;
}

/** 到上限了:设备连满了、本月用超了、有效期快到或过了。中文界面这时才说「加客服微信」。`devices` = 名册里几台,没连着时不知道。 */
export function atLimit(a: AccountFace, devices: number | null): boolean {
  return (devices !== null && devices >= a.seat_quota) || overQuota(a) || (a.expires_at !== null && payMatters(a));
}

/** 付款的网页。账户号放在 `#` 后面:浏览器不会把它发给网站的服务器,由页面自己读。 */
export function payPage(site: string, lang: "zh" | "en", account: string, home: "app" | "cool"): string {
  return `${site}/${lang === "en" ? "en/" : ""}pricing.html#a=${encodeURIComponent(account)}&s=${home}`;
}
