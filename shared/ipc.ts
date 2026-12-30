// 前端叫壳做事的那一下(`invoke`)外面包一层:多做的只有一样 —— 往「刚才做过什么」里记一笔(trail.ts,#154)。
// 两端各有一份 `ipc.ts` 把自己那份 `invoke` 递进来,别处一律从那份拿。
// ⛔ shared/ 里不许 import npm 包:云端打手机包只装 android/ 那份依赖,从这儿往上一份都找不到
//    (本机仓根那份 node_modules 会替它挡着,看不出来)。
// 只记命令名、成没成、慢不慢、出错的原话(引号里的字抹掉);⛔ 参数与返回一个字都不碰。
import { scrub, step } from "./trail";

/** 纯读的、壳自己来回的:成了不记(同步每来一条就重拉一遍,会把人做的事挤出去);出错照记。 */
const READS = /^(list_|get_|take_|search_|sync_status|db_info|idea_stats|locate_item|revision_texts|trash_counts|sealed_counts|item_comment_counts|board_column_gate|device_identity|find_space|foreground_space|startup_gate|import_check|hotkey_conflicts|wm_composited|from_ms_store|put_item_thumb|backup_(status|list|auto_status)|set_(foreground_space|crash_diag|tray_words)|plugin:)/;
/** 慢到人能觉出来的才写时长。 */
const SLOW = 300;

export function noted<A extends unknown[]>(raw: <T>(cmd: string, ...rest: A) => Promise<T>): <T>(cmd: string, ...rest: A) => Promise<T> {
  return <T>(cmd: string, ...rest: A): Promise<T> => {
    const t0 = performance.now();
    const p = raw<T>(cmd, ...rest);
    const took = (): string => {
      const ms = Math.round(performance.now() - t0);
      return ms < SLOW ? "" : ` (${ms} ms)`;
    };
    p.then(
      () => {
        const slow = took();
        if (slow || !READS.test(cmd)) step(`${cmd} ✓${slow}`);
      },
      (e: unknown) => step(`${cmd} ✗${took()} ${scrub(String(e))}`),
    );
    return p;
  };
}
