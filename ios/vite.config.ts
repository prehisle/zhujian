import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { policyAsset } from "../scripts/lib/policy-asset.mjs";
import { buildStampDefine } from "../scripts/lib/build-stamp.mjs";

// 朱简 iPhone 版的前端构建。照 `ohos/vite.config.ts`:root 指到 `android/`,界面一行不复制,
// 只在构建期把四条接缝(`platform` = 这一端有没有那座桥,`channel` = 这份包发给谁,`saf` = 备份放哪儿,
// `locales` = 换个说法的那几句)换成这边的四份。
// 为什么这么接、为什么两份导出面要逐个比,都在那一份的头注。

const here = dirname(fileURLToPath(import.meta.url));
const androidRoot = resolve(here, "../android");
const norm = (p: string) => p.replace(/\\/g, "/");

function seam(mod: string, file = `${mod}.ts`): Plugin {
  const target = resolve(here, `src/${mod}.ts`);
  const source = resolve(androidRoot, `src/${file}`);
  return {
    name: `zhujian-${mod}-seam`,
    enforce: "pre",
    buildStart() {
      const names = (file: string) =>
        [...readFileSync(file, "utf8").matchAll(/^export (?:async )?(?:function|const|type) (\w+)/gm)].map((m) => m[1]).sort();
      const want = names(source);
      const got = names(target);
      if (want.length === 0) this.error(`接缝 ${source} 一个导出都没解析到 —— 提取器失灵或文件变了形。`);
      const missing = want.filter((n) => !got.includes(n));
      const extra = got.filter((n) => !want.includes(n));
      if (missing.length > 0 || extra.length > 0) {
        this.error(`接缝 ${mod} 两份对不上 —— 少了 [${missing}] / 多了 [${extra}](${target})。`);
      }
    },
    resolveId(id, importer) {
      if (id !== `./${mod}` || !importer) return null;
      return norm(importer).startsWith(norm(resolve(androidRoot, "src"))) ? target : null;
    },
  };
}

export default defineConfig({
  clearScreen: false,
  define: buildStampDefine(),
  root: androidRoot,
  plugins: [seam("platform"), seam("channel"), seam("saf"), seam("locales", "locales/index.ts"), policyAsset(resolve(here, "../site-app/privacy.html"))],
  build: { outDir: resolve(here, "dist"), emptyOutDir: true },
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/target/**"] } },
});
