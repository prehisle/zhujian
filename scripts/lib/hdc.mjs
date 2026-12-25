// hdc 在哪、对哪一台说话 —— 鸿蒙那几支脚本共用这一处,两个环境变量:
//   OHOS_HDC     hdc 的完整路径,必填:先 `source "$LOCALAPPDATA/ohos-sdk/ohenv.sh"`(skill `zhujian-ohos-verify` 第 0 节)
//   OHOS_TARGET  同时连着几台时点名是哪台(`hdc list targets` 里那一串,如 `127.0.0.1:15557`)
import { existsSync } from "node:fs";

export function hdcPath() {
  const p = process.env.OHOS_HDC;
  if (!p || !existsSync(p)) {
    throw new Error(`OHOS_HDC 没指到 hdc(现在是「${p ?? ""}」):先 source "$LOCALAPPDATA/ohos-sdk/ohenv.sh"`);
  }
  return p;
}

/** 给 hdc 的整串参数:设了 OHOS_TARGET 就点名那一台。 */
export const hdcArgs = (args) => (process.env.OHOS_TARGET ? ["-t", process.env.OHOS_TARGET, ...args] : args);
