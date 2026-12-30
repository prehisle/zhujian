// 读 shared/palettes.css(五套配色),给 check-theme-drift 与 check-contrast 用。
// 只认那份文件约好的形:每块恰好两条选择器 —— 页面上的那条 `:root…`,和设置里色板的孪生 `.pal[data-palette…]`。
// 别的形状一律抛:认漏一块,就是有一套配色没人核过,而门禁照样绿。
import { readFileSync } from "node:fs";
import { R } from "./css-docs.mjs";

const CSS = "shared/palettes.css", TS = "shared/palettes.ts";
const DARK = '[data-theme="dark"]', DEFAULT = "zhumo";

/** 名单取自 palettes.ts 的 PALETTES —— 应用真拿来画那排色板的那一份。 */
function names() {
  const m = /export const PALETTES = \[([^\]]*)\] as const/.exec(readFileSync(R(TS), "utf8"));
  if (!m) throw new Error(`${TS} 里读不出 PALETTES`);
  const out = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  if (out[0] !== DEFAULT || out.length < 2) throw new Error(`${TS} 的 PALETTES 头一个该是 ${DEFAULT}、且不止一套:读到 ${out.join(" / ")}`);
  return out;
}

/** 所有块:{ dark, op, key, decls }。op 空 = 默认那套;"=" 恰好这一套;"^=" 这个字头的几套。 */
function blocks() {
  const css = readFileSync(R(CSS), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  let rest = css;
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rest = rest.replace(m[0], "");
    const sels = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
    const bad = () => new Error(`${CSS} 里有看不懂的一块:「${sels.join(", ")}」`);
    if (sels.length !== 2) throw bad();
    const page = /^:root(?:\[data-palette(\^?=)"([a-z-]+)"\])?(\[data-theme="dark"\])?$/.exec(sels[0]);
    if (!page) throw bad();
    const [, op = "", key = "", dark] = page;
    if (sels[1] !== `${dark ? DARK + " " : ""}.pal[data-palette${op || "="}"${key || DEFAULT}"]`) throw bad();
    const decls = {};
    for (const line of m[2].split(";").map((s) => s.trim()).filter(Boolean)) {
      const d = /^(--[a-z0-9-]+)\s*:\s*([\s\S]+)$/.exec(line);
      if (!d) throw new Error(`${CSS}「${sels[0]}」里有一行不是令牌:「${line}」`);
      if (d[1] in decls) throw new Error(`${CSS}「${sels[0]}」里 ${d[1]} 写了两遍`);
      if (d[2].includes("color-mix")) throw new Error(`${CSS}「${sels[0]}」的 ${d[1]} 用了 color-mix —— 老手机的网页部件不认,整条作废`);
      decls[d[1]] = d[2].replace(/\s+/g, " ");
    }
    out.push({ dark: !!dark, op, key, decls, sel: sels[0] });
  }
  if (rest.trim()) throw new Error(`${CSS} 里有块以外的东西:「${rest.trim().slice(0, 60)}」`);
  return out;
}

/** 朱墨那两块写了什么(原样,没并过):check-theme-drift 拿它当令牌表的一份。 */
export function defaultPalette() {
  const own = blocks().filter((b) => !b.op);
  if (own.length !== 2 || own[0].dark || !own[1].dark) throw new Error(`${CSS} 开头该是朱墨的亮、暗各一块`);
  return { light: own[0].decls, dark: own[1].decls };
}

/** 每一套真正生效的两张表:[{ name, light, dark }]。次序照 CSS 的层叠:属性少的先上,同样多的看谁在后。 */
export function palettes() {
  const all = blocks(), list = names(), base = defaultPalette();
  const hits = (b, name) => !b.op || (b.op === "=" ? name === b.key : name.startsWith(b.key));
  for (const b of all) {
    if (!list.some((n) => hits(b, n)) || (b.op === "=" && !list.includes(b.key))) throw new Error(`${CSS} 的「${b.sel}」对不上 ${TS} 里的任何一套`);
    for (const k of Object.keys(b.decls)) if (!(k in base.light)) throw new Error(`${CSS} 的「${b.sel}」里 ${k} 在朱墨那块没有 —— 默认那套用到它就是空的`);
    if (!b.op || b.dark) continue;
    const twin = all.find((x) => x.dark && x.op === b.op && x.key === b.key);
    const a = Object.keys(b.decls).sort().join(), z = Object.keys(twin?.decls ?? {}).sort().join();
    if (a !== z) throw new Error(`${CSS} 的「${b.sel}」亮、暗两块的键不一样多 —— 漏的那枚夜里会露出白天的值`);
  }
  const weight = (b) => (b.op ? 1 : 0) + (b.dark ? 1 : 0);
  return list.map((name) => {
    const mine = all.filter((b) => hits(b, name));
    if (name !== DEFAULT && !mine.some((b) => b.op)) throw new Error(`${TS} 里的 ${name} 在 ${CSS} 里没有自己的一块`);
    const table = (dark) => Object.assign({}, ...mine.filter((b) => dark || !b.dark).map((b, i) => ({ b, i })).sort((x, y) => weight(x.b) - weight(y.b) || x.i - y.i).map((x) => x.b.decls));
    return { name, light: table(false), dark: table(true) };
  });
}
