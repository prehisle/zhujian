// 「刚才做过什么」(#154):写反馈时跟着走的那一段,免得人绞尽脑汁回忆刚才按了什么。
//
// 只在内存里留最近这些条:不落盘,不自己往外发。人在反馈框里点了「发送」它才走,而且发之前全文摆在框里给他看
// (shared/feedback.ts)。⛔ 别给它加「自动上报」—— 官网与隐私政策写着「没有统计」。
//
// ⛔ 只记**动作的名字**:控件的 id / 类名 / 几枚写死的 data-*、命令名、错误原话。正文、标签名、空间名、打进去的字一个都不许
// 进来:控件上的字不取(菜单里有标签名、空间名),打字的键不记,错误原话里引号中的字抹掉(`scrub`)。
// 每行打头那个词(tap / key / away …)是给查问题的人看的,两种界面语言同一套,不进字典。

const MAX = 80;
type Step = { at: number; what: string; n: number };
const ring: Step[] = [];

/** 记一步。跟上一步一样的只添次数,别让连点把前面的挤掉。 */
export function step(what: string): void {
  const last = ring[ring.length - 1];
  if (last?.what === what) {
    last.n += 1;
    last.at = Date.now();
    return;
  }
  ring.push({ at: Date.now(), what, n: 1 });
  if (ring.length > MAX) ring.shift();
}

/** 一步一行,旧的在上。 */
export function trail(): string[] {
  const two = (n: number): string => String(n).padStart(2, "0");
  return ring.map((s) => {
    const d = new Date(s.at);
    return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())} ${s.what}${s.n > 1 ? ` ×${s.n}` : ""}`;
  });
}

/** 路径从这儿起头:盘符、`\\`(网络上的)、认得的那几个根、前面不挨着字的斜杠。 */
const PATH = /(?:(^|[^A-Za-z])[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|storage|sdcard|data|var|private|Volumes|mnt|media|tmp|root|opt|run)\/|(^|[^\p{L}\p{N}/:])\/[^\s/:])[^]*/u;
/** 路径后头只留这些不是人写的:系统错误码、SQLite 自己那几句。原因总在最后头 ⇒ 只捡最后一处(文件夹自己也能叫「(os error 5)」)。 */
const WHY = /\(os error \d{1,5}\)|database is locked|database disk image is malformed|file is not a database|attempt to write a readonly database|disk I\/O error|database or disk is full|unable to open database file/g;

/** 原话里夹着的人自己的东西都抹掉:引号里的字(名字、标题)、路径(自己选的文件夹、电脑的用户名)、网址与 IP(自建的服务器)、
 *  账户号(编号只留末 4 位)。**宁可多抹**:引号从头一枚开的抹到最后一枚关的(名字里自己就可能有引号);路径没有靠得住的尾巴
 *  (文件夹名里什么都能有,冒号也行)⇒ 从它起头一直抹到底,只捡回 `WHY` 里那几句。
 *  ⇒ 拼错误原话时(Rust 那边也是),凡是人写的字都要放进「」,不然抹不到。
 *  ⚠ 别用后行断言 `(?<!…)`:老 macOS 的 WebKit 不认,整份脚本都起不来。 */
export function scrub(s: string): string {
  const clean = s
    .replace(/^([^「]*)「[^]*」/, "$1「…」")
    .replace(/「[^」]*$/, "「…")
    .replace(/^([^“]*)“[^]*”/, "$1“…”")
    .replace(/“[^”]*$/, "“…")
    .replace(/"[^]*"/, '"…"')
    .replace(/'[^]*'/, "'…'")
    .replace(PATH, (all, a = "", b = "") => [`${a}${b}…`, ...(all.match(WHY) ?? []).slice(-1)].join(" "))
    .replace(/\b([a-z][a-z0-9+.-]*):\/\/[^\s()<>,。;]*/gi, "$1://…")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/g, "…")
    .replace(/\b[0-9A-HJKMNP-TV-Z]{22}([0-9A-HJKMNP-TV-Z]{4})\b/g, "…$1");
  return cut(clean, 240);
}

/** 按字截。按 `slice` 截会把一枚表情切成两半,那半截收信的口认作坏的、整条退回来。 */
export function cut(s: string, n: number): string {
  return [...s].slice(0, n).join("");
}

// 值是写死的小词(哪一页、哪一档、哪个动作)的那几枚;别的 data-* 里有编号也有名字,一律不取。
const WORDS = ["act", "pact", "moreAct", "view", "pane", "setPage", "cat", "which", "wm", "mode", "themeMode", "textsize", "lang", "remind", "compress", "policy", "trashAct", "trashImgAct"];
const CONTROL = "button, a, input, textarea, select, summary, label, [role=button], [role=menuitem], [role=tab]";

function nameOf(t: EventTarget | null): string | null {
  if (!(t instanceof Element)) return null;
  const el = (t.closest(CONTROL) ?? t) as HTMLElement;
  const own = short(el);
  const box = el.id ? null : el.parentElement?.closest("[id]");
  return box ? `${short(box)} ${own}` : own;
}

function short(el: Element): string {
  if (el.id && !/[0-9A-HJKMNP-TV-Z]{26}/.test(el.id)) return `#${el.id}`;
  const word = WORDS.map((k) => [k, (el as HTMLElement).dataset?.[k]] as const).find(([, v]) => v !== undefined && /^[a-z0-9_.-]{1,24}$/i.test(v));
  const cls = el.classList[0];
  return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${word ? `[${word[0]}=${word[1]}]` : ""}`;
}

/** 开窗时挂一次:点了什么、按了哪枚单键 / 快捷键、窗口的来去、没人接住的错。 */
export function watchSteps(): void {
  document.addEventListener("click", (e) => { const n = nameOf(e.target); if (n) step(`tap ${n}`); }, true);
  document.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t?.isContentEditable ?? false);
    const mod = `${e.ctrlKey ? "Ctrl+" : ""}${e.metaKey ? "Cmd+" : ""}${e.altKey ? "Alt+" : ""}`;
    // 正在打字:单个字符一律不记(那是正文),只记回车、Esc 这类有名字的键和 Ctrl / Cmd 的组合。
    // ⚠ Alt 不算:苹果的 Option、欧洲键盘的 AltGr(Windows 报成 Ctrl+Alt)打出来的「…」「é」「@」也是正文。
    if (e.isComposing || ["Control", "Shift", "Alt", "Meta", "Process", "Unidentified", "Dead"].includes(e.key)) return;
    if (typing && e.key.length === 1 && (!(e.ctrlKey || e.metaKey) || e.getModifierState("AltGraph"))) return;
    if (typing && /^(Arrow|Backspace|Delete|Home|End|Page)/.test(e.key) && !mod) return;
    step(`key ${mod}${e.shiftKey ? "Shift+" : ""}${e.key === " " ? "Space" : e.key}`);
  }, true);
  document.addEventListener("visibilitychange", () => step(document.hidden ? "away" : "back"));
  window.addEventListener("error", (e) => step(`page error ${scrub(e.message)} (${e.filename.split("/").pop()}:${e.lineno}:${e.colno})`));
  window.addEventListener("unhandledrejection", (e) => step(`rejected ${scrub(String(e.reason))}`));
}
