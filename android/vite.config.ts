import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { policyAsset } from "../scripts/lib/policy-asset.mjs";
import { buildStampDefine } from "../scripts/lib/build-stamp.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// 668 起安卓自己也有渠道分叉(见 src/channel.ts 头注):默认(不设 `ZJ_ANDROID_CHANNEL`)
// 编译出的仍是今天在用的官网下载版;要出商店包才显式置(`node scripts/build-android.mjs --channel-cn` /
// `--channel-play` 帮你置)。每家换哪一份接缝、烤哪一站的隐私政策:
const STORE_CHANNELS: Record<string, { file: string; site: string }> = {
  cn: { file: "src/channel.cn.ts", site: "site-cool" }, // 国内商店
  play: { file: "src/channel.play.ts", site: "site-app" }, // Google Play(#123)
};
const channelName = process.env.ZJ_ANDROID_CHANNEL;
const store = channelName ? STORE_CHANNELS[channelName] : undefined;
if (channelName && !store) throw new Error(`ZJ_ANDROID_CHANNEL=${channelName} 不认得,只有 ${Object.keys(STORE_CHANNELS).join(" / ")}`);

/**
 * 商店渠道 seam:把 `./channel` 改指到那一家的那份(上表 file)。⛔ fail-closed,与
 * `ohos/vite.config.ts` 里那个 `seam()` 同一份纪律(源码见那份文件头注)——
 * 两份导出名对不上就构建期报错,别等运行期在设备上炸出一个 `undefined` 当地址用。
 */
function channelSeam(file: string): Plugin {
  const target = resolve(here, file);
  const source = resolve(here, "src/channel.ts");
  const seamDir = resolve(here, "src");
  const norm = (p: string) => p.replace(/\\/g, "/");
  return {
    name: "zhujian-channel-seam",
    enforce: "pre",
    buildStart() {
      const names = (file: string) =>
        [...readFileSync(file, "utf8").matchAll(/^export (?:async )?(?:function|const|type) (\w+)/gm)]
          .map((m) => m[1])
          .sort();
      const want = names(source);
      const got = names(target);
      if (want.length === 0) this.error(`渠道接缝 ${source} 一个导出都没解析到 —— 提取器失灵或文件变了形。`);
      if (want.join(",") !== got.join(",")) {
        const missing = want.filter((n) => !got.includes(n));
        const extra = got.filter((n) => !want.includes(n));
        this.error(
          `渠道接缝两份对不上 —— 少了 [${missing}] / 多了 [${extra}]。\n` +
            `  官网那份(真相源) ${source}\n  商店那份 ${target}`,
        );
      }
    },
    resolveId(id, importer) {
      if (id !== "./channel" || !importer) return null;
      return norm(importer).startsWith(norm(seamDir)) ? target : null;
    },
  };
}

// 端口钉死 1420(tauri.conf.json devUrl 同值);host 0.0.0.0 供安卓真机 dev 模式
// 从局域网访问 dev server(探针工程同款)。
export default defineConfig({
  clearScreen: false,
  // 安卓 11 出厂带的网页部件就是 Chrome 83,国内手机多半更新不了 ⇒ 语法照它打包;缺的方法在 src/old-webview.ts。
  // ⚠ index.html 里那段样式不过打包工具:只在新部件上认的简写(`inset`、`*-inline`、`*-block`、`aspect-ratio`)⛔ 别写。
  build: { target: "chrome83" },
  // 构建身份戳(701),与桌面同一份注入器。⛔ 别以为「手机端反正有更新条」就不需要它:
  // 用户那台 vivo 从此跑的是没发版的包,versionName 分不出轮次(与桌面同病)。
  define: buildStampDefine(),
  // 651:把**这条渠道**的隐私政策页烤进产物 —— 境外渠道连境外服务器、政策正文也是
  // 境外那一版;国内渠道包连境内服务器,必须换成 site-cool/ 那份,否则
  // 包里装的是一份对这只包不成立的政策(两份正文关于「数据在哪儿」刻意不同)。
  plugins: [
    policyAsset(resolve(here, `../${store?.site ?? "site-app"}/privacy.html`)),
    ...(store ? [channelSeam(store.file)] : []),
  ],
  server: {
    port: 1420,
    strictPort: true,
    host: "0.0.0.0",
    // 673:两端共用的纯逻辑住仓根 `shared/`,在本工程 root 之外。vite 的 dev server 默认只放行
    // 工作区根(仓根 package.json 没有 workspaces,它算出来的工作区根就是本目录)⇒ 不放行的话
    // `tauri android dev` 里页面取 `/@fs/…/shared/checklist.ts` 是 403,而 `vite build` 不受此限
    // (rollup 按文件系统解析)—— 只 build 绿会以为通了。放行整个仓根,不逐文件列(下一份搬进来时
    // 这里不用再动)。
    fs: { allow: [resolve(here, "..")] },
    watch: {
      // 本工程自己的 crate target(根工程的 vite 有同款名单,理由见那边注释)。
      ignored: ["**/src-tauri/target/**"],
    },
  },
});
