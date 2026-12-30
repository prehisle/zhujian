// 标签颜色画出来是哪一枚。库里存的是挑色那排的八个色值(用户数据,一个不改),画的时候换成 palettes.css 里对应的那枚 ——
// 色相照旧,深浅收成一档,亮暗各一份。不在这八个里的(以后加的、别的版本写的)原样画。
const PAINT: Record<string, string> = {
  "#c0563f": "var(--tag-red)",
  "#cc8b3c": "var(--tag-amber)",
  "#7f8b3a": "var(--tag-olive)",
  "#3f8272": "var(--tag-green)",
  "#3f7a99": "var(--tag-blue)",
  "#6b5b95": "var(--tag-violet)",
  "#a8577e": "var(--tag-pink)",
  "#7a7166": "var(--tag-grey)",
};

export function tagPaint(stored: string): string {
  return PAINT[stored] ?? stored;
}
