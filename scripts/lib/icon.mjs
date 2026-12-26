// 应用图标的母版(shared/icon.svg)原样拿来内嵌进网页:官网生成器、分享卡、商店图都画这一枚。去掉注释,别带进产物。
import { readFileSync } from "node:fs";
export const ICON_SVG = readFileSync(new URL("../../shared/icon.svg", import.meta.url), "utf8").replace(/\s*<!--[\s\S]*?-->/g, "").replace(/\n\s*/g, "");
