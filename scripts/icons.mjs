#!/usr/bin/env node
// 从 shared/icon.svg 出全部应用图标:电脑、安卓、鸿蒙、iPhone,安装程序的侧边图,各商店要传的那张。
// 改形、改色只改那份母版,再跑一遍 `node scripts/icons.mjs`,然后肉眼看图。
//
// 每个尺寸都由 `tauri icon` 直接从矢量画,不是拿大图缩。这里只管哪家要哪种形:
//   圆角、四周留边  系统不替你切圆角的地方:Windows / macOS / Linux、鸿蒙启动页、微软商店。
//                   留边取 1/16,16 / 32 / 64…… 像素下边线都正好落在整像素上。
//   满幅、直角      系统自己切的地方:iPhone、鸿蒙桌面、国内外安卓商店。⛔ 苹果与华为不收带透明通道的,一律写成 RGB。
//   只有字          安卓的前景层(底色在 values/ic_launcher_background.xml;桌面只露中间 2/3)。
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const master = readFileSync(join(ROOT, "shared/icon.svg"), "utf8");
const [tile, SEAL] = master.match(/<rect [^>]*fill="(#\w{6})"\/>/);
const [, ink, PAPER, RED] = master.match(/(<path [^>]*stroke="(#\w{6})"[^>]*>\s*<circle [^>]*fill="(#\w{6})"\/>)/);

const work = mkdtempSync(join(tmpdir(), "zj-icons-"));
const svg = (name, viewBox, body) => writeFileSync(join(work, name), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`);
const seal = tile + ink;
/** 把 24 格的印摆进更大的方格,四周各留整张的 `edge`。 */
const framed = (edge) => { const side = 24 / (1 - 2 * edge); const m = side * edge; return `${-m} ${-m} ${side} ${side}`; };
svg("seal.svg", framed(1 / 16), seal);
svg("store.svg", framed(1 / 32), seal);
svg("full.svg", "0 0 24 24", `<rect width="24" height="24" fill="${SEAL}"/>${ink}`);
svg("tile.svg", "-8 -7 40 40", `<rect x="-8" y="-7" width="40" height="40" fill="${SEAL}"/>${ink}`);
svg("zi.svg", "-6 -6 36 36", ink);
svg("side.svg", "0 0 604 604", `<rect width="604" height="604" fill="${PAPER}"/><g transform="translate(239 135) scale(5.25)">${seal}</g>`);
writeFileSync(join(work, "all.json"), JSON.stringify({ default: "seal.svg", bg_color: SEAL, android_fg: "zi.svg", android_fg_scale: 100 }));

/** 跑一次 `tauri icon`;不给 `sizes` = 出它自带的整套。返回产物目录。 */
function draw(input, out, ...sizes) {
  execFileSync(process.execPath, [join(ROOT, "node_modules/@tauri-apps/cli/tauri.js"), "icon", join(work, input), "-o", join(work, out), ...sizes.flatMap((n) => ["-p", `${n}`])], { stdio: "pipe" });
  return join(work, out);
}

/** 读 `tauri icon` 写的 PNG(8 位 RGBA,不隔行)成像素。 */
function pixels(file) {
  const b = readFileSync(file), w = b.readUInt32BE(16), h = b.readUInt32BE(20), idat = [];
  if (b[24] !== 8 || b[25] !== 6 || b[28] !== 0) throw new Error(`不认得这种 PNG:${file}`);
  for (let o = 8; o < b.length; o += 12 + b.readUInt32BE(o)) if (b.toString("latin1", o + 4, o + 8) === "IDAT") idat.push(b.subarray(o + 8, o + 8 + b.readUInt32BE(o)));
  const raw = inflateSync(Buffer.concat(idat)), row = w * 4, px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < row; x++) {
    const left = x < 4 ? 0 : px[y * row + x - 4], up = y ? px[(y - 1) * row + x] : 0, corner = x < 4 || !y ? 0 : px[(y - 1) * row + x - 4];
    const dl = Math.abs(up - corner), du = Math.abs(left - corner), dc = Math.abs(left + up - 2 * corner);
    const guess = [0, left, up, (left + up) >> 1, dl <= du && dl <= dc ? left : du <= dc ? up : corner][raw[y * (row + 1)]];
    px[y * row + x] = raw[y * (row + 1) + 1 + x] + guess;
  }
  return { w, h, px };
}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4);
  let c = ~0;
  for (const v of body) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
  out.writeUInt32BE(~c >>> 0, data.length + 8);
  return out;
};

/** 去掉透明通道再写(满幅的那几张;真有一点透明就拒绝,别悄悄垫底色)。 */
function opaque(from, to) {
  const { w, h, px } = pixels(from), raw = Buffer.alloc((w * 3 + 1) * h), head = Buffer.alloc(13);
  for (let i = 0; i < w * h; i++) {
    if (px[i * 4 + 3] !== 255) throw new Error(`${from} 第 ${i} 点是透明的`);
    px.copy(raw, Math.floor(i / w) * (w * 3 + 1) + 1 + (i % w) * 3, i * 4, i * 4 + 3);
  }
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(to, Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

/** 安装程序侧边图:NSIS 只认 BMP。颜色都在「纸 — 墨」「墨 — 红点」两条线上 ⇒ 256 色各分一半,逐点取最近的。`cut` = 从方图正中裁出的宽。 */
function sidebar(from, to, cut) {
  const { w, h, px } = pixels(from), rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), [paper, dark, red] = [PAPER, SEAL, RED].map(rgb);
  const pal = Array.from({ length: 256 }, (_, i) => { const [a, z] = i < 128 ? [paper, dark] : [dark, red], t = (i % 128) / 127; return a.map((v, k) => Math.round(v + (z[k] - v) * t)); });
  const near = (o) => { let best = 0, d = Infinity; pal.forEach((c, i) => { const e = c.reduce((s, v, k) => s + (v - px[o + k]) ** 2, 0); if (e < d) { d = e; best = i; } }); return best; };
  const row = (cut + 3) & ~3, head = Buffer.alloc(54 + 1024), body = Buffer.alloc(row * h);
  head.write("BM"); head.writeUInt32LE(head.length + body.length, 2); head.writeUInt32LE(head.length, 10);
  head.writeUInt32LE(40, 14); head.writeInt32LE(cut, 18); head.writeInt32LE(h, 22); head.writeUInt16LE(1, 26); head.writeUInt16LE(8, 28); head.writeUInt32LE(body.length, 34); head.writeUInt32LE(256, 46);
  pal.forEach((c, i) => head.set([c[2], c[1], c[0]], 54 + i * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < cut; x++) body[(h - 1 - y) * row + x] = near((y * w + (w - cut) / 2 + x) * 4);
  writeFileSync(to, Buffer.concat([head, body]));
}

const to = (p) => join(ROOT, p);
const desk = draw("all.json", "desk"), full = draw("full.svg", "full"), big = join(full, "ios/AppIcon-512@2x.png");
for (const f of readdirSync(desk).filter((f) => /\.\w+$/.test(f))) copyFileSync(join(desk, f), to(`src-tauri/icons/${f}`));
for (const shell of ["android", "ohos"]) for (const f of readdirSync(to(`${shell}/src-tauri/icons`))) copyFileSync(join(desk, f), to(`${shell}/src-tauri/icons/${f}`));
cpSync(join(desk, "android"), to("android/src-tauri/gen/android/app/src/main/res"), { recursive: true });
for (const f of readdirSync(join(full, "ios"))) opaque(join(full, "ios", f), to(`ios/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/${f}`));
for (const at of ["AppScope", "entry/src/main"]) {
  opaque(big, to(`ohos/src-tauri/gen/ohos/${at}/resources/base/media/app_icon.png`));
  copyFileSync(join(desk, "icon.png"), to(`ohos/src-tauri/gen/ohos/${at}/resources/base/media/start_icon.png`));
}
sidebar(join(draw("side.svg", "side", 604), "604x604.png"), to("src-tauri/icons/installer-sidebar.bmp"), 328);
const flat = draw("full.svg", "flat", 142, 216, 512), store = draw("store.svg", "store", 300, 1080);
// 开始屏幕的磁贴(Windows 10):不给这两张,系统就拿小图标摆在格子正中,四周空一圈。中格底下要写名字,字摆得小一点、靠上一点。
opaque(join(flat, "142x142.png"), to("src-tauri/icons/tile/small.png"));
opaque(join(draw("tile.svg", "tile", 300), "300x300.png"), to("src-tauri/icons/tile/medium.png"));
opaque(join(flat, "512x512.png"), to("fastlane/metadata/android/en-US/images/icon.png"));
if (existsSync(to("store-assets"))) { // 公开的那棵树里没有这个目录
  opaque(big, to("store-assets/harmonyos/icon-1024-opaque.png"));
  opaque(join(flat, "216x216.png"), to("store-assets/huawei-android/icon-216.png"));
  opaque(join(flat, "512x512.png"), to("store-assets/yyb/icon-512.png"));
  copyFileSync(join(store, "300x300.png"), to("store-assets/windows/tile-300.png"));
  copyFileSync(join(store, "1080x1080.png"), to("store-assets/windows/box-1080.png"));
}
rmSync(work, { recursive: true, force: true });
console.log("图标都换好了,看一眼:git status --short");
