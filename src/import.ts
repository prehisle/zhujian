// 从别的软件导入(规格 docs/import-plan.md §5,#157):设置「备份与恢复」页那枚「导入…」开的浮层。
// 认字在 import-parse.ts(纯函数),写库在 core `import.rs`;这里管的是:先看清楚再写、写成了说一声、能一次撤回。
//
// 弄到一半关掉:贴的字、选的文件、勾都留着,再打开接着弄;导成了才清。撤回以后还给他,改了能再导。
// 浮层的框、标题、底下那一行用反馈框那套类名(feedback.css),这里自己的只有 `.im-*`(import.css)。
import { openUrl } from "@tauri-apps/plugin-opener";
import { GUIDE_URL } from "./about";
import { boardName, currentBoard, liveBoards, type Board } from "./boards";
import { btn, elText as el, holdKeyboard, segOn, type KeyboardHold } from "./dom";
import { errDetail, errText, putErr } from "./err";
import { closeHistoryDialog } from "./history-panel";
import { currentLang, t } from "./i18n";
import { decode, ImportError, readImport, type ImportItem, type Read, type Slash } from "./import-parse";
import { currentSpaceId, invokeInSpace } from "./space";
import { closeSettingsPanel } from "./settings";
import { closeSyncPanel } from "./sync";
import { dayLabel, dueDayText, PRIORITY_LABEL, when } from "./tasktime";
import { toastAction, toastError, toastGo } from "./toast";
import "./feedback.css";
import "./import.css";

type ImportDeps = { openItem(space: string, id: string): void; refresh(): void };

/** 他正在弄的那一份。`dest`:undefined = 还没挑过,null = 随记,其余 = 看板的号。 */
type Draft = {
  text: string;
  file: { name: string; text: string; must: "table" | "json" | null } | null;
  slash: Slash | null;
  dest: string | null | undefined;
  done: boolean;
  tags: boolean;
  tag: string;
};

// core `import.rs` 的四个形。
type NewItem = { content: string; tags: string[]; due_on: string | null; priority: number | null; created_at: string; done: boolean; done_at: string | null };
type Check = { existing: number[]; too_long: number[]; long_tags: string[]; new_tags: string[]; max_items: number; max_bytes: number; max_links: number };
type Imported = { ids: string[]; topics: string[]; skipped: number };
type Undone = { items: number; topics: number };

/** 上一次导入的是哪些,撤回靠它。`go` = 「去看看」落到哪一条。 */
type Last = { space: string; at: string; go: string; ids: string[]; topics: string[] };
const LAST = "zhujian.import-last";

const MAX_FILE_MB = 20;
/** 撤回靠记住每一条的号,`localStorage` 装得下约 17 万条。 */
const MAX_ROWS = 100_000;
/** 预览摆多少条。 */
const SHOWN = 100;

let deps: ImportDeps | null = null;
let draft: Draft = fresh();
/** 刚导完的那一份,撤回时还给他。 */
let used: Draft | null = null;
let busy: { say: string } | null = null;
let overlay: HTMLElement | null = null;
let hold: KeyboardHold | null = null;
/** 开着的那只框。导入比一只框活得久(点完就关掉、又开一只),完事了往**这会儿开着的**那只上画。 */
let box: { look: () => Promise<void>; paint: () => void; tell: (cls: "" | "ok" | "err", words: string) => void } | null = null;

function fresh(): Draft {
  return { text: "", file: null, slash: null, dest: undefined, done: false, tags: true, tag: "" };
}

export function initImport(d: ImportDeps): void {
  deps = d;
}

function last(): Last | null {
  const raw = localStorage.getItem(LAST);
  return raw === null ? null : (JSON.parse(raw) as Last);
}

/** 框开着就写在框里,关了走右下角那条。 */
function tell(cls: "ok" | "err", words: string): void {
  if (box) box.tell(cls, words);
  else if (cls === "ok") toastAction(words);
  else toastError(words);
}

/** 「3/4/2026」这台电脑自己的读法:月在前还是日在前。 */
function systemSlash(): Slash {
  const order = new Intl.DateTimeFormat(undefined).formatToParts(0).map((p) => p.type);
  return order.indexOf("month") < order.indexOf("day") ? "mdy" : "dmy";
}

function whyNot(e: ImportError): string {
  switch (e.code) {
    case "empty":
      return t("import.errEmpty");
    case "excel":
      return t("import.errExcel");
    case "binary":
      return t("import.errBinary");
    case "json":
      return t("import.errJson");
    case "header":
      return t("import.errHeader", { line: e.detail });
    case "quote":
      return t("import.errQuote", { n: e.detail });
  }
}

/** 标签名、列名是别人写的,多长都有可能:摆出来只给开头。 */
const brief = (name: string): string => (name.length > 40 ? `${name.slice(0, 40)}…` : name);

/** 几个名字写成一句:多了只写前几个。 */
function names(list: string[]): string {
  const head = list.slice(0, 4).map(brief).join(t("import.listSep"));
  return list.length > 4 ? t("import.names", { names: head, n: list.length - 4 }) : head;
}

/** 按 core 一趟写得下多少切成几段。 */
function inParts(rows: NewItem[], cap: Check): NewItem[][] {
  const utf8 = new TextEncoder();
  const size = (s: string): number => utf8.encode(s).length;
  const parts: NewItem[][] = [];
  let [bytes, links] = [0, 0];
  for (const r of rows) {
    const b = r.tags.reduce((n, tag) => n + size(tag), size(r.content));
    const part = parts[parts.length - 1];
    if (part && part.length < cap.max_items && bytes + b <= cap.max_bytes && links + r.tags.length <= cap.max_links) {
      part.push(r);
      bytes += b;
      links += r.tags.length;
    } else {
      parts.push([r]);
      [bytes, links] = [b, r.tags.length];
    }
  }
  return parts;
}

function setBusy(say: string | null): void {
  busy = say === null ? null : { say };
  box?.paint();
}

/** 写进去。段数多时从最后一段写起:后写的排在前头,全写完先后正好不乱。每写成一段就记一次,断在半路也撤得回。 */
async function run(space: string, board: string | null, rows: NewItem[], cap: Check): Promise<void> {
  const rec: Last = { space, at: new Date().toISOString(), go: "", ids: [], topics: [] };
  setBusy(t("import.running"));
  try {
    const parts = inParts(rows, cap);
    for (const part of parts.reverse()) {
      if (rec.ids.length > 0) setBusy(t("import.runningOf", { k: rec.ids.length, n: rows.length }));
      const got = await invokeInSpace<Imported>(space, "import_items", { boardId: board, items: part, earlier: rec.ids });
      const k = part.findIndex((r) => !r.done); // 做完的进了归档,「去看看」看还没做的
      if (k >= 0 || rec.go === "") rec.go = got.ids[Math.max(k, 0)] ?? rec.go;
      rec.ids.push(...got.ids);
      rec.topics.push(...got.topics);
      if (rec.ids.length > 0) localStorage.setItem(LAST, JSON.stringify(rec));
    }
    used = draft;
    draft = fresh();
    if (!box) toastGo(t("import.did", { n: rec.ids.length }), t("inbox.goSee"), () => deps!.openItem(space, rec.go));
  } catch (e) {
    tell("err", rec.ids.length > 0 ? t("import.stopped", { n: rec.ids.length, error: errDetail(e) }) : errText(e));
  } finally {
    after(space);
  }
}

async function undo(l: Last): Promise<void> {
  setBusy(t("import.undoing"));
  try {
    const got = await invokeInSpace<Undone>(l.space, "import_undo", { ids: l.ids, topics: l.topics });
    localStorage.removeItem(LAST);
    if (used && draft.text === "" && draft.file === null) draft = used;
    used = null;
    tell("ok", t("import.undone", { n: got.items }));
  } catch (e) {
    tell("err", errText(e));
  } finally {
    after(l.space);
  }
}

/** 写完 / 撤完:框里重认一遍(刚写进去的现在都算「已经有了」),背后那一页也重取。 */
function after(space: string): void {
  setBusy(null);
  void box?.look();
  if (currentSpaceId() === space) deps!.refresh();
}

export function closeImport(): void {
  window.removeEventListener("keydown", onEsc, true);
  hold?.release();
  hold = null;
  overlay?.remove();
  overlay = null;
  box = null;
}

/** 同反馈框那条:别处的 Esc 挂在 document 的捕获相上,不赶在它们前头接,按一下关掉的是底下那只。 */
function onEsc(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  closeImport();
}

export function openImport(): void {
  if (overlay) return;
  closeSyncPanel();
  closeSettingsPanel();
  closeHistoryDialog();
  const space = currentSpaceId();
  /** 放得进卡的看板。 */
  let boards: Board[] = [];
  let looking: Board | null = null;
  let found: { read: Read; check: Check } | null = null;
  /** 改过还没重新认完:认出来的那份是旧的,不许照着它导。 */
  let stale = false;
  let turn = 0;
  let timer: number | undefined;

  // ---- 从哪儿来 ----
  const text = el("textarea", "fb-text im-text");
  text.placeholder = t("import.placeholder");
  text.setAttribute("aria-label", t("import.lead"));
  const file = el("input", "");
  file.type = "file";
  file.accept = ".csv,.tsv,.txt,.json";
  file.hidden = true;
  const fileName = el("span", "im-file-name");
  const fileOff = btn("✕", "fb-close", () => change({ file: null, slash: null }));
  fileOff.setAttribute("aria-label", t("import.dropFile"));
  const fileRow = el("div", "im-file");
  fileRow.append(fileName, fileOff);
  const guide = el("a", "about-link", `${t("import.guide")} ↗`);
  guide.href = `${GUIDE_URL}import.html`;
  guide.addEventListener("click", (e) => {
    e.preventDefault(); // 裸 href 会把 webview 自己导走 —— 交给系统
    void openUrl(guide.href).catch((err) => tell("err", errText(err)));
  });
  const pick = el("div", "im-row");
  pick.append(btn(t("import.choose"), "hbtn im-choose", () => file.click()), guide);
  const source = el("div", "im-source");
  source.append(text, fileRow, pick, file);

  // ---- 认出来的 ----
  const count = el("h3", "im-count");
  const seg = el("div", "seg");
  const tick = (cls: string, on: (v: boolean) => void): { row: HTMLElement; input: HTMLInputElement; words: HTMLElement } => {
    const input = el("input", "");
    input.type = "checkbox";
    input.addEventListener("change", () => on(input.checked));
    const words = el("span", "");
    const row = el("label", `im-tick ${cls}`);
    row.append(input, words);
    return { row, input, words };
  };
  const doneTick = tick("im-done", (v) => {
    draft.done = v;
    paint();
  });
  const doneStay = el("p", "im-tick im-done-stay");
  const tagsTick = tick("im-tags", (v) => {
    draft.tags = v;
    paint();
  });
  const tag = el("input", "alias-input im-tag");
  tag.placeholder = t("import.tagAllPh");
  const tagRow = el("label", "im-tick");
  tagRow.append(el("span", "", t("import.tagAll")), tag);
  const where = el("div", "im-row");
  where.append(el("span", "", t("import.dest")), seg);
  const notes = el("ul", "im-notes");
  const list = el("ol", "im-list");
  const more = el("p", "fb-hint im-more");
  const out = el("div", "im-out");
  out.append(count, where, doneTick.row, doneStay, tagsTick.row, tagRow, notes, list, more);

  // ---- 上一次导入的那条、底下那一行 ----
  const strip = el("div", "im-last");
  strip.setAttribute("role", "status");
  const say = el("p", "");
  say.setAttribute("role", "status");
  const go = el("button", "hbtn primary im-go");
  const foot = el("div", "fb-foot");
  foot.append(say, go);

  const tellHere = (cls: "" | "ok" | "err", words: string): void => {
    say.className = cls;
    if (cls === "err") putErr(say, words);
    else say.textContent = words;
  };
  /** 换了字、文件或日子的读法:重认一遍。 */
  const change = (d: Partial<Draft>): void => {
    draft = { ...draft, ...d };
    tellHere("", "");
    void look();
  };
  const later = (): void => {
    stale = true;
    paint();
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void look(), 250);
  };

  // ---- 认一遍:字 → 一条条,再问库里哪几条已经有了 ----
  const look = async (): Promise<void> => {
    window.clearTimeout(timer);
    const mine = ++turn;
    const raw = draft.file?.text ?? draft.text;
    stale = true;
    go.disabled = true; // 摆着的还是上一份:大的要认好一会儿,那会儿不许照它导
    let next: typeof found = null;
    try {
      if (draft.file !== null || raw.trim() !== "") {
        const read = readImport(raw, { slash: draft.slash, system: systemSlash(), must: draft.file?.must ?? null, now: Date.now() });
        const tags = [...new Set([...read.items.flatMap((i) => i.tags), ...extra()])];
        next = { read, check: await invokeInSpace<Check>(space, "import_check", { contents: read.items.map((i) => i.content), tags }) };
      }
    } catch (e) {
      if (mine === turn) tellHere("err", e instanceof ImportError ? whyNot(e) : errText(e));
    }
    if (mine !== turn) return;
    found = next;
    stale = false;
    paint();
  };

  const extra = (): string[] => (draft.tag.trim() === "" ? [] : [draft.tag.trim()]);
  const tagsOf = (i: ImportItem): string[] => [...(draft.tags ? i.tags : []), ...extra()];
  /** 放到哪:他挑过就照他的;没挑过,里头有截止、优先级或做没做完的放看板(正在看的那块),别的放随记。 */
  const dest = (): Board | null => {
    const chosen = boards.find((b) => b.id === draft.dest);
    if (chosen || draft.dest === null) return chosen ?? null;
    const tasks = found !== null && found.read.items.some((i) => i.done || i.due !== null || i.priority !== null);
    return tasks ? (boards.find((b) => b.id === looking?.id) ?? boards[0] ?? null) : null;
  };
  /** 这一趟要写进去的:已经有的、太长的(正文,或者带着的哪个标签名)不算,做完的看他勾没勾。
   *  `done` = 其中做完的有几条(勾不勾都数),`long` = 因为太长没算进来的。 */
  const picked = (f: NonNullable<typeof found>, board: Board | null): { items: ImportItem[]; done: number; long: number } => {
    const [have, over, heavy] = [new Set(f.check.existing), new Set(f.check.too_long), new Set(f.check.long_tags)];
    const rest = f.read.items.map((i, k) => ({ i, long: over.has(k) || tagsOf(i).some((x) => heavy.has(x)) })).filter((_, k) => !have.has(k));
    const live = rest.filter((r) => !r.long).map((r) => r.i);
    const bring = draft.done && (board === null || board.done !== null);
    return { items: live.filter((i) => bring || !i.done), done: live.filter((i) => i.done).length, long: rest.length - live.length };
  };
  /** `made` = 原来没写创建时间的,算什么时候。 */
  const row = (i: ImportItem, board: Board | null, made: number): NewItem => ({
    content: i.content,
    tags: tagsOf(i),
    due_on: board ? i.due : null,
    priority: board ? i.priority : null,
    created_at: i.created ?? new Date(made).toISOString(),
    done: board !== null && i.done,
    done_at: board && i.done ? i.doneAt : null,
  });

  /** 照实说的几行,没有的不写。 */
  const lines = (f: NonNullable<typeof found>, board: Board | null, { items, long }: ReturnType<typeof picked>): (string | HTMLElement)[] => {
    const { read, check } = f;
    const { lost } = read;
    const say: (string | HTMLElement)[] = [];
    const n = (count: number, words: () => string): void => {
      if (count > 0) say.push(words());
    };
    n(items.length - MAX_ROWS, () => t("import.tooMany", { n: MAX_ROWS }));
    n(check.existing.length, () => t("import.have", { n: check.existing.length }));
    n(long, () => t("import.long", { n: long }));
    const using = new Set(items.flatMap(tagsOf));
    const made = check.new_tags.filter((x) => using.has(x));
    n(made.length, () => t("import.newTags", { n: made.length, names: names(made) }));
    // 放随记的只看创建时间,没有就不必问日子怎么读。
    if (read.slash !== null && (board !== null || items.some((i) => i.created !== null))) {
      const mdy = read.slash === "mdy";
      const line = el("span", "", `${mdy ? t("import.readMdy") : t("import.readDmy")} `);
      line.append(btn(mdy ? t("import.toDmy") : t("import.toMdy"), "err-next im-slash", () => change({ slash: mdy ? "dmy" : "mdy" })));
      say.push(line);
    }
    const undated = read.kind === "text" ? 0 : items.filter((i) => i.created === null).length;
    n(undated, () => t("import.today", { n: undated }));
    const dropped = board ? 0 : items.filter((i) => i.due !== null || i.priority !== null).length;
    n(dropped, () => t("import.notesDrop", { n: dropped }));
    n(read.columns.length, () => t("import.columns", { names: names(read.columns) }));
    n(lost.before, () => t("import.before", { n: lost.before }));
    n(lost.untitled, () => t("import.untitled", { n: lost.untitled }));
    n(lost.ragged, () => t("import.ragged", { n: lost.ragged }));
    n(lost.dates, () => t("import.badDates", { n: lost.dates }));
    n(lost.priority, () => t("import.badPriority", { n: lost.priority }));
    n(lost.dueTime, () => t("import.dueTime", { n: lost.dueTime }));
    n(lost.future, () => t("import.future", { n: lost.future }));
    n(lost.dropped, () => t("import.dropped", { n: lost.dropped }));
    n(lost.files, () => t("import.files", { n: lost.files }));
    n(lost.repeats, () => t("import.repeats", { n: lost.repeats }));
    if (read.partial) say.push(t("import.partial"));
    return say;
  };
  /** 预览里的一条:放看板的写截止、优先级、做没做完,放随记的写哪天记的。 */
  const sample = (i: ImportItem, board: Board | null): HTMLElement => {
    const meta = [
      board && i.done ? (i.doneAt ? t("export.doneAt", { date: dayLabel(i.doneAt) }) : t("import.isDone")) : "",
      board && i.due ? t("tasktime.dueOn", { day: dueDayText(i.due) }) : "",
      board && i.priority ? t("tasktime.priorityChip", { p: PRIORITY_LABEL[i.priority] }) : "",
      !board && i.created ? dayLabel(i.created) : "",
      ...tagsOf(i).map((name) => `#${brief(name)}`),
    ].filter((s) => s !== "");
    const li = el("li", "");
    const words = i.content.slice(0, 400).replace(/^(\s*)- \[( |x)\] /gm, (_, pad: string, on: string) => `${pad}${on === "x" ? "☑" : "☐"} `);
    li.append(el("div", "im-words", words));
    if (meta.length > 0) li.append(el("div", "im-meta", meta.join(" · ")));
    return li;
  };

  // ---- 画 ----
  let asking = false;
  const paintLast = (): void => {
    const l = last();
    strip.hidden = l === null || l.space !== space;
    if (l === null || strip.hidden) return;
    const n = l.ids.length;
    const ask = (on: boolean): void => {
      asking = on;
      paintLast();
      strip.querySelector<HTMLElement>(on ? ".im-undo-no" : ".im-undo")!.focus();
    };
    const buttons = asking
      ? [btn(t("trash.cancel"), "hbtn im-undo-no", () => ask(false)), btn(t("import.undoYes"), "hbtn im-undo-yes", () => {
          asking = false;
          tellHere("", "");
          void undo(l);
        })]
      : [btn(t("inbox.goSee"), "hbtn im-see", () => {
          closeImport();
          deps!.openItem(space, l.go);
        }), btn(t("import.undo"), "hbtn im-undo", () => ask(true))];
    for (const b of buttons) b.disabled = busy !== null;
    strip.replaceChildren(el("p", "", asking ? t("import.undoAsk", { n }) : t("import.last", { when: when(l.at), n })), ...buttons);
  };
  const paint = (): void => {
    paintLast();
    if (text.value !== draft.text) text.value = draft.text;
    if (tag.value !== draft.tag) tag.value = draft.tag;
    text.hidden = draft.file !== null;
    fileRow.hidden = draft.file === null;
    fileName.textContent = draft.file?.name ?? "";
    source.inert = out.inert = busy !== null;
    out.hidden = found === null;
    const board = dest();
    const plan = found ? picked(found, board) : null;
    if (found && plan) {
      count.textContent = t("import.found", { n: found.read.items.length });
      where.hidden = boards.length === 0;
      for (const b of seg.querySelectorAll("button")) segOn(b, b.dataset.board === (board?.id ?? ""));
      const canDone = board === null || board.done !== null;
      doneTick.row.hidden = plan.done === 0 || !canDone;
      doneTick.input.checked = draft.done;
      doneTick.words.textContent = board ? t("import.withDone", { n: plan.done }) : t("import.withDoneNotes", { n: plan.done });
      doneStay.hidden = plan.done === 0 || canDone;
      doneStay.textContent = t("import.doneStay", { n: plan.done });
      const theirs = [...new Set(found.read.items.flatMap((i) => i.tags))];
      tagsTick.row.hidden = theirs.length === 0;
      tagsTick.input.checked = draft.tags;
      tagsTick.words.textContent = t("import.withTags", { names: names(theirs) });
      notes.replaceChildren(
        ...lines(found, board, plan).map((words) => {
          const li = el("li", "");
          li.append(words);
          return li;
        }),
      );
      list.replaceChildren(...plan.items.slice(0, SHOWN).map((i) => sample(i, board)));
      more.hidden = plan.items.length <= SHOWN;
      more.textContent = t("import.more", { n: plan.items.length - SHOWN });
    }
    go.textContent = busy ? busy.say : plan ? t("import.goN", { n: plan.items.length }) : t("import.go");
    go.disabled = busy !== null || stale || plan === null || plan.items.length === 0 || plan.items.length > MAX_ROWS;
  };

  text.addEventListener("input", () => {
    draft.text = text.value;
    tellHere("", "");
    later();
  });
  tag.addEventListener("input", () => {
    draft.tag = tag.value;
    later();
  });
  file.addEventListener("change", () => {
    const f = file.files?.[0];
    file.value = "";
    if (f) void take(f);
  });
  /** 这一只读不了:先前那只也放下,不然说的是这只、摆着的是那只。 */
  const refuse = (why: string): void => {
    change({ file: null, slash: null });
    tellHere("err", why);
  };
  const take = async (f: File): Promise<void> => {
    if (f.size > MAX_FILE_MB * 1024 * 1024) return refuse(t("import.errBig", { n: MAX_FILE_MB }));
    try {
      const must = /\.(csv|tsv)$/i.test(f.name) ? "table" : /\.json$/i.test(f.name) ? "json" : null;
      change({ file: { name: f.name, text: decode(new Uint8Array(await f.arrayBuffer()), currentLang()), must }, slash: null });
    } catch (e) {
      refuse(e instanceof ImportError ? whyNot(e) : errText(e));
    }
  };
  go.addEventListener("click", () => {
    if (found === null) return;
    const board = dest();
    const now = Date.now(); // 没写创建时间的一条比一条早一毫秒:第一条在随记页最上面
    const rows = picked(found, board).items.map((i, k) => row(i, board, now - k));
    tellHere("", "");
    void run(space, board?.id ?? null, rows, found.check);
  });

  const x = btn("✕", "fb-close", closeImport);
  x.setAttribute("aria-label", t("import.close"));
  const head = el("div", "fb-head");
  head.append(el("h2", "fb-title", t("import.title")), x);
  const panel = el("div", "fb-panel im-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", t("import.title"));
  panel.append(head, el("p", "fb-sub", t("import.lead")), strip, source, out, foot);
  overlay = el("div", "fb-overlay");
  overlay.append(panel);
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) closeImport();
  });
  box = { look, paint, tell: tellHere };
  paint();
  document.body.append(overlay);
  hold = holdKeyboard(overlay, panel, { focus: text, onEscape: closeImport });
  window.addEventListener("keydown", onEsc, true);

  void invokeInSpace<Board[]>(space, "list_boards").then(
    (all) => {
      boards = liveBoards(all).filter((b) => b.landing !== null);
      looking = currentBoard(all, space);
      const choice = (id: string, name: string): HTMLButtonElement => {
        const b = btn(name, "seg-btn", () => {
          draft.dest = id || null;
          paint();
        });
        b.dataset.board = id;
        return b;
      };
      seg.replaceChildren(
        choice("", t("inbox.title")),
        ...boards.map((b) => choice(b.id, boards.length > 1 ? t("import.board", { name: boardName(b) }) : t("board.title"))),
      );
      void look();
    },
    (e: unknown) => tellHere("err", errText(e)),
  );
}
