// 桌面正文字体(#116,用户 2026-12-23 看图选的「思源宋体、稍粗一档」):此前走系统的宋体(SimSun),
// 那是给低分屏配的点阵时代字形,笔画细、放大了发虚。桌面包自带 Noto Serif SC 可变字体(@fontsource-variable,
// OFL-1.1,许可证随包 = src-tauri/licenses/),`src/theme.css` 的 --font-serif 栈里排在 Georgia 后面;
// 手机与官网不带这份字体,同一条栈在那两处自己往后退,观感不变。
//
// 字体包给的样式表在这里改五处,每一处都数清楚个数 —— 包升级换了形就当场抛,别静默漏改:
//   ① 字体名去掉「Variable」,与装在系统里的同名字体是同一个名字;
//   ② 行高照宋体:思源自带的上下留白大得多(1.15 / 0.29),没写死行高的地方会整行变高。WebKit 不认这三条,
//      mac / Linux 上那几处行会略高,知情;
//   ③ 字重从 500 起:正文要的 400 落在 500 上(= 用户选的「稍粗一档」),标题的 600 不动;
//   ④ 载入时先留白、不先画宋体再换(字就在本机包里,几毫秒);
//   ⑤ 「✓」不归它画:它的 ✓ 是一枚「√」,而朱简拿 ✓ 当「做完了」的记号。
const CSS = "@fontsource-variable/noto-serif-sc/wght.css";

function swap(css, from, to, want) {
  const got = css.split(from).length - 1;
  if (want === 0 || got !== want)
    throw new Error(`正文字体的样式表换了形:「${from}」该有 ${want} 处、实得 ${got} 处。回来核 scripts/lib/serif-font.mjs`);
  return css.replaceAll(from, to);
}

export function serifFont() {
  return {
    name: "zhujian-serif-font",
    enforce: "pre",
    transform(css, id) {
      if (!id.split("?")[0].replaceAll("\\", "/").endsWith(CSS)) return null;
      const faces = css.split("@font-face").length - 1;
      let out = swap(
        css,
        "font-family: 'Noto Serif SC Variable';",
        'font-family: "Noto Serif SC";\n  ascent-override: 88%;\n  descent-override: 12%;\n  line-gap-override: 0%;',
        faces,
      );
      out = swap(out, "font-weight: 200 900;", "font-weight: 500 900;", faces);
      out = swap(out, "font-display: swap;", "font-display: block;", faces);
      out = swap(out, "U+2712-2718", "U+2712,U+2715-2718", 1);
      return { code: out, map: null };
    },
  };
}
