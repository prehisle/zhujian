// 应用里直接写反馈(#154),两端共用的那半:贴的图缩小、发出去、问回信、本机记着发过哪几条。
// 界面各端自己画(src/feedback.ts、android/src/feedback.ts);规格在 docs/feedback-plan.md。
//
// 只在三种时候往外连:人点「发送」;发过、还没等到回信的,每天自动问一次;有这样的几条时打开反馈那一页,也问一次。

import { buildStamp, formatBuiltAt } from "./build-stamp";
import { cut, scrub, trail } from "./trail";

/** 本机记着的一条。`id` 是这台自己起的一串随机数,拿它才问得到回信 ⇒ 别印进任何给别人看的地方。 */
export type Sent = { id: string; at: number; head: string; reply?: { at: number; text: string }; seen?: true };

/** 客服微信(#166)。只在中文界面上摆:国外的人多半不用微信。⛔ 前面必须写「客服微信」、只给文字不给二维码 —— OPPO 不许留没标明用途的私人联系方式,
 *  二维码只许指到公众号(docs/platform-playbook.md 第五章)。一年只能改一次号;要换,旧版里写的还是老的。 */
export const WECHAT = "zhujian-app";

export const MAX_TEXT = 4000;
export const MAX_PICS = 3;
const KEEP = 20;
/** 这么久还没回信的不再问(服务器上也早删了)。 */
const ASK_FOR = 180 * 86_400_000;
const LIST = "zhujian.feedback";
const ASKED = "zhujian.feedback-asked";

export function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function sentList(): Sent[] {
  const raw = localStorage.getItem(LIST);
  return raw === null ? [] : (JSON.parse(raw) as Sent[]);
}

function save(list: Sent[]): void {
  localStorage.setItem(LIST, JSON.stringify(list.slice(0, KEEP)));
}

/** 有没有还没看过的回信(入口上那枚点)。 */
export function unread(): boolean {
  return sentList().some((s) => s.reply && !s.seen);
}

export function markSeen(): void {
  save(sentList().map((s) => (s.reply ? { ...s, seen: true } : s)));
}

/** 没送到。`busy` = 到了服务器、可它这会儿收不下;不然就是没连上。 */
export class NotSent extends Error {
  constructor(readonly busy: boolean, why: string) {
    super(why);
  }
}

/** 正文用 text/plain 发:跨站的 JSON 会多一趟预检,手机信号差时那一趟先断。`ms` 管到把回的话读完,只收到个头也算没成。 */
async function post<T>(url: string, body: unknown, ms: number): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(body), signal: stop.signal });
    if (!r.ok) throw new NotSent(true, `HTTP ${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    throw e instanceof NotSent ? e : new NotSent(false, String(e));
  } finally {
    clearTimeout(timer);
  }
}

/** 发一条。没成就抛,`id` 不变再来一次不会变成两条。 */
export async function sendFeedback(base: string, f: { id: string; text: string; scene: string; pics: string[] }): Promise<void> {
  await post(`${base}/feedback`, f, 90_000);
  save([{ id: f.id, at: Date.now(), head: cut(f.text.trim().split("\n")[0], 60) }, ...sentList().filter((s) => s.id !== f.id)]);
}

/** 还在等回信的那几条。 */
const waiting = (): string[] => sentList().filter((s) => !s.reply && Date.now() - s.at < ASK_FOR).map((s) => s.id);

let asking: Promise<boolean> | null = null;

/** 问一遍回信;有新的回 true。开应用、回到前台、打开反馈那一页可能撞在一起,同一趟大家等着就行。 */
export function askReplies(base: string): Promise<boolean> {
  asking ??= ask(base).finally(() => (asking = null));
  return asking;
}

async function ask(base: string): Promise<boolean> {
  const ids = waiting();
  if (ids.length === 0) return false;
  const got = await post<Record<string, { at: number; text: string }>>(`${base}/feedback/replies`, { ids }, 20_000);
  localStorage.setItem(ASKED, new Date().toDateString());
  let fresh = false;
  // 问的这段时间里可能又发了一条 ⇒ 照现在那份改,不拿问之前的盖回去。
  save(sentList().map((s) => {
    if (s.reply || !got[s.id]) return s;
    fresh = true;
    return { ...s, reply: { at: got[s.id].at, text: got[s.id].text } };
  }));
  return fresh;
}

/** 自动问没问成(多半是没联网),隔这么久再试。 */
const AGAIN = 3_600_000;

/** 开窗时挂一次:有新回信就叫 `got`。应用常常几天不关 ⇒ 回到前台时也看一眼;今天问成过就不再问。没问成不打扰人。 */
export function watchReplies(base: string, got: () => void): void {
  let tried = 0;
  const go = (): void => {
    if (waiting().length === 0 || localStorage.getItem(ASKED) === new Date().toDateString() || Date.now() - tried < AGAIN) return;
    tried = Date.now();
    askReplies(base).then((fresh) => fresh && got(), (e: unknown) => console.error("feedback replies:", e));
  };
  go();
  window.addEventListener("focus", go);
  // 安卓上从后台回来不发 focus(android/src/images.ts 的 openPicker 头注,604 量过),只发这一样。
  document.addEventListener("visibilitychange", () => document.hidden || go());
}

/** 一张图压到这么长(base64 的字数)以内:三张加起来进得了服务器那道 3 MiB 的口。 */
const PIC_MAX = 700_000;
/** 贴的图缩小、转 JPEG,回 base64。按**面积**收、不按长边收(长截图按长边收会变成一条看不清字的窄条);还太大就再收一档。解不开就抛。 */
export async function shrink(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    for (const [area, q] of [[2_000_000, 0.8], [2_000_000, 0.5], [900_000, 0.5]]) {
      const k = Math.min(1, Math.sqrt(area / (img.naturalWidth * img.naturalHeight)));
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff"; // 透明的截图转 JPEG 会变黑底
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL("image/jpeg", q).split(",")[1];
      if (out.length <= PIC_MAX) return out;
    }
    throw new Error("too big");
  } finally {
    URL.revokeObjectURL(url);
  }
}

type DbInfo = { sqlite_version: string; user_version: number; items: number };
type SyncInfo = {
  configured: boolean;
  state: string;
  device_id: string | null;
  server_url: string | null;
  peers_online: number;
  error: string | null;
  suspended: number;
  frozen: string[];
  boot_hint: string | null;
};

/** 跟着走的那份「现场」。**摆给人看的就是发出去的这一份**,两处别各拼各的。每行打头那个词两种界面语言同一套(同 trail.ts)。
 *  `official` = 这一端认得的官方服务器:连的是它们才写出来,别的一律只写 other server —— 多半是人自己搭的,那是别人家的地址。
 *  `os` = 页面自己说不出真的系统版本时去问谁(苹果和 Linux 的网页部件只报一个冻住的旧号);问得到的那些系统用不上它。
 *  `invoke` 由各端递进来(shared/ 里不引外部包,见 ipc.ts 头注)。 */
export async function gatherScene(o: {
  version: string;
  space: string;
  ui: string;
  official: readonly string[];
  os?: () => Promise<string>;
  invoke: <T>(cmd: string, args: { spaceId: string }) => Promise<T>;
}): Promise<string> {
  const steps = trail(); // 先抄下来:下面自己问的那两句不算
  const b = buildStamp();
  const uad = (navigator as { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ platform?: string; platformVersion?: string }> } }).userAgentData;
  const os = uad
    ? await uad.getHighEntropyValues(["platformVersion"]).then((v) => ` | ${v.platform} ${v.platformVersion}`, () => "")
    : o.os ? ` | ${await o.os().catch((e: unknown) => scrub(String(e)))}` : "";
  const line = (k: string, v: string): string => `${k.padEnd(7)}${v}`;
  const ask = <T>(cmd: string, tell: (v: T) => string): Promise<string> =>
    o.invoke<T>(cmd, { spaceId: o.space }).then(tell, (e: unknown) => scrub(String(e)));
  return [
    line("app", `${o.version} (${b.commit}${b.dirty ? "+" : ""}, ${formatBuiltAt(b.at)})`),
    line("system", `${navigator.userAgent}${os}`),
    line("screen", `${innerWidth}×${innerHeight} @${+devicePixelRatio.toFixed(2)}, ${o.ui}`),
    line("db", await ask<DbInfo>("db_info", (d) => `SQLite ${d.sqlite_version}, v${d.user_version}, ${d.items} items`)),
    line("sync", await ask<SyncInfo>("sync_status", (s) => {
      if (!s.configured) return "off";
      const where = s.server_url && o.official.includes(s.server_url) ? new URL(s.server_url).host : "other server";
      const more = [s.error, s.boot_hint].filter((x) => x !== null).map((x) => scrub(x));
      return [s.state, where, `${s.peers_online} peers`, `suspended ${s.suspended}`, `frozen ${s.frozen.length}`, `device ${s.device_id}`, ...more].join(", ");
    })),
    "",
    ...steps,
  ].join("\n");
}
