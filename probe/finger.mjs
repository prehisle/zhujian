// 真手指:点 / 划 / 按住再拖。用 AXe 1.8(7 月那版)。⛔ 别换新版:2.3 要求屏幕状态的读数不超过 1 秒,
// GitHub 的苹果机器慢,读数常有 1–2.4 秒旧 ⇒ 整下拒发(「The input was refused」)。
// 1.8 发不出「从屏幕最左边划」那一下,那种走 gesture.mjs(苹果自己的界面测试)。
import { execFileSync } from "node:child_process";
const run = (a) => execFileSync(process.env.AXE, a, { encoding: "utf8", timeout: 90000, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] }).trim();
const nap = (s) => execFileSync("sleep", [String(s)]);
const why = (e) => `${String(e?.stderr ?? "").trim()} ${String(e?.stdout ?? "").trim()}`.trim() || String(e);

export function finger(U, log) {
  let ready = false;
  /** 往状态栏正中空点到点得动为止:模拟器刚起来那一阵它会说「No translation object returned」。 */
  const pick = () => {
    for (let k = 1; k <= 12; k += 1) {
      try { run(["tap", "-x", "200", "-y", "4", "--udid", U]); ready = true; return `第 ${k} 回发得出去`; }
      catch (e) { log(`     第 ${k} 回没发出去:`, why(e).slice(0, 200)); nap(4); }
    }
    throw new Error("点击工具一直发不出去");
  };
  // 机器一忙它会突然说「No translation object returned」,过一两秒就好 ⇒ 只对这一句重发。
  const go = (a) => {
    if (!ready) pick();
    for (let k = 1; ; k += 1) {
      try { return run([...a, "--udid", U]); }
      catch (e) {
        if (k === 8 || !why(e).includes("No translation object")) throw e;
        log(`     点击工具第 ${k} 回没发出去,再发一次`);
        nap(2);
      }
    }
  };
  const xy = (x, y) => ["-x", String(Math.round(x)), "-y", String(Math.round(y))];
  return {
    pick,
    tap: (x, y) => go(["tap", ...xy(x, y)]),
    swipe: (x1, y1, x2, y2, s = 0.4) => go(["swipe", "--start-x", String(x1), "--start-y", String(y1), "--end-x", String(x2), "--end-y", String(y2), "--duration", String(s)]),
    /** 按住不动 s 秒再抬起(长按)。 */
    down: (x, y) => go(["touch", ...xy(x, y), "--down"]),
    up: (x, y) => go(["touch", ...xy(x, y), "--up"]),
    hold: (x, y, s = 1.2) => { go(["touch", ...xy(x, y), "--down"]); nap(s); return go(["touch", ...xy(x, y), "--up"]); },
    /** 按住 hold 秒再拖过去:拆成按下、停、一格一格挪、抬起。 */
    drag: (x1, y1, x2, y2, hold = 0.7) => {
      go(["touch", ...xy(x1, y1), "--down"]);
      nap(hold);
      for (let i = 1; i <= 8; i += 1) go(["touch", ...xy(x1 + ((x2 - x1) * i) / 8, y1 + ((y2 - y1) * i) / 8), "--down"]);
      nap(0.2);
      return go(["touch", ...xy(x2, y2), "--up"]);
    },
  };
}
