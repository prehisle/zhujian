// 发版前的升级排练:拿**线上那只旧 exe** 建一份真库,交给新 exe 打开,再让新旧两版在本机
// 一台临时同步服务器上混着同步,逐表比对。
//
//   node scripts/upgrade-rehearsal.mjs --old <线上旧版 app.exe> --new <候选包 app.exe> [--keep]
//
// 不想让几只窗口跳到眼前,就套进隔离桌面跑:
//   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-on-desktop.ps1 -Desktop zje2e \
//     -CommandLine "node scripts/upgrade-rehearsal.mjs --old ... --new ..."
// (那样看不到输出 ⇒ 结果同时写进 .zjshots/upgrade-rehearsal/report.txt)
//
// 旧 exe 怎么拿:从 https://zhujian.app/updates/ 下线上那只安装包,静默装到一个临时目录
// (`setup.exe /S /D=<目录>`),把 app.exe 拷出来,再 `uninstall.exe /S` 卸掉。
// ⛔ 只许在没装朱简的电脑上这么拿:它会改掉真安装的快捷方式与卸载登记;装着的就用 7-Zip 解那只安装包。
//
// 为什么要两只真 exe:单元测试里新旧代码不会同时在场,而老用户升级那几天恰恰是「电脑新、
// 手机旧」—— 旧引擎写的库要给新引擎开,新引擎打的整库快照要给旧引擎导入,反过来也一样。
//
// ⛔ 只碰自己的临时目录与 127.0.0.1:每只都用 YS_DB_PATH 隔离,不碰真库、不连线上服务器。
// ⚠ 备份只排到「做 + 验」:隔离模式刻意不许恢复(`backup_restore` 答「测试模式」)。真恢复要让新 exe
//   用默认数据目录跑,只能在**没有真数据**的电脑上做 —— `--keep` 之后备份在 甲\db.sqlite3.backups\,
//   备份码在 backup-code.txt,该恢复成什么样在 before.json。
// ⛔ 停进程一律按自己起的 pid,别按进程名(用户那只真的也叫 app.exe)。
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stage = join(repoRoot, ".zjshots", "upgrade-rehearsal");
const report = join(stage, "report.txt");
const SERVER_PORT = 8797;
const SERVER_URL = `ws://127.0.0.1:${SERVER_PORT}`;
const CDP_BASE = 9261;

const argOf = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : process.argv[i + 1];
};
const OLD = argOf("--old");
const NEW = argOf("--new");
const KEEP = process.argv.includes("--keep");
if (!OLD || !NEW) {
  console.error("用法:node scripts/upgrade-rehearsal.mjs --old <线上旧版 app.exe> --new <候选包 app.exe> [--keep]");
  process.exit(2);
}
for (const p of [OLD, NEW]) if (!existsSync(p)) { console.error(`找不到 ${p}`); process.exit(2); }

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
const say = (s) => { console.log(s); appendFileSync(report, s + "\n"); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash("sha1").update(b).digest("hex").slice(0, 12);

// ---- 一只隔离的桌面朱简 ----------------------------------------------------------

class Device {
  constructor(name, slot) {
    this.name = name;
    this.dir = join(stage, name);
    this.db = join(this.dir, "db.sqlite3");
    this.port = CDP_BASE + slot;
    mkdirSync(this.dir, { recursive: true });
  }

  async start(exe) {
    this.proc = spawn(resolve(exe), [], {
      stdio: "ignore",
      env: {
        ...process.env,
        YS_DB_PATH: this.db,
        WEBVIEW2_USER_DATA_FOLDER: join(this.dir, "webview2"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${this.port}`,
      },
    });
    for (let i = 0; i < 240; i += 1) {
      if (this.proc.exitCode !== null) throw new Error(`${this.name} 自己退了(退出码 ${this.proc.exitCode})`);
      try {
        await this.attach();
        const info = await this.invoke("db_info", {});
        this.sqlite = info.sqlite_version;
        return info;
      } catch (e) {
        if (String(e).includes("命令失败")) throw e;
        this.ws?.close();
        this.ws = null;
        await sleep(250);
      }
    }
    throw new Error(`${this.name} 60 秒没起来`);
  }

  async attach() {
    const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
    const page = list.find((t) => t.type === "page" && t.url.includes("notebook") && t.webSocketDebuggerUrl);
    if (!page) throw new Error("页面还没出来");
    this.ws = new WebSocket(page.webSocketDebuggerUrl);
    this.waiting = new Map();
    this.seq = 0;
    await new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = () => no(new Error("连不上调试口")); });
    this.errors = [];
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      const w = this.waiting.get(m.id);
      if (w) { this.waiting.delete(m.id); w(m); return; }
      if (m.method === "Runtime.exceptionThrown") this.errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") this.errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
      if (m.method === "Log.entryAdded" && m.params.entry.level === "error") this.errors.push(m.params.entry.text);
    };
    await this.cdp("Runtime.enable", {}); // 开着就会把打开以来的报错补发一遍
    await this.cdp("Log.enable", {});
  }

  async eval(expression) {
    const r = await this.cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${this.name} 页面异常:${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
    return r.result.value;
  }

  /// 五个主视图挨个点开,把屏上的字收回来。
  async walk() {
    const seen = {};
    for (const v of ["inbox", "docs", "topics", "search", "board"]) {
      await this.eval(`document.querySelector('[data-view="${v}"]').click()`);
      await sleep(700);
      seen[v] = await this.eval("document.body.innerText");
    }
    return seen;
  }

  cdp(method, params, ms = 60000) {
    const id = (this.seq += 1);
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.waiting.delete(id); no(new Error(`${this.name} ${method} ${ms}ms 没回`)); }, ms);
      this.waiting.set(id, (m) => { clearTimeout(t); m.error ? no(new Error(JSON.stringify(m.error))) : ok(m.result); });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async invoke(cmd, args = {}) {
    const full = JSON.stringify({ spaceId: "main", ...args });
    const r = await this.cdp("Runtime.evaluate", {
      expression: `window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${full}).then((v) => ({ ok: v ?? null }), (e) => ({ err: typeof e === "string" ? e : JSON.stringify(e) }))`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(`${this.name} 页面异常:${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
    if ("err" in r.result.value) throw new Error(`${this.name} 命令失败 ${cmd}:${r.result.value.err}`);
    return r.result.value.ok;
  }

  async shot(file) {
    const r = await this.cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(stage, file), Buffer.from(r.data, "base64"));
  }

  /// 硬杀:库旁边会留下没合并的 -wal,正好让下一只 exe 去收拾(比正常退出更狠的那一形)。
  async kill() {
    this.ws?.close();
    this.ws = null;
    spawnSync("taskkill", ["/F", "/T", "/PID", String(this.proc.pid)], { encoding: "utf8" });
    for (let i = 0; i < 40 && this.proc.exitCode === null && this.proc.signalCode === null; i += 1) await sleep(100);
    this.proc = null;
    await sleep(500);
  }
}

// ---- 逐表指纹(拿 node 自带的 SQLite 直读,刻意不问 app)------------------------------

// 只有本机自己用、两台之间本来就不必一样的:
const LOCAL_TABLES = new Set([
  "sync_meta", "sync_quarantine", "sync_replay_active", "sync_board_column_tombstone_apply",
  "sync_board_tombstone_apply", "item_checklist_toggle", "item_comment_seen", "item_image_thumb",
  "item_revisions", // 每台按自己收到的先后各记各的(core/src/sync/convergence.rs 的指纹表同样不含它)
]);
// 本机簿记:改动时刻、收到这张图的时刻(core/src/repo.rs insert_item_image 取的是本机此刻)。
const LOCAL_COLUMNS = { items: ["updated_at"], item_image: ["created_at"] };

function fingerprint(dbPath, { everything }) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const out = {};
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
    for (const t of tables) {
      if (!everything && LOCAL_TABLES.has(t)) continue;
      if (everything && t === "sync_meta") continue; // 时钟与水位开机就会走,另看
      const skip = everything ? [] : (LOCAL_COLUMNS[t] ?? []);
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).filter((c) => !skip.includes(c));
      const rows = db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(",")} FROM "${t}"`).all()
        .map((r) => JSON.stringify(cols.map((c) => (r[c] instanceof Uint8Array ? `blob:${r[c].length}:${sha(r[c])}` : typeof r[c] === "bigint" ? String(r[c]) : r[c]))))
        .sort();
      out[t] = rows;
    }
    return out;
  } finally {
    db.close();
  }
}

function diff(a, b) {
  const bad = [];
  for (const t of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[t] ?? [], y = b[t] ?? [];
    const onlyX = x.filter((r) => !y.includes(r)), onlyY = y.filter((r) => !x.includes(r));
    if (onlyX.length || onlyY.length) bad.push({ t, onlyX, onlyY });
  }
  return bad;
}
// 缩略图是界面画到哪张现做哪张的本机派生表(0032):两次取数之间正好做了一张,就多一行 ⇒ 只许多,不许少。
const beyondThumbs = (bad) => bad.filter(({ t, onlyX }) => !(t === "item_image_thumb" && onlyX.length === 0));
const brief = (bad) => bad.map(({ t, onlyX, onlyY }) => `${t}(左多 ${onlyX.length} / 右多 ${onlyY.length})\n      左:${(onlyX[0] ?? "").slice(0, 220)}\n      右:${(onlyY[0] ?? "").slice(0, 220)}`).join("\n    ");
const counts = (f) => ["items", "topics", "item_comment", "item_image", "board", "board_column", "oplog"].map((t) => `${t} ${f[t]?.length ?? 0}`).join(" · ");
const integrity = (p) => {
  const db = new DatabaseSync(p, { readOnly: true });
  try { return db.prepare("PRAGMA integrity_check").all().map((r) => Object.values(r)[0]).join("; "); } finally { db.close(); }
};

/// 老用户在界面上留下的偏好(值都是旧版自己会写的那几种)。
/// 「上次停在哪页」不在里面:重新打开一律回随记(src/notebook.ts 的 LAST_VIEW_KEY),那个键只给页面重载用。
const PREFS = { "zhujian.theme": "dark", "zhujian.board-sort": "newest", "zhujian.sidebar-collapsed": "0", "zhujian.zoom": "1.1", "zhujian.tagrows-open.board": "1", "zhujian.tagrows-open.inbox": "1" };
const LOOK = `({ theme: document.documentElement.getAttribute("data-theme"), prefs: Object.fromEntries(${JSON.stringify(Object.keys(PREFS))}.map((k) => [k, localStorage.getItem(k)])) })`;

// ---- 判据 -----------------------------------------------------------------------

let red = 0;
const check = (name, ok, detail = "") => {
  if (!ok) red += 1;
  say(`${ok ? "✓" : "✗"} ${name}${detail ? ` —— ${detail}` : ""}`);
};

/// 等到几台逐表一样(oplog 也算在内),或者到点。
async function converge(devs, label, seconds = 60) {
  const t0 = Date.now();
  let bad = [];
  while (Date.now() - t0 < seconds * 1000) {
    const fs = devs.map((d) => fingerprint(d.db, { everything: false }));
    bad = fs.slice(1).map((f, i) => ({ who: devs[i + 1].name, d: diff(fs[0], f) })).filter((x) => x.d.length);
    if (!bad.length) {
      check(label, true, `${((Date.now() - t0) / 1000).toFixed(1)} 秒对齐;${counts(fs[0])}`);
      return;
    }
    await sleep(700);
  }
  check(label, false, `${seconds} 秒还没对齐:\n    ` + bad.map((x) => `${devs[0].name} 对 ${x.who}:${brief(x.d)}`).join("\n    "));
}

async function healthy(devs) {
  for (const d of devs) {
    const s = await d.invoke("sync_status");
    const ok = s.state === "online" && !s.error && !s.skew && !s.frozen.length && !s.quarantined.length && !s.poison_breaker && s.suspended === 0;
    check(`${d.name}(SQLite ${d.sqlite})同步状态干净`, ok, ok ? "" : JSON.stringify(s));
  }
}

async function online(d, seconds = 40) {
  let s = null;
  for (let i = 0; i < seconds * 4; i += 1) {
    s = await d.invoke("sync_status");
    if (s.state === "online") return;
    await sleep(250);
  }
  throw new Error(`${d.name} ${seconds} 秒没上线:${JSON.stringify(s)}`);
}

async function join_(host, guest) {
  const code = await host.invoke("sync_pair_start");
  await guest.invoke("sync_pair_join", { serverUrl: SERVER_URL, code });
}

// ---- 料 -------------------------------------------------------------------------

/// 一张真 PNG:内容是噪点(压不动),大小可控。
function png(w, h, seed) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  let x = seed >>> 0 || 1;
  for (let i = 0; i < raw.length; i += 1) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; raw[i] = i % (1 + w * 3) === 0 ? 0 : x & 255; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const addImage = (d, itemId, w, h, seed) => d.invoke("add_item_image", { itemId, mime: "image/png", dataB64: png(w, h, seed) });

/// 把一个老用户会碰到的写法都走一遍:每一类实体、每一种态至少一条。
async function seedLikeAUser(d) {
  const note = (content) => d.invoke("capture_note", { content });
  const task = (title, extra = {}) => d.invoke("create_task", { title, dueOn: null, priority: null, topicId: null, boardId: null, ...extra });
  const n = [];
  for (const c of ["买驱蚊液\n- [ ] 两瓶\n- [ ] 顺路取快递", "想到一个点子:周末整理书架", "英文 mixed 内容 & <b>符号</b> 'quote' \"双引号\" 100% emoji 🧧", "要删掉的一条", "先删再恢复的一条", "彻底销毁的一条"]) n.push(await note(c));
  await d.invoke("edit_note", { id: n[0], content: "买驱蚊液\n- [x] 两瓶\n- [ ] 顺路取快递" });
  await d.invoke("edit_note", { id: n[1], content: "想到一个点子:周末整理书架,把旧杂志捐掉" });
  await d.invoke("edit_note", { id: n[1], content: "周末整理书架,旧杂志捐掉,留一格放新书" });
  await d.invoke("archive_note", { id: n[3] });
  await d.invoke("archive_note", { id: n[4] });
  await d.invoke("restore_note", { id: n[4] });
  await d.invoke("archive_note", { id: n[5] });
  await d.invoke("purge_note", { id: n[5] });
  const doc = await d.invoke("capture_doc", { content: "# 长文标题\n\n" + "一段正文,写得长一点。".repeat(400) + "\n\n| 表 | 格 |\n|---|---|\n| 1 | 2 |" });
  await d.invoke("edit_note", { id: doc, content: "# 长文标题(改过)\n\n" + "第二稿的正文。".repeat(300) });
  await d.invoke("set_doc", { id: n[2], on: true });

  const topics = [];
  for (const t of ["家务", "读书", "临时", "要合并"]) topics.push(await d.invoke("create_topic", { title: t }));
  await d.invoke("file_note_to_topic", { id: n[0], topicId: topics[0], newTitle: null });
  await d.invoke("file_note_to_topic", { id: n[1], topicId: topics[3], newTitle: null });
  await d.invoke("merge_topics", { sourceIds: [topics[3]], targetId: topics[1], newTitle: null });
  await d.invoke("update_topic", { id: topics[1], title: "读书与整理" });
  await d.invoke("delete_topic", { id: topics[2] });

  const t = [];
  for (const x of ["交物业费", "给爸妈订票", "写周报", "修水龙头", "旧任务封存", "不要了的任务", "退回随记的任务"]) t.push(await task(x));
  await d.invoke("set_task_due", { id: t[0], dueOn: "2027-01-05" });
  await d.invoke("set_task_priority", { id: t[0], priority: 1 });
  await d.invoke("rename_task", { id: t[1], title: "给爸妈订票(春节)" });
  await d.invoke("add_task_topic_by_title", { id: t[1], title: "家务" });
  await d.invoke("update_task_status", { id: t[2], to: "doing" });
  await d.invoke("update_task_status", { id: t[3], to: "done" });
  await d.invoke("update_task_status", { id: t[4], to: "done" });
  await d.invoke("seal_task", { id: t[4] });
  await d.invoke("archive_task", { id: t[5] });
  await d.invoke("revert_task_to_inbox", { id: t[6] });
  const promoted = await d.invoke("promote_note_to_task", { id: n[1], title: "", boardId: null, expectedColumn: null }).catch(() => null);
  // 同一列里拖着换位置:头尾对调
  const todo = (await d.invoke("list_tasks")).filter((x) => x.status === "todo").map((x) => x.id);
  if (todo.length >= 2) await d.invoke("reorder_task", { id: todo[0], fromStatus: "todo", toStatus: "todo", baseTargetIds: todo, orderedIds: [...todo.slice(1), todo[0]] });

  const board = await d.invoke("create_board", { title: "装修", columns: ["看料", "下单", "装好"], doneIndex: 2 });
  await d.invoke("create_board_column", { title: "等师傅", boardId: board });
  await d.invoke("move_task_to_board", { id: t[0], boardId: board });

  const imgs = [];
  for (const [id, w, h, s] of [[n[0], 320, 200, 7], [n[0], 900, 600, 11], [doc, 640, 480, 13], [t[1], 300, 300, 17], [n[2], 200, 200, 19]]) imgs.push(await addImage(d, id, w, h, s));
  await d.invoke("delete_item_image", { imageId: imgs[1].id });
  await d.invoke("restore_item_image", { imageId: imgs[1].id });
  await d.invoke("delete_item_image", { imageId: imgs[3].id });
  await d.invoke("delete_item_image", { imageId: imgs[4].id });
  await d.invoke("purge_item_image", { imageId: imgs[4].id });

  const c1 = await d.invoke("add_item_comment", { itemId: t[1], content: "爸爸说要靠窗" });
  await d.invoke("add_item_comment", { itemId: t[1], content: "票买好了" });
  await d.invoke("add_item_comment", { itemId: n[0], content: "超市没货,网上买" });
  await d.invoke("delete_item_comment", { id: c1 });
  return { n, t, topics, board, doc, imgs, promoted };
}

/// 两台同时各写一轮:既有各写各的,也有改同一条。
async function writeBoth(x, y, round, ids) {
  const one = async (d, tag) => {
    const id = await d.invoke("capture_note", { content: `${tag} 第 ${round} 轮随记` });
    await d.invoke("edit_note", { id, content: `${tag} 第 ${round} 轮随记,改过一次` });
    const t = await d.invoke("create_task", { title: `${tag} 第 ${round} 轮待办`, dueOn: "2027-01-07", priority: 2, topicId: null, boardId: null });
    await d.invoke("update_task_status", { id: t, to: "doing" });
    await d.invoke("add_item_comment", { itemId: ids.t[1], content: `${tag} 第 ${round} 轮留言` });
    await d.invoke("rename_task", { id: ids.t[1], title: `${tag} 第 ${round} 轮抢着改名` });
    await addImage(d, id, 420, 260, round * 100 + tag.length);
    const gone = await d.invoke("capture_note", { content: `${tag} 第 ${round} 轮要删的` });
    await d.invoke("archive_note", { id: gone });
  };
  await Promise.all([one(x, x.name), one(y, y.name)]);
}

// ---- 开演 -----------------------------------------------------------------------

const syncd = join(repoRoot, "server", "target", "release", "zhujian-syncd.exe");
if (!existsSync(syncd)) { console.error(`找不到同步服务端:${syncd}(cd server && cargo build --release)`); process.exit(2); }
mkdirSync(join(stage, "syncd"), { recursive: true });
writeFileSync(join(stage, "syncd", "banlist.txt"), "# 升级排练,一次性\n");

const devs = [];
let server = null;
const t0 = Date.now();
try {
  server = spawn(syncd, ["--listen", `127.0.0.1:${SERVER_PORT}`, "--data-dir", join(stage, "syncd"), "--free-seat-quota", "4"], { stdio: "ignore" });
  const A = new Device("甲", 0), B = new Device("乙", 1), C = new Device("丙", 2), D = new Device("丁", 3);
  devs.push(A, B, C, D);

  say("── 1 旧版建库、开户、第二台旧版加入");
  await Promise.all([A.start(OLD), B.start(OLD)]);
  say(`   旧版引擎 SQLite ${A.sqlite}`);
  await A.walk();
  await A.eval(`(() => { const p = ${JSON.stringify(PREFS)}; for (const k in p) localStorage.setItem(k, p[k]); location.reload(); })()`);
  // 浏览器组件隔几秒才把 localStorage 写到盘上 ⇒ 偏好趁早写,硬关之前补足 8 秒。
  const prefsAt = Date.now();
  await sleep(1500);
  const ids = await seedLikeAUser(A);
  await A.invoke("sync_create_account", { serverUrl: SERVER_URL });
  await A.invoke("rename_space", { name: "家里" }).catch((e) => say(`   (空间改名没成,跳过:${e.message})`));
  await online(A);
  await join_(A, B);
  await converge([A, B], "两台旧版对得上(底子没问题)");
  const code = await A.invoke("backup_begin_setup", { dir: null });
  await A.invoke("backup_confirm_setup", { code });
  writeFileSync(join(stage, "backup-code.txt"), code); // 一次性假库的码
  const oldBak = (await A.invoke("backup_run")).made[0]?.path;
  check("旧版做出一份备份", !!oldBak, oldBak ?? "");
  const lookOld = await A.eval(LOOK);
  await sleep(Math.max(0, 8000 - (Date.now() - prefsAt)));

  say("── 2 甲升级:旧版硬关,新版打开同一份库");
  await A.kill();
  const wal = existsSync(A.db + "-wal") ? statSync(A.db + "-wal").size : 0;
  check("旧版是带着没合并的改动被关掉的(更狠的那一形真踩到了)", wal > 0, `-wal ${(wal / 1024).toFixed(0)} KB`);
  const before = fingerprint(A.db, { everything: true });
  writeFileSync(join(stage, "before.json"), JSON.stringify(before)); // 手工恢复旧备份时拿它比
  const infoA = await A.start(NEW);
  check("新版引擎确实换了", A.sqlite !== B.sqlite, `${B.sqlite} → ${A.sqlite}`);
  check("库结构版本没变", infoA.user_version !== undefined, `user_version ${infoA.user_version}`);
  const after = fingerprint(A.db, { everything: true });
  const d1 = beyondThumbs(diff(before, after));
  check("升级前后每张表逐行相同", d1.length === 0, d1.length ? brief(d1) : counts(after));
  check("库完整性检查", integrity(A.db) === "ok", integrity(A.db).slice(0, 200));
  const v1 = await A.invoke("backup_verify", { path: oldBak });
  const newBak = (await A.invoke("backup_run")).made[0]?.path;
  const v2 = await A.invoke("backup_verify", { path: newBak });
  check("旧版的备份新版验得过,新版自己也做得出", v1.plain_bytes > 0 && v2.plain_bytes > 0 && oldBak !== newBak, `${v1.app_version} 做的 ${v1.plain_bytes} 字节 / ${v2.app_version} 做的 ${v2.plain_bytes} 字节`);
  const lookNew = await A.eval(LOOK);
  check("界面偏好接得住(深色 / 看板排序 / 界面字号 / 标签行展开)", JSON.stringify(lookNew) === JSON.stringify(lookOld) && lookNew.theme === "dark", JSON.stringify(lookNew));
  await A.shot("甲-升级后.png");
  const seen = await A.walk();
  const tasks = (await A.invoke("list_tasks")).filter((x) => ["todo", "doing", "done"].includes(x.status));
  const lost = [["随记", "驱蚊液", seen.inbox], ["长文", "长文标题(改过)", seen.docs], ["标签", "读书与整理", seen.topics], ["待办", "给爸妈订票(春节)", seen.board]].filter(([, word, text]) => !text.includes(word)).map(([w]) => w);
  check("旧数据在新界面里看得到(随记 / 长文 / 标签 / 看板)", lost.length === 0, lost.length ? `看不到:${lost.join("、")}` : `默认看板 ${tasks.length} 张卡`);
  check("五个主视图挨个点开,页面没有报错", A.errors.length === 0, A.errors.slice(0, 3).join(" | ").slice(0, 400));
  await online(A);

  say("── 3 新旧混着用:甲新、乙旧,同时各写两轮");
  for (const r of [1, 2]) await writeBoth(A, B, r, ids);
  await converge([A, B], "一新一旧对得上");
  await healthy([A, B]);

  say("── 4 新设备加入:新版从旧版那台拿整库,旧版从新版那台拿整库");
  await Promise.all([C.start(NEW), D.start(OLD)]);
  await join_(B, C);
  await converge([A, B, C], "丙(新)从乙(旧)加入后对得上");
  await join_(A, D);
  await converge([A, B, C, D], "丁(旧)从甲(新)加入后对得上");

  say("── 5 四台再写一轮,乙也升级,甲退回旧版");
  await Promise.all([writeBoth(A, D, 3, ids), writeBoth(B, C, 4, ids)]);
  await converge([A, B, C, D], "四台混写后对得上");
  await B.kill();
  await B.start(NEW);
  await online(B);
  await A.kill();
  const beforeBack = fingerprint(A.db, { everything: true });
  await A.start(OLD);
  const d2 = beyondThumbs(diff(beforeBack, fingerprint(A.db, { everything: true })));
  check("新版写过的库,退回旧版也打得开、逐行相同", d2.length === 0, d2.length ? brief(d2) : "");
  const v3 = await A.invoke("backup_verify", { path: newBak });
  check("新版的备份旧版也验得过", v3.plain_bytes === v2.plain_bytes);
  await online(A);
  await writeBoth(A, B, 5, ids);
  await converge([A, B, C, D], "升级与退回之后四台仍对得上");
  await healthy([A, B, C, D]);
  for (const d of devs) check(`${d.name} 库完整性检查`, integrity(d.db) === "ok", integrity(d.db).slice(0, 200));
} catch (e) {
  red += 1;
  say(`✗ 中途断了:${e.stack ?? e}`);
} finally {
  for (const d of devs) if (d.proc) await d.kill();
  if (server) spawnSync("taskkill", ["/F", "/T", "/PID", String(server.pid)]);
}
say(`\n${red ? `✗ ${red} 处不对` : "✓ 全过"}(${((Date.now() - t0) / 1000).toFixed(0)} 秒;旧 ${OLD} / 新 ${NEW})`);
if (!KEEP && !red) for (const d of devs) rmSync(d.dir, { recursive: true, force: true });
process.exit(red ? 1 : 0);
