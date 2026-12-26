// 备份落点的苹果那份:没有「挑文件夹」这一步,一律放进「文件」应用里「朱简」那个文件夹(应用自己的 Documents)——
// 不要授权、不会失效。与安卓那份同一个导出面,由 `ios/vite.config.ts` 在构建期换进去。
//
// 安卓那条桥要防的(选择器开着时应用被回收、拷到一半、授权被撤)这边都不存在:搬进去是同一块盘上的改名,
// 要么整份在新地方,要么还在原处 ⇒ 没有在飞记录、没有轮询。
import { invoke } from "../../android/src/ipc";
import { errText } from "../../android/src/err";
import type * as phone from "../../android/src/saf";

export type SafTransfer = phone.SafTransfer;
export type SafStartup = phone.SafStartup;
export type SafTree = phone.SafTree;
export type SafItem = phone.SafItem;
export type SafList = phone.SafList;
export type SafDone = phone.SafDone;

export const PICKS_FOLDER: boolean = false;

export function hasBridge(): boolean {
  return true;
}

export function currentTree(): SafTree {
  return { configured: true, writable: true };
}

export function startupState(): SafStartup {
  return { recordUnknown: false, cleanupFailed: false, busy: false, last: null };
}

/** 中转区的路径只有 Rust 那一份算法,没有第二个人要对。 */
export function outboxProblem(): Promise<string> {
  return Promise.resolve("");
}

export function pickTree(): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> {
  throw new Error("这一端不挑文件夹(PICKS_FOLDER=false 却走到了这里)");
}

export function listTree(all: boolean): Promise<SafList> {
  return invoke<SafList>("ios_backup_list", { all });
}

export async function putFile(outboxName: string): Promise<SafDone> {
  try {
    await invoke("ios_backup_put", { name: outboxName });
    return { ok: true, kind: "put", localName: outboxName, displayName: outboxName };
  } catch (e) {
    return { ok: false, error: errText(e), canRetry: true };
  }
}

export async function fetchFile(docId: string): Promise<SafDone> {
  try {
    return { ok: true, kind: "fetch", localName: await invoke<string>("ios_backup_fetch", { name: docId }), displayName: docId };
  } catch (e) {
    return { ok: false, error: errText(e), canRetry: false };
  }
}
