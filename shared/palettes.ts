// 配色有哪几套、这台设备选了哪一套。颜色本身全在旁边的 palettes.css,这里一个色值也没有。
// 只记在这台设备上(localStorage),不进同步 —— 和明暗同一条规矩。
// 默认那套不留痕:键空着、<html data-palette> 也空着 = 朱墨。
// 首帧之前由三只页面头上那段内联脚本先写上属性(晚一帧就是换色闪一下),规则与这里一致。
export const PALETTES = ["zhumo", "huaqing", "huaqing-deep", "songlv", "cilan"] as const;
export type Palette = (typeof PALETTES)[number];

const KEY = "zhujian.palette";

export function storedPalette(): Palette {
  const raw = localStorage.getItem(KEY);
  return PALETTES.find((p) => p === raw) ?? "zhumo";
}

export function storePalette(next: Palette): void {
  if (next === "zhumo") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, next);
}

/** 只上色,不记。 */
export function paintPalette(p: Palette): void {
  const root = document.documentElement;
  if (p === "zhumo") delete root.dataset.palette;
  else root.dataset.palette = p;
}

/** 设置里「配色」那一排,两端共用:一枚 = 一小块样子 + 名字,点一下当场换。
 *  那块样子的颜色就是 palettes.css 里它自己那套(`.pal[data-palette]`),跟着当前的亮 / 暗走;大小与排法各端的样式表写。 */
export function palettePicks(names: Record<Palette, string>, pick: (p: Palette) => void): HTMLElement {
  const row = document.createElement("div");
  row.className = "pal-picks";
  const paint = (): void => {
    const now = storedPalette();
    btns.forEach((b, i) => {
      const on = PALETTES[i] === now;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
  };
  const btns = PALETTES.map((p) => {
    const look = document.createElement("span");
    look.className = "pal";
    look.dataset.palette = p;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pal-pick";
    b.append(look, names[p]);
    b.addEventListener("click", () => {
      pick(p);
      paint();
    });
    return b;
  });
  paint();
  row.append(...btns);
  return row;
}
