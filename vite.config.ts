import { defineConfig } from "vite";
import { resolve } from "node:path";
import { buildStampDefine } from "./scripts/lib/build-stamp.mjs";
import { serifFont } from "./scripts/lib/serif-font.mjs";

// Tauri expects a fixed dev port and a static `dist` build output.
// Three windows = three HTML entry points: capture (the floating quick-capture
// window) + notebook (the single main window hosting all browse/manage views)
// + lightbox(606 起看大图那层遮罩自己是一只铺满显示器的透明置顶窗;此前它长在
// 主窗的 DOM 上,于是「看起来像全屏」只能靠去动主窗的几何 —— 用户两次否掉了那条路)。
export default defineConfig({
  clearScreen: false,
  // 构建身份戳(701):这只产物是从哪棵树出来的。⛔ 三个 vite 工程都要有,漏一个
  // 那一端就在运行期报 `__ZJ_BUILD__ is not defined`(注入侧顶注写了为什么不留兜底)。
  define: buildStampDefine(),
  plugins: [serifFont()],
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // 每只独立 crate 的 target 都不看:几千个文件对着老内核 inotify 默认上限 8192,`cargo test` 重写 target 时
      // 轻则 dev server 卡、重则 **ENOSPC 当场退出**(484 实测)。按目录名通配,新开一只 crate 不用回来加
      // (此前逐只列,漏过两回)。work_data = 本机工作区(不进 git):隔离实例的 WebView2 数据放在里面,临时文件一闪
      // 而过,看它就 **EBUSY 当场退出**(2026-12-25 撞到)。
      // ⚠ 这不是「dev server 该忽略什么」的全集:`.zjshots/` / `dist/` 等都在 watch 面里。644 量过:全树 8840 个
      // watcher 才占 134 MB ⇒ **减 watcher 省不下内存,别为省内存来改这里**。
      // `.chrome-profile/`(无头 Chrome 的用户目录,`scripts/lib/headless-chrome.mjs`)同一种死法:开着 vite 跑静态门禁就撞上。
      ignored: ["**/target/**", "**/work_data/**", "**/.chrome-profile/**"],
    },
  },
  build: {
    outDir: "dist",
    target: "esnext",
    rollupOptions: {
      input: {
        capture: resolve(__dirname, "index.html"),
        notebook: resolve(__dirname, "notebook.html"),
        lightbox: resolve(__dirname, "lightbox.html"),
      },
    },
  },
});
