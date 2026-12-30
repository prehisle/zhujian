// 从别的软件导入 · 认字那半(规格 docs/import-plan.md §2):一份文件 / 一段贴进来的字 → 一条条。
//
// **纯函数**:不碰 DOM、不碰文案、不调命令,时区与系统习惯由调用方给 ⇒ `scripts/test-import.mjs` 用 esbuild
// 打这份真源码就能测。认得出什么、认不出什么都要报数(`lost` / `columns`),⛔ 别静默丢:界面照着它说。
// 写进库里的规矩在 `core/src/import.rs`,它会把这里交过去的每一条重新核一遍。

export type ImportItem = {
  content: string;
  tags: string[];
  /** 截止那天 `YYYY-MM-DD`。 */
  due: string | null;
  priority: 1 | 2 | 3 | null;
  /** 创建那一刻(UTC);null = 原来没写。 */
  created: string | null;
  done: boolean;
  doneAt: string | null;
};

export type Slash = "mdy" | "dmy";

export type Lost = {
  /** 标题空着、没搬的行。 */
  untitled: number;
  /** 写着日子但认不出的格。 */
  dates: number;
  /** 写着优先级但认不出的条。 */
  priority: number;
  /** 截止带着钟点、只留下日子的条。 */
  dueTime: number;
  /** 滴答清单里「放弃」的,不搬。 */
  dropped: number;
  /** 格数和标题行对不上的行(搬了,请他看一眼)。 */
  ragged: number;
  /** 标题行前面那几行(说明之类),不搬。 */
  before: number;
  /** 创建 / 完成时间写着将来 ⇒ 当没写。 */
  future: number;
  /** 原来有附件的条。 */
  files: number;
  /** 原来设了重复的条。 */
  repeats: number;
};

export type Read = {
  kind: "text" | "table" | "json";
  items: ImportItem[];
  lost: Lost;
  /** 没用上、里面又写着东西的列(原样的列名)。 */
  columns: string[];
  /** 有 A/B/YYYY 的日子而且分不出谁是月份 ⇒ 现在按哪种读的(界面给一枚切换);null = 没有这回事。 */
  slash: Slash | null;
  /** 微软接口给的只是其中一页。 */
  partial: boolean;
};

export type ImportErrorCode =
  | "empty" // 一条都没有
  | "excel" // Excel 自己的文件
  | "binary" // 不是文字
  | "json" // 是 JSON,但不是认得的那种
  | "header" // 表格里找不到标题行(detail = 第一行)
  | "quote"; // 引号没合上(detail = 第几行)

export class ImportError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    readonly detail = "",
  ) {
    super(`${code} ${detail}`.trim());
  }
}

export type ReadOptions = {
  /** 用户说了算的那次切换;没切过 = null。 */
  slash: Slash | null;
  /** 分不出时这台电脑自己的习惯。 */
  system: Slash;
  /** `.csv` / `.tsv` 必须是表格、`.json` 必须是 JSON,认不出就报错;贴进来的和 `.txt` = null。 */
  must: "table" | "json" | null;
  /** 此刻(毫秒)。 */
  now: number;
};

// ---- 文件 → 字 ------------------------------------------------------------------------

/** 有 BOM 照 BOM;没有的先严格 UTF-8,再按这台电脑的语言试老编码(中文 = GB18030,其余 = Windows-1252)。 */
export function decode(bytes: Uint8Array, lang: string): string {
  const head = [...bytes.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (head === "504b0304" || head === "d0cf11e0") throw new ImportError("excel");
  const read = (label: string, fatal: boolean): string => new TextDecoder(label, { fatal }).decode(bytes);
  let text: string | null = null;
  if (head.startsWith("fffe")) text = read("utf-16le", false);
  else if (head.startsWith("feff")) text = read("utf-16be", false);
  else {
    // `TextDecoder` 自己会去掉 UTF-8 的 BOM。
    for (const label of /^zh/i.test(lang) ? ["utf-8", "gb18030"] : ["utf-8"]) {
      try {
        text = read(label, true);
        break;
      } catch {
        // 不是这种编码,试下一种
      }
    }
    text ??= read("windows-1252", false);
  }
  if (text.includes("\0")) throw new ImportError("binary");
  return text;
}

// ---- 入口 ------------------------------------------------------------------------------

export function readImport(raw: string, opts: ReadOptions): Read {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new ImportError("empty");
  const out = (opts.must !== "table" && readJson(text, opts)) || readTable(text, opts) || readText(text);
  if (!out.items.length) throw new ImportError("empty");
  return out;
}

const nothingLost = (): Lost => ({
  untitled: 0,
  dates: 0,
  priority: 0,
  dueTime: 0,
  dropped: 0,
  ragged: 0,
  before: 0,
  future: 0,
  files: 0,
  repeats: 0,
});

/** 去空、去重(只差大小写也算同名,与 core 复用标签的口径一致)。 */
function cleanTags(names: string[]): string[] {
  const seen = new Set<string>();
  return names
    .map((n) => n.replace(/\s+/g, " ").trim())
    .filter((n) => n !== "" && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

const join = (...parts: string[]): string => parts.filter((p) => p.trim() !== "").join("\n");

// ---- 一行一条 --------------------------------------------------------------------------

/** 行首的记号:方框(勾没勾)/ 圆点。没有 = 原样。 */
function mark(line: string): { text: string; box: boolean | null; bullet: boolean } {
  const s = line.trim();
  const box = /^(?:[-*+•·●]\s*)?(?:\[( |x|X|✓|✔)\](?=\s|$)|([☐□○◯])|([☑✅✓✔]️?))\s*/.exec(s);
  if (box) {
    const done = box[3] !== undefined || (box[1] !== undefined && box[1] !== " ");
    return { text: s.slice(box[0].length), box: done, bullet: false };
  }
  const dot = /^(?:[-*+](?:\s+|$)|[•·●]\s*|[-*_=—]{2,}$)/.exec(s); // 光一条分隔线也不成条
  return dot ? { text: s.slice(dot[0].length), box: null, bullet: true } : { text: s, box: null, bullet: false };
}

const tick = (done: boolean, text: string): string => `- [${done ? "x" : " "}] ${text}`;

const indentOf = (line: string): number => {
  let n = 0;
  for (const c of line) {
    if (c === " ") n += 1;
    else if (c === "\t") n += 2;
    else break;
  }
  return n;
};

function readText(text: string): Read {
  const lines = text.split("\n");
  // 整份一起缩进的(从邮件里抄来的常这样)先退回去,不然第一行会把后面全吞了。
  const base = lines.reduce((n, l) => (l.trim() === "" ? n : Math.min(n, indentOf(l))), Infinity);
  const items: ImportItem[] = [];
  // 正管着的那几层标题。底下一条都没有的标题不算标题,自己就是一条。
  let heads: { level: number; name: string; line: string; used: boolean }[] = [];
  let under: { indent: number; text: string }[] = [];
  let last: ImportItem | null = null;
  let marked = false; // 上一条自己带着行首记号
  let gap = false; // 上一行是空的

  const add = (content: string, done: boolean): void => {
    settle();
    for (const h of heads) h.used = true;
    last = { content, tags: cleanTags(heads.map((h) => h.name)), due: null, priority: null, created: null, done, doneAt: null };
    items.push(last);
  };
  const close = (level: number): void => {
    const gone = heads.filter((h) => h.level >= level);
    heads = heads.filter((h) => h.level < level);
    for (const h of gone) if (!h.used) add(h.line, false);
    last = null;
  };

  const settle = (): void => {
    if (last && under.length) {
      const least = Math.min(...under.map((u) => u.indent));
      const body = under.map((u) => " ".repeat(u.indent - least) + u.text);
      last.content = join(last.content, ...body);
    }
    under = [];
  };

  for (const line of lines) {
    if (line.trim() === "") {
      gap = true;
      continue;
    }
    const indent = indentOf(line) - base;
    const head = indent < 2 ? /^\s*(#{1,6})\s+(.*\S)/.exec(line) : null;
    if (head) {
      settle();
      close(head[1].length);
      heads.push({ level: head[1].length, name: head[2], line: line.trim(), used: false });
      continue;
    }
    const m = mark(line);
    // 缩进的归上一条;隔了空行的,只有上一条是带记号的清单项时才归(不然多半是另一件事)。
    if (indent >= 2 && last && (!gap || marked)) {
      const said = m.box !== null ? tick(m.box, m.text) : m.bullet ? `- ${m.text}` : m.text;
      under.push({ indent, text: said });
    } else if (m.text !== "") {
      add(m.text, m.box === true);
      marked = m.box !== null || m.bullet;
    }
    gap = false;
  }
  settle();
  close(0);
  return { kind: "text", items, lost: nothingLost(), columns: [], slash: null, partial: false };
}

// ---- 表格 ------------------------------------------------------------------------------

type Col =
  | "title"
  | "text" // 「内容」:有标题列时是备注,没有时就是标题
  | "notes"
  | "due"
  | "created"
  | "doneAt"
  | "status"
  | "priority"
  | "tags"
  | "list"
  | "type"
  | "repeat";

/** 列名 → 是什么。比的时候去掉空白、下划线、末尾的冒号星号,不分大小写。
 *  别的软件的叫法,只拿来认、不显示,所以写成正则(写成字符串会被文案门禁当成漏翻的界面文字)。 */
const NAMES: Record<Col, RegExp> = {
  title: /^(标题|主题|任务|任务名|任务名称|任务标题|事项|待办|待办事项|名称|title|subject|task|taskname|tasktitle|name|summary)$/,
  text: /^(内容|content)$/,
  notes: /^(备注|便笺|附注|注释|说明|描述|详情|正文|notes?|description|body|details)$/,
  due: /^(截止|截止日期|截止时间|到期日|到期日期|到期时间|due|duedate|deadline)$/,
  created: /^(创建时间|创建日期|已创建|created|createdat|createdon|createdtime|createddate|creationdate)$/,
  doneAt: /^(完成日期|完成时间|datecompleted|completedat|completedon|completedtime|completeddate|completiondate)$/,
  status: /^(状态|进度|完成|已完成|是否完成|完成率|完成百分比|status|progress|completed?|done|%complete|percentcomplete|iscompleted)$/,
  priority: /^(优先级|重要性|priority|importance)$/,
  tags: /^(标签|类别|分类|tags?|labels?|category|categories)$/,
  list: /^(清单|清单名称|列表|项目|list|listname|project|projectname)$/,
  type: /^(类型|type)$/,
  repeat: /^(重复|重复规则|repeat|recurrence)$/,
};

/** 只对原来那家自己有意义的列:没用上也不报。 */
const INNER = new Set([
  "id", "kind", "ischecklist", "order", "timezone", "isallday", "isfloating",
  "columnorder", "viewmode", "taskid", "parentid", "projectkind",
]);

const norm = (name: string): string => name.replace(/[\s_\u3000]/g, "").replace(/[:：*]+$/, "").toLowerCase();

const COLS = Object.entries(NAMES) as [Col, RegExp][];
const colOf = (name: string): Col | undefined => COLS.find(([, re]) => re.test(norm(name)))?.[0];

type Head = { at: number; names: string[]; cols: Partial<Record<Col, number[]>>; known: number };

/** 头 20 行里的标题行。`need` = 至少认得几列。 */
function findHead(rows: string[][], need: number): Head | null {
  for (let at = 0; at < Math.min(rows.length, 20); at += 1) {
    const cols: Partial<Record<Col, number[]>> = {};
    let known = 0;
    rows[at].forEach((name, i) => {
      const col = colOf(name);
      if (!col) return;
      (cols[col] ??= []).push(i);
      known += 1;
    });
    if (cols.text) {
      // 「内容」没有标题列时才当标题。
      const to: Col = cols.title ? "notes" : "title";
      cols[to] = [...(cols[to] ?? []), ...cols.text];
      delete cols.text;
    }
    if (cols.title && known >= need) return { at, names: rows[at], cols, known };
  }
  return null;
}

/** 引号里可以有换行和分隔符,两枚引号算一枚。`open` = 没合上的那枚引号在第几行(0 = 都合上了)。 */
function rowsOf(text: string, sep: string, most: number): { rows: string[][]; open: number } {
  const rows: string[][] = [];
  let row: string[] = [];
  let line = 1;
  let i = 0;
  while (i < text.length && rows.length < most) {
    let cell = "";
    if (text[i] === '"') {
      const from = line;
      i += 1;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) return { rows, open: from };
        const part = text.slice(i, q);
        cell += part;
        line += part.split("\n").length - 1;
        i = q + 1;
        if (text[i] !== '"') break;
        cell += '"';
        i += 1;
      }
    }
    let j = i;
    while (j < text.length && text[j] !== sep && text[j] !== "\n") j += 1;
    row.push(cell + text.slice(i, j));
    i = j + 1;
    if (j < text.length && text[j] === sep) {
      if (i >= text.length) row.push(""); // 文件恰好停在分隔符上
      else continue;
    }
    line += 1;
    rows.push(row);
    row = [];
  }
  return { rows, open: 0 };
}

const DONE = /^(completed?|done|finished|true|yes|y|1|100%?|x|已完成|完成|是|✓|✔|☑|✅|√)$/;

const PRIORITY: Record<string, 0 | 1 | 2 | 3> = {
  high: 3, urgent: 3, important: 3, 高: 3, 紧急: 3, 重要: 3,
  medium: 2, 中: 2, 中等: 2,
  low: 1, 低: 1,
  normal: 0, none: 0, 正常: 0, 普通: 0, 一般: 0, 无: 0,
};

/** 滴答清单自己的数。 */
const TICK_PRIORITY: Record<string, 0 | 1 | 2 | 3> = { "0": 0, "1": 1, "3": 2, "5": 3 };

function readTable(text: string, opts: ReadOptions): Read | null {
  // 哪种分隔符切得出标题行就用哪种;都切得出取认得多的。只有一列的三种都切得出,取 Tab = 不切:里头的逗号是他写的字。
  let best: { sep: string; head: Head } | null = null;
  for (const sep of ["\t", ";", ","]) {
    const head = findHead(rowsOf(text, sep, 20).rows, opts.must ? 1 : 2);
    if (head && (!best || head.known > best.head.known)) best = { sep, head };
  }
  if (!best) {
    if (opts.must === "json") throw new ImportError("json");
    if (!opts.must) return null;
    const first = text.split("\n").find((l) => l.trim() !== "") ?? "";
    throw new ImportError("header", first.slice(0, 80));
  }
  const { rows, open } = rowsOf(text, best.sep, Infinity);
  if (open) {
    if (opts.must) throw new ImportError("quote", String(open));
    return null; // 贴进来的字里碰巧有一枚引号:照一行一条读
  }
  const { head } = best;
  const { cols, names } = head;
  const body = rows.slice(head.at + 1).filter((r) => r.some((c) => c.trim() !== ""));
  const tick_ = names.some((n) => norm(n) === "foldername") && names.some((n) => norm(n) === "taskid");
  const zoneAt = tick_ ? names.findIndex((n) => norm(n) === "timezone") : -1;
  const lost = nothingLost();
  lost.before = rows.slice(0, head.at).filter((r) => r.some((c) => c.trim() !== "")).length;
  const one = (row: string[], col: Col): string => (cols[col] ? (row[cols[col]![0]] ?? "").trim() : "");
  const all = (row: string[], col: Col): string[] => (cols[col] ?? []).map((i) => (row[i] ?? "").trim());

  const days = (["due", "created", "doneAt", "status"] as Col[]).flatMap((c) => body.flatMap((r) => all(r, c)));
  const order = slashOrder(days, opts);
  const when = (raw: string): When | null => {
    const w = readWhen(raw, order.use);
    if (w === "unknown") lost.dates += 1;
    return typeof w === "string" ? null : w;
  };

  const items: ImportItem[] = [];
  let section: string[] = [];
  let parent: ImportItem | null = null; // 子项归它;上一条没搬 ⇒ 没有,子项自己成一条
  for (const row of body) {
    if (row.length !== names.length) lost.ragged += 1;
    const type = one(row, "type").toLowerCase();
    const title = one(row, "title");
    if (type === "list" || type === "section") {
      section = cleanTags([title]);
      parent = null;
      continue;
    }
    const step = type === "step" || type === "subtask";
    if (title === "") {
      lost.untitled += 1;
      if (!step) parent = null;
      continue;
    }
    const states = all(row, "status").map((s) => s.toLowerCase());
    if (tick_ && states[0] === "-1") {
      lost.dropped += 1;
      continue;
    }
    const ticked = tick_ ? states[0] === "1" || states[0] === "2" : states.some((s) => DONE.test(s));
    if (step && parent) {
      parent.content = join(parent.content, tick(ticked, title));
      continue;
    }

    const notes = all(row, "notes").map((n) => (tick_ ? n.replace(/^▫\s*/gm, "- [ ] ").replace(/^▪\s*/gm, "- [x] ") : n));
    const at = when(one(row, "created"));
    let ended = when(one(row, "doneAt"));
    // 「完成」那一列里写的可能就是完成的日子。
    for (const s of ended ? [] : all(row, "status")) {
      const w = readWhen(s, order.use);
      if (w !== null && w !== "unknown") ended = w;
    }
    const due = when(one(row, "due"));
    const zone = zoneAt >= 0 ? (row[zoneAt] ?? "").trim() : "";
    const day = due && zone && due.ms !== null ? dayIn(due.ms, zone) : null;
    if (due && due.ms !== null && !day && isTimed(due.ms)) lost.dueTime += 1;

    const rank = one(row, "priority").toLowerCase();
    const level = rank === "" ? 0 : (tick_ ? TICK_PRIORITY : PRIORITY)[rank];
    if (level === undefined) lost.priority += 1;
    if (one(row, "repeat") !== "") lost.repeats += 1;

    const lists = all(row, "list").filter((l) => !(tick_ && /^(inbox|收集箱)$/i.test(l)));
    const labels = all(row, "tags").flatMap((c) => c.split(/[;；,，、\n]/)).map((c) => c.trim().replace(/^#/, ""));
    parent = {
      content: join(title, ...notes),
      tags: cleanTags([...section, ...lists, ...labels]),
      due: day ?? due?.day ?? null,
      priority: level || null,
      created: stamp(at, items.length, opts.now, lost),
      done: ticked || ended !== null,
      doneAt: stamp(ended, items.length, opts.now, lost),
    };
    items.push(parent);
  }

  const used = new Set(Object.values(cols).flatMap((list) => list ?? []));
  for (const c of ["title", "due", "created", "doneAt", "priority"] as Col[]) for (const i of (cols[c] ?? []).slice(1)) used.delete(i);
  // 一整列都是「没设过」的样子(老版 Outlook 有一堆)才不报。
  const blank = /^(|false|no|n|0|0%|0:00|normal|none)$/i;
  const columns = names.filter((n, i) => n.trim() !== "" && !used.has(i) && !INNER.has(norm(n)) && body.some((r) => !blank.test((r[i] ?? "").trim())));
  return { kind: "table", items, lost, columns, slash: order.open ? order.use : null, partial: false };
}

// ---- 日子 ------------------------------------------------------------------------------

/** `day` = 哪天;`ms` = 哪一刻,原来没写钟点 ⇒ null。 */
type When = { day: string; ms: number | null };

const two = (n: number): string => String(n).padStart(2, "0");
const dayText = (y: number, m: number, d: number): string => `${y}-${two(m)}-${two(d)}`;
const localDay = (ms: number): string => {
  const t = new Date(ms);
  return dayText(t.getFullYear(), t.getMonth() + 1, t.getDate());
};
const isTimed = (ms: number): boolean => {
  const t = new Date(ms);
  return t.getHours() !== 0 || t.getMinutes() !== 0;
};

/** 那一刻在某个时区是哪天;不认得那个时区 ⇒ null(退回当地日)。 */
function dayIn(ms: number, zone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(ms);
    const get = (type: string): number => Number(parts.find((p) => p.type === type)!.value);
    return dayText(get("year"), get("month"), get("day"));
  } catch {
    return null;
  }
}

/** 存进库里的那一刻。只有日子的记成当地中午(今天还没到中午就记此刻),同一天的按先后各差一毫秒;写着将来的当没写。 */
function stamp(w: When | null, i: number, now: number, lost: Lost): string | null {
  if (!w) return null;
  let ms = w.ms;
  if (ms === null) {
    const [y, m, d] = w.day.split("-").map(Number);
    const noon = new Date(y, m - 1, d, 12).getTime();
    ms = (w.day === localDay(now) ? Math.min(noon, now) : noon) - i;
  }
  if (ms > now) {
    lost.future += 1;
    return null;
  }
  return new Date(ms).toISOString();
}

const SLASHED = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?!\d)/;

/** 整份里有一格分得出谁是月份就全照它;分不出照他切的、再照这台电脑的习惯。 */
function slashOrder(cells: string[], opts: ReadOptions): { use: Slash | null; open: boolean } {
  let mdy = false;
  let dmy = false;
  let unsure = false;
  for (const c of cells) {
    const m = SLASHED.exec(bare(c));
    if (!m) continue;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12) dmy = true;
    else if (b > 12) mdy = true;
    else if (a !== b) unsure = true;
  }
  if (mdy && dmy) return { use: null, open: false }; // 两种混着:分得出的那几格照认,其余算认不出
  if (mdy || dmy) return { use: mdy ? "mdy" : "dmy", open: false };
  return { use: opts.slash ?? opts.system, open: unsure };
}

/** 去掉星期几。 */
const bare = (raw: string): string =>
  raw
    .trim()
    .replace(/^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+|(?:周|星期|礼拜)[一二三四五六日天]\s*,?\s*)/i, "")
    .replace(/\s*[(（]?(?:周|星期|礼拜)[一二三四五六日天][)）]?/, "");

/** 空的 / 写着「没有」= null;写了但认不出 = "unknown"。 */
function readWhen(raw: string, order: Slash | null): When | null | "unknown" {
  const s = bare(raw);
  if (s === "" || /^(none|null|n\/a|无|-+)$/i.test(s) || /^[0/.\-: ]+$/.test(s)) return null;
  let y: number, m: number, d: number, rest: string;
  let hit = /^(\d{4})[-/.年]\s*(\d{1,2})[-/.月]\s*(\d{1,2})日?(?!\d)(.*)$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})(?!\d)(.*)$/.exec(s);
  if (hit) [y, m, d, rest] = [Number(hit[1]), Number(hit[2]), Number(hit[3]), hit[4]];
  else if ((hit = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})(?!\d)(.*)$/.exec(s))) {
    [d, m, y, rest] = [Number(hit[1]), Number(hit[2]), Number(hit[3]), hit[4]];
  } else if ((hit = SLASHED.exec(s))) {
    const [a, b] = [Number(hit[1]), Number(hit[2])];
    const use = order ?? (a > 12 ? "dmy" : b > 12 ? "mdy" : a === b ? "mdy" : null);
    if (use === null) return "unknown";
    [m, d] = use === "mdy" ? [a, b] : [b, a];
    y = Number(hit[3]);
    rest = s.slice(hit[0].length);
  } else {
    // 英文月名(`Sep 21, 2026` / `21 September 2026 09:30`):要真写着月名和四位的年份才交给浏览器。
    if (!/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(s) || !/\b\d{4}\b/.test(s)) return "unknown";
    const t = new Date(s); // 读不出的,年份过不了下面的范围
    [y, m, d] = [t.getFullYear(), t.getMonth() + 1, t.getDate()];
    if (/\d:\d/.test(s)) return inRange(y) ? { day: dayText(y, m, d), ms: t.getTime() } : "unknown";
    rest = "";
  }
  if (y === 1 || y > 4000) return null; // 有的软件拿公元 1 年、4501 年当「没有」
  const real = new Date(Date.UTC(y, m - 1, d));
  if (!inRange(y) || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) return "unknown";
  const day = dayText(y, m, d);
  if (rest.trim() === "") return { day, ms: null };

  const t =
    /^[T\s,]*(上午|下午|AM|PM)?\s*(\d{1,2}):?(\d{2})(?::?(\d{2})(?:[.,](\d+))?)?\s*(上午|下午|AM|PM)?\s*(Z|UTC|GMT)?\s*([+-]\d{2}:?\d{2})?\s*(?:UTC|GMT)?$/i.exec(rest);
  if (!t) return "unknown";
  const noon = (t[1] ?? t[6] ?? "").toUpperCase();
  let h = Number(t[2]);
  if (/PM|下午/.test(noon)) h = h % 12 + 12;
  else if (/AM|上午/.test(noon)) h %= 12;
  const [mi, se] = [Number(t[3]), Number(t[4] ?? 0)];
  if (h > 23 || mi > 59 || se > 59) return "unknown";
  const milli = Number((t[5] ?? "0").padEnd(3, "0").slice(0, 3));
  if (t[7] || t[8]) {
    const z = /^([+-])(\d{2}):?(\d{2})$/.exec(t[8] ?? "");
    const off = z ? (z[1] === "-" ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3])) : 0;
    const ms = Date.UTC(y, m - 1, d, h, mi, se, milli) - off * 60_000;
    return { day: localDay(ms), ms };
  }
  return { day, ms: new Date(y, m - 1, d, h, mi, se, milli).getTime() };
}

const inRange = (y: number): boolean => y >= 1970 && y <= 2200;

// ---- 微软接口的 JSON -------------------------------------------------------------------

type Dict = Record<string, unknown>;
const dict = (v: unknown): Dict | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Dict) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** 正文是 HTML 的那几条:换行留着,标签去掉。 */
export function plain(html: string): string {
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|tr|h[1-6]|ul|ol)\s*>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? all;
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/[ \t\u00a0]*\n[ \t\u00a0]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function readJson(text: string, opts: ReadOptions): Read | null {
  if (!/^\s*[[{]/.test(text)) return null;
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return null; // 「[ ] 买菜」也是这么开头的
  }
  const top = dict(root);
  const rows = Array.isArray(root) ? root : list(top?.value);
  if (!rows.length && (Array.isArray(root) || Array.isArray(top?.value))) throw new ImportError("empty");
  const lost = nothingLost();
  let partial = top !== null && "@odata.nextLink" in top;
  const items: ImportItem[] = [];

  const when = (v: unknown): When | null => {
    const box = dict(v);
    const raw = box ? str(box.dateTime) : str(v);
    if (raw === "") return null;
    const zone = box ? str(box.timeZone) : "";
    const utc = /^(utc|gmt|etc\/(utc|gmt)|tzone:\/\/microsoft\/utc)$/i.test(zone);
    // 时区写在旁边那一格:UTC 的按那一刻算,别的直接取写着的日子(导出工具会给每一格都补上 Z)。
    const w = readWhen(box ? raw.replace(/Z$/i, "") + (utc ? "Z" : "") : raw, null);
    if (w === "unknown") lost.dates += 1;
    return typeof w === "string" ? null : w;
  };

  const task = (t: Dict, tags: string[]): void => {
    const title = str(t.title);
    if (title === "") {
      lost.untitled += 1;
      return;
    }
    const body = dict(t.body);
    const said = body ? str(body.content) : "";
    const notes = body && str(body.contentType).toLowerCase() === "html" ? plain(said) : said.replace(/\r\n?/g, "\n");
    const steps = list(t.checklistItems).flatMap((s) => {
      const step = dict(s);
      const name = step ? str(step.displayName) : "";
      return name ? [tick(step!.isChecked === true, name)] : [];
    });
    const due = when(t.dueDateTime);
    if (due && due.ms !== null && isTimed(due.ms)) lost.dueTime += 1;
    const ended = when(t.completedDateTime);
    if (t.hasAttachments === true) lost.files += 1;
    if (dict(t.recurrence)) lost.repeats += 1;
    items.push({
      content: join(title, notes, ...steps),
      tags: cleanTags([...tags, ...list(t.categories).map(str)]),
      due: due?.day ?? null,
      priority: str(t.importance).toLowerCase() === "high" ? 3 : null,
      created: stamp(when(t.createdDateTime), items.length, opts.now, lost),
      done: str(t.status).toLowerCase() === "completed" || ended !== null,
      doneAt: stamp(ended, items.length, opts.now, lost),
    });
  };

  let known = false;
  for (const row of rows) {
    const it = dict(row);
    if (!it) continue;
    if ("tasks" in it) {
      known = true;
      partial ||= "tasks@odata.nextLink" in it;
      const own = str(it.wellknownListName ?? it.wellKnownListName).toLowerCase() === "defaultlist";
      for (const t of list(it.tasks)) if (dict(t)) task(dict(t)!, own ? [] : [str(it.displayName)]);
    } else if (typeof it.title === "string" && ("status" in it || "createdDateTime" in it)) {
      known = true;
      task(it, []);
    }
  }
  if (!known) throw new ImportError("json");
  return { kind: "json", items, lost, columns: [], slash: null, partial };
}
