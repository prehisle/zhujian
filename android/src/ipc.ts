// 手机版叫壳做事的那一下:官方那份 `invoke` 外面包一层,记进「刚才做过什么」(shared/ipc.ts)。⛔ 别处别直接引官方那份。
import { invoke as raw } from "@tauri-apps/api/core";
import { noted } from "../../shared/ipc";

export const invoke = noted(raw);
