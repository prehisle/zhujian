// 前端叫壳做事的那一下(`invoke`),两端都从这里拿:多做的只有一样 —— 往「刚才做过什么」里记一笔(trail.ts,#154)。
// 只记命令名、成没成、慢不慢、出错的原话(引号里的字抹掉);⛔ 参数与返回一个字都不碰。
import { invoke as raw, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { scrub, step } from "./trail";

/** 纯读的、壳自己来回的:成了不记(同步每来一条就重拉一遍,会把人做的事挤出去);出错照记。 */
const READS = /^(list_|get_|take_|search_|sync_status|db_info|idea_stats|locate_item|revision_texts|trash_counts|sealed_counts|item_comment_counts|board_column_gate|device_identity|find_space|foreground_space|startup_gate|hotkey_conflicts|wm_composited|from_ms_store|put_item_thumb|backup_(status|list|auto_status)|set_(foreground_space|crash_diag|tray_words)|plugin:)/;
/** 慢到人能觉出来的才写时长。 */
const SLOW = 300;

export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const t0 = performance.now();
  const p = raw<T>(cmd, args, options);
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
}
