// ssh / scp 断线就重来(#164:去两台服务器的路都时断时续)。
// 只认断线:ssh 自己的退出码 255;scp 断线也可能回 1,它只是覆盖同名文件,重来无害。
// ⛔ 断线时不知道那条命令跑没跑过 ⇒ 只给它跑两遍也一样的命令。
import { execFileSync } from "node:child_process";

export function remoteRun(cmd, args, opts = {}) {
  for (let i = 1; ; i += 1) {
    try {
      return execFileSync(cmd, ["-o", "ConnectTimeout=20", ...args], { encoding: "utf8", ...opts });
    } catch (e) {
      if (i === 4 || !(e.status === 255 || cmd === "scp")) throw e;
      console.log(`   第 ${i} 回没连上,歇几秒再来`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000 * i);
    }
  }
}
