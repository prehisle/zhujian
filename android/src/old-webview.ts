// 安卓 11 出厂带的网页部件是 Chrome 83,国内手机多半更新不了它。朱简写着支持安卓 11,可在那上面首页只剩一行「时间轴读取失败」
// (2026-12-26 模拟器实录:`replaceChildren is not a function`)。它缺的几样补在这里,`main.ts` 第一行引进来。
// 语法归打包目标管(`vite.config.ts` 的 `build.target`)。⛔ 认得这些写法的机器上,这份文件一样都不做。

if (!String.prototype.replaceAll) {
  // 全仓只拿「字符串换字符串」用它 ⇒ 只补这一种
  String.prototype.replaceAll = function (this: string, from: string | RegExp, to: unknown): string {
    if (typeof from !== "string" || typeof to !== "string") throw new TypeError("replaceAll: strings only");
    return this.split(from).join(to);
  } as String["replaceAll"];
}

if (!Element.prototype.replaceChildren) {
  const put = function (this: Element, ...nodes: (Node | string)[]): void {
    this.textContent = "";
    this.append(...nodes);
  };
  Element.prototype.replaceChildren = put;
  DocumentFragment.prototype.replaceChildren = put as DocumentFragment["replaceChildren"];

  // 弹性排版的 `gap` 从 84 版起才认 ⇒ 卡片、药丸、钮全贴在一起。量一下,真不认才补。
  const probe = document.createElement("div");
  probe.style.cssText = "display:flex;flex-direction:column;row-gap:1px;position:absolute";
  probe.append(document.createElement("i"), document.createElement("i"));
  document.body.append(probe);
  const flexGap = probe.scrollHeight === 1;
  probe.remove();
  if (!flexGap) for (const sheet of document.styleSheets) spread(sheet);
}

/** 样式表里每条带 `gap` 的弹性排版,紧跟着补一条外边距:相邻两个之间让开同样宽;会折行的那几排改成每枚右边、下边各让一份。
 *  插在原规则后面,孩子自己写了外边距的照旧赢。倒着走,插进去的不动前面的下标。 */
function spread(list: CSSStyleSheet | CSSGroupingRule): void {
  for (let i = list.cssRules.length - 1; i >= 0; i -= 1) {
    const rule = list.cssRules[i];
    if (rule instanceof CSSGroupingRule) spread(rule);
    if (!(rule instanceof CSSStyleRule)) continue;
    const { rowGap, columnGap, display, flexDirection, flexWrap } = rule.style;
    if ((rowGap === "" && columnGap === "") || display.includes("grid")) continue;
    const to = (tail: string): string => rule.selectorText.split(",").map((s) => s + tail).join(",");
    const css = flexDirection.startsWith("column")
      ? `${to(" > * + *")} { margin-left: 0; margin-top: ${rowGap}; }`
      : flexWrap === "wrap"
        ? `${to(" > *")} { margin-right: ${columnGap || "0"}; margin-bottom: ${rowGap || "0"}; }`
        : `${to(" > * + *")} { margin-left: ${columnGap}; }`;
    list.insertRule(css, i + 1);
  }
}
