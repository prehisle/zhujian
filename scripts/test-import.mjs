#!/usr/bin/env node
// 从别的软件导入 · 认字那半(src/import-parse.ts)的单测。跑法:node scripts/test-import.mjs
//
// 测的是**真源码**:esbuild 现场打成模块再 import(同 test-markdown.mjs)。样子照抄真导出来的文件:
// 老版 Outlook 的任务表、滴答清单的备份、微软接口的 JSON、别人写的 To Do 导出器(出处在 docs/import-plan.md 的单子 #157)。
// 时区钉死在东八区:日子有没有串天,只有不是 UTC 的时区才照得出来。
process.env.TZ = "Asia/Shanghai";
import { build } from "esbuild";
import { test } from "node:test";
import assert from "node:assert/strict";

const r = await build({
  stdin: { contents: 'export * from "./src/import-parse";', resolveDir: process.cwd(), loader: "ts" },
  bundle: true,
  write: false,
  format: "esm",
});
const { readImport, decode, plain, ImportError } = await import("data:text/javascript," + encodeURIComponent(r.outputFiles[0].text));

assert.equal(new Date(2026, 0, 1).getTimezoneOffset(), -480, "时区没钉住,后面的日子全不作数");

const NOW = Date.parse("2026-12-27T03:00:00Z"); // 当地 12-27 11:00
const read = (text, o = {}) => readImport(text, { slash: null, system: "mdy", must: null, now: NOW, ...o });
const csv = (text, o = {}) => read(text, { must: "table", ...o });
const said = (out) => out.items.map((i) => i.content);
const fails = (code, detail, f) =>
  assert.throws(f, (e) => e instanceof ImportError && e.code === code && (detail === null || e.detail === detail), `该报 ${code}`);
const lost = (o = {}) => ({
  untitled: 0, dates: 0, priority: 0, dueTime: 0, dropped: 0, ragged: 0, before: 0, future: 0, files: 0, repeats: 0, ...o,
});

// ---- 一行一条 --------------------------------------------------------------------------

test("一行一条:空行只隔开,行首记号去掉,方框勾着的算做完,编号和负数留着", () => {
  const out = read("买牛奶\r\n\r\n- 约牙医\n* 换灯泡\n• 交房租\n1. 第一件\n-5 度也要跑\n*重点* 不是记号\n- [ ] 没勾\n- [x] 勾了\n☑ 也勾了\n○ 空圈\n✅ 打勾的\n[ ] 光方框\n- \n---\n");
  assert.equal(out.kind, "text");
  assert.deepEqual(said(out), ["买牛奶", "约牙医", "换灯泡", "交房租", "1. 第一件", "-5 度也要跑", "*重点* 不是记号", "没勾", "勾了", "也勾了", "空圈", "打勾的", "光方框"]);
  assert.deepEqual(out.items.map((i) => i.done), [false, false, false, false, false, false, false, false, true, true, false, true, false]);
  assert.deepEqual(out.items[0], { content: "买牛奶", tags: [], due: null, priority: null, created: null, done: false, doneAt: null });
});

test("标题行管着底下的条;一层套一层就都挂上;底下没有条的标题自己是一条", () => {
  const out = read("没标题的\n# 工作\n写周报\n## 项目 甲\n画图\n# 生活\n买菜\n# 12345\n");
  assert.deepEqual(out.items.map((i) => [i.content, i.tags]), [
    ["没标题的", []],
    ["写周报", ["工作"]],
    ["画图", ["工作", "项目 甲"]],
    ["买菜", ["生活"]],
    ["# 12345", []],
  ]);
  assert.deepEqual(said(read("#工作 不带空格\n#1 也不是")), ["#工作 不带空格", "#1 也不是"]);
});

test("底下没有条的标题:后面还是同一级的也一样,自己成一条、不算做完,再往下的不归它", () => {
  const out = read("# 甲\n# 乙\n  买菜");
  assert.deepEqual(out.items.map((i) => [i.content, i.tags, i.done]), [["# 甲", [], false], ["买菜", ["乙"], false]]);
  assert.equal(out.partial, false);
});

test("缩进的归上一条,方框归成清单;里头更深的缩进留着", () => {
  const out = read("- 出差\n  - [ ] 订票\n  - [x] 订酒店\n    - 要含早\n  记得带充电器\n- 下一件\n\t○ 子项");
  assert.deepEqual(said(out), ["出差\n- [ ] 订票\n- [x] 订酒店\n  - 要含早\n记得带充电器", "下一件\n- [ ] 子项"]);
});

test("隔了空行再缩进:清单项接着算它的,光秃秃的一行就另算一条", () => {
  assert.deepEqual(said(read("甲任务\n\n  乙任务")), ["甲任务", "乙任务"]);
  assert.deepEqual(said(read("- 甲任务\n\n  甲的第二段")), ["甲任务\n甲的第二段"]);
  assert.deepEqual(said(read("甲\n\n乙\n  乙的说明\n  # 也是说明")), ["甲", "乙\n乙的说明\n# 也是说明"], "空行隔的是上面那条");
});

test("整份一起缩进的(邮件里抄来的)不会被第一行全吞了", () => {
  assert.deepEqual(said(read("    买牛奶\n    买鸡蛋\n\n    买面包")), ["买牛奶", "买鸡蛋", "买面包"]);
});

test("什么都没有", () => {
  fails("empty", null, () => read("  \n\n"));
  fails("empty", null, () => read("\uFEFF"));
  fails("empty", null, () => csv(""));
  fails("empty", null, () => csv("标题,备注\n"));
});

// ---- 表格 ------------------------------------------------------------------------------

const OUTLOOK = "Subject,Start Date,Due Date,Reminder On/Off,Reminder Date,Reminder Time,Date Completed,% Complete,Total Work,Actual Work,Billing Information,Categories,Companies,Contacts,Mileage,Notes,Priority,Private,Role,Schedule+ Priority,Sensitivity,Status";

test("老版 Outlook 的任务表:做完、完成日期、类别、优先级、备注都认得;一堆没设过的列不吵", () => {
  const out = csv([
    OUTLOOK,
    '交房租,9/1/2026,9/21/2026,False,,,,0%,0,0,,家;钱,,,,"走网银\r\n别忘了截图",High,False,,,Normal,Not Started',
    '"约牙医, 周五",,,False,,,9/3/2026,100%,0,0,,,,,,,Normal,False,,,Normal,Completed',
    "没写完,,,False,,,,50%,0,0,,,,,,,Low,False,,,Normal,In Progress",
    "",
  ].join("\r\n"));
  assert.equal(out.kind, "table");
  assert.deepEqual(out.items, [
    { content: "交房租\n走网银\n别忘了截图", tags: ["家", "钱"], due: "2026-09-21", priority: 3, created: null, done: false, doneAt: null },
    { content: "约牙医, 周五", tags: [], due: null, priority: null, created: null, done: true, doneAt: "2026-09-03T03:59:59.999Z" },
    { content: "没写完", tags: [], due: null, priority: 1, created: null, done: false, doneAt: null },
  ]);
  assert.deepEqual(out.columns, ["Start Date"]);
  assert.deepEqual(out.lost, lost());
  assert.equal(out.slash, null, "9/21 分得出谁是月份");
});

test("中文表头、GB18030 的 CSV", () => {
  // 「标题,截止日期,优先级,状态\n买米,2026年10月2日,高,已完成\n」
  const gbk = Uint8Array.from(Buffer.from("b1eacce22cbdd8d6b9c8d5c6da2cd3c5cfc8bcb62cd7b4ccac0ac2f2c3d72c32303236c4ea3130d4c232c8d52cb8df2cd2d1cdeab3c90a", "hex"));
  const text = decode(gbk, "zh-CN");
  assert.equal(text, "标题,截止日期,优先级,状态\n买米,2026年10月2日,高,已完成\n");
  assert.deepEqual(csv(text).items, [{ content: "买米", tags: [], due: "2026-10-02", priority: 3, created: null, done: true, doneAt: null }]);
});

test("分号的、Tab 的;贴进来的要认得两列才算表格", () => {
  assert.deepEqual(csv("Task;Notes;Due\nA, B;x;2026-10-02").items[0].content, "A, B\nx");
  const pasted = read("标题\t截止日期\n买米\t2026/10/2");
  assert.equal(pasted.kind, "table");
  assert.equal(pasted.items[0].due, "2026-10-02");
  assert.deepEqual(said(read("待办\n买米\n买面")), ["待办", "买米", "买面"], "光一行写着「待办」不是表头");
  assert.deepEqual(said(csv("待办\n买米\n买面")), ["买米", "买面"], ".csv 里就是");
});

test("只有一列的:没加引号的逗号、分号是他写的字,不切", () => {
  const out = csv("待办\n买米, 买面;还有油\n\"约牙医, 周五\"");
  assert.deepEqual(said(out), ["买米, 买面;还有油", "约牙医, 周五"]);
  assert.deepEqual(out.lost, lost());
  assert.equal(out.partial, false);
});

test("找不到标题行:.csv 报出第一行,贴进来的照一行一条", () => {
  fails("header", "日子,干什么", () => csv("日子,干什么\n1,2"));
  assert.deepEqual(said(read("日子,干什么\n1,2")), ["日子,干什么", "1,2"]);
});

test("引号没合上:文件报第几行,贴进来的照一行一条,⛔ 不许把后面吞成一条", () => {
  fails("quote", "3", () => csv('标题,备注\n甲,乙\n丙,"没合上\n丁,戊\n'));
  fails("quote", "4", () => csv('标题,备注\n甲,"两\n行"\n丙,"没合上'));
  assert.deepEqual(said(read('标题,备注\n甲,乙\n"丙,丁')), ["标题,备注", "甲,乙", '"丙,丁']);
});

test("引号里两枚算一枚;多出来的格、空标题、标题行前面的说明都报数", () => {
  const out = csv('这是导出说明\n一共 3 条\n\n标题,备注\n"他说""好""",好\n,没有标题\n甲,乙,多一格\n');
  assert.deepEqual(said(out), ['他说"好"\n好', "甲\n乙"]);
  assert.deepEqual(out.lost, lost({ before: 2, untitled: 1, ragged: 1 }));
  assert.deepEqual(csv("标题,备注\n甲,").lost, lost(), "文件停在分隔符上:最后那格是空的,不是少一格");
});

test("没用上的列:写着真东西就报,哪怕每行都一样;全是没设过的样子才不报", () => {
  assert.deepEqual(csv("标题,地点,私密,工时\n甲,北京,False,0\n乙,北京,False,0").columns, ["地点"]);
});

test("「内容」有标题列时是备注,没有时就是标题", () => {
  assert.deepEqual(said(csv("标题,内容\n甲,乙")), ["甲\n乙"]);
  assert.deepEqual(said(csv("内容,标签\n甲,乙")), ["甲"]);
});

test("清单也当标签,同名只挂一次;标签按各种分号逗号换行分", () => {
  const out = csv('标题,清单,标签\n甲,家,"家;钱，急\n#红、Work, work"');
  assert.deepEqual(out.items[0].tags, ["家", "钱", "急", "红", "Work"]);
});

test("别人写的 To Do 导出器(Type 一列分清单 / 任务 / 步骤):步骤归它自己那条,那条没搬就自己成一条", () => {
  const out = csv([
    "Type,ID,Title,Status,Note,Due Date",
    "list,L1,买东西,,,",
    "task,T1,超市,notStarted,记得带袋子,2026-10-02",
    "step,S1,牛奶,completed,,",
    "step,S2,鸡蛋,notStarted,,",
    "task,T2,,notStarted,,",
    "step,S3,没主的,notStarted,,",
    "list,L2,工作,,,",
    "step,S4,换了清单,notStarted,,",
    "task,T3,周报,completed,,",
  ].join("\n"));
  assert.deepEqual(out.items.map((i) => [i.content, i.tags, i.done]), [
    ["超市\n记得带袋子\n- [x] 牛奶\n- [ ] 鸡蛋", ["买东西"], false],
    ["没主的", ["买东西"], false],
    ["换了清单", ["工作"], false],
    ["周报", ["工作"], true],
  ]);
  assert.equal(out.lost.untitled, 1);
});

test("「完成」那一列里写的是日子也认", () => {
  const out = csv("标题,完成\n甲,2026-10-02\n乙,是\n丙,\n丁,否");
  assert.deepEqual(out.items.map((i) => [i.done, i.doneAt]), [[true, "2026-10-02T04:00:00.000Z"], [true, null], [false, null], [false, null]]);
  assert.deepEqual(csv("标题,完成\n甲,TRUE\n乙,FALSE").items.map((i) => i.done), [true, false]);
});

// ---- 滴答清单 --------------------------------------------------------------------------

test("滴答清单的备份:前面几行说明、它自己的数、字段里的 CR、清单方框、按那一行的时区算哪天", () => {
  const head = "Folder Name,List Name,Title,Kind,Tags,Content,Is Check list,Start Date,Due Date,Reminder,Repeat,Priority,Status,Created Time,Completed Time,Order,Timezone,Is All Day,Is Floating,Column Name,Column Order,View Mode,taskId,parentId,projectKind";
  const row = (o) => [
    "", o.list ?? "Inbox", o.title, o.kind ?? "TEXT", o.tags ?? "", o.content ?? "", "N", "", o.due ?? "", "", o.repeat ?? "", o.pri ?? "0", o.st ?? "0",
    "2026-09-01T02:03:04+0000", o.end ?? "", "-1", o.zone ?? "Asia/Shanghai", "true", "false", "", "", "list", "1", "", "TASK",
  ].map((c) => `"${c}"`).join(",");
  const out = csv("\uFEFF" + [
    '"Date: 2026-12-27+0000"', '"Version: 7.2"', '"Status: \n0 Normal\n1 Completed\n2 Archived"', head,
    row({ title: "全天的", due: "2026-10-14T16:00:00+0000", pri: "5", tags: "钱, 家" }),
    row({ title: "纽约的全天", due: "2026-10-15T04:00:00+0000", zone: "America/New_York", list: "出差", pri: "1" }),
    row({ title: "清单", kind: "CHECKLIST", content: "▫牛奶\r▪鸡蛋\r" }),
    row({ title: "做完的", st: "2", end: "2026-10-01T01:00:00+0000", pri: "3" }),
    row({ title: "放弃的", st: "-1" }),
    row({ title: "每天的", repeat: "RRULE:FREQ=DAILY", st: "1" }),
  ].join("\n"));
  assert.deepEqual(out.items.map((i) => [i.content, i.tags, i.due, i.priority, i.done]), [
    ["全天的", ["钱", "家"], "2026-10-15", 3, false],
    ["纽约的全天", ["出差"], "2026-10-15", 1, false],
    ["清单\n- [ ] 牛奶\n- [x] 鸡蛋", [], null, null, false],
    ["做完的", [], null, 2, true],
    ["每天的", [], null, null, true],
  ]);
  assert.equal(out.items[0].created, "2026-09-01T02:03:04.000Z");
  assert.equal(out.items[3].doneAt, "2026-10-01T01:00:00.000Z");
  assert.deepEqual(out.lost, lost({ before: 3, dropped: 1, repeats: 1 }));
  assert.deepEqual(out.columns, []);
  // 光有其中一列的不是它:数字优先级认不出,1 = 打了勾。
  for (const own of ["Folder Name", "taskId"]) {
    const other = csv(`${own},Title,Priority,Status\nx,甲,3,1`);
    assert.deepEqual([other.items[0].priority, other.items[0].done, other.lost.priority], [null, true, 1], own);
  }
});

// ---- 日子 ------------------------------------------------------------------------------

const due = (raw, o) => {
  const out = csv(`标题,截止日期\n甲,"${raw}"`, o);
  return [out.items[0].due, out.lost.dates, out.slash];
};

test("日子的各种写法", () => {
  for (const raw of [
    "2026-10-02", "2026/10/2", "2026.10.2", "2026年10月2日", "2026年10月2日 星期五", "周五 2026/10/2", "20261002", "2026-10-02 00:00:00",
    "2026-10-02T00:00:00", "2026-10-01T16:00:00Z", "2026-10-01T16:00:00.0000000Z", "2026-10-02T00:00:00+0800", "2026-10-02 00:00:00 +0800", "2026-10-01 16:00:00 +0000 UTC",
    "2.10.2026", "Oct 2, 2026", "2 October 2026", "Fri, October 2, 2026", "Fri 10/2/2026", "2026-10-02 9:59:59",
  ]) assert.deepEqual(due(raw).slice(0, 2), ["2026-10-02", 0], raw);
  for (const raw of ["1970-05-01", "2200-05-01"]) assert.deepEqual(due(raw).slice(0, 2), [raw, 0]);
});

test("没写的不算认不出;认不出的报数、那条照样进", () => {
  for (const raw of ["", "None", "无", "0/0/00", "0000-00-00", "1/1/4501", "0001-01-01T00:00:00Z", "-"]) assert.deepEqual(due(raw).slice(0, 2), [null, 0], raw);
  for (const raw of ["下周五", "10/2/26", "2026-02-30", "2026-13-01", "13/13/2026", "every monday", "1999999", "2026-10-02 25:00", "May 32", "May 32, 2026", "2026-10-02 左右", "2026-10-02 9:75", "2026-10-02 9:30:75", "1960-01-01", "2300-01-01"]) assert.deepEqual(due(raw).slice(0, 2), [null, 1], raw);
});

test("斜杠日子谁是月份:有一格分得出就全照它,分不出照这台电脑的习惯、可切,两种混着只认分得出的", () => {
  const col = (...cells) => (o) => {
    const out = csv("标题,截止日期\n" + cells.map((c, i) => `${i},${c}`).join("\n"), o);
    return [out.items.map((i) => i.due), out.slash, out.lost.dates];
  };
  assert.deepEqual(col("3/4/2026", "25/4/2026")(), [["2026-04-03", "2026-04-25"], null, 0]);
  assert.deepEqual(col("3/4/2026", "4/25/2026")(), [["2026-03-04", "2026-04-25"], null, 0]);
  assert.deepEqual(col("3/4/2026")(), [["2026-03-04"], "mdy", 0]);
  assert.deepEqual(col("3/4/2026")({ system: "dmy" }), [["2026-04-03"], "dmy", 0]);
  assert.deepEqual(col("3/4/2026")({ slash: "dmy" }), [["2026-04-03"], "dmy", 0]);
  assert.deepEqual(col("4/4/2026")(), [["2026-04-04"], null, 0]);
  assert.deepEqual(col("3/4/2026", "25/4/2026", "4/25/2026")(), [[null, "2026-04-25", "2026-04-25"], null, 1]);
  // 12 还分不出,13 才分得出
  assert.deepEqual(col("12/5/2026")(), [["2026-12-05"], "mdy", 0]);
  assert.deepEqual(col("5/12/2026")(), [["2026-05-12"], "mdy", 0]);
  assert.deepEqual(col("12/5/2026", "5/12/2026", "25/4/2026", "4/25/2026")(), [[null, null, "2026-04-25", "2026-04-25"], null, 2]);
});

test("截止带钟点的只留日子、报数;上午下午都认", () => {
  const out = csv("标题,截止日期\n甲,2026-10-02 9:30\n乙,2026-10-02 下午 3:05\n丙,10/2/2026 11:30 PM\n丁,2026-10-02 00:00\n戊,2026-10-02 9:00\n己,2026-10-02 0:30");
  assert.deepEqual(new Set(out.items.map((i) => i.due)), new Set(["2026-10-02"]));
  assert.equal(out.lost.dueTime, 5);
});

test("创建时间:有钟点照用,只有日子记当地中午、同一天的错开一毫秒,写着将来的当没写", () => {
  const out = csv("标题,创建时间\n甲,2026-10-02 09:30:15\n乙,2026-10-02\n丙,2026-10-02\n丁,2026-12-27\n戊,2027-01-01\n己,");
  assert.deepEqual(out.items.map((i) => i.created), [
    "2026-10-02T01:30:15.000Z", "2026-10-02T03:59:59.999Z", "2026-10-02T03:59:59.998Z", "2026-12-27T02:59:59.997Z", null, null,
  ]);
  assert.equal(out.lost.future, 1);
  const at = (raw) => { const r = csv(`标题,创建时间\n甲,"${raw}"`); return [r.items[0].created, r.lost.future]; };
  assert.deepEqual(at("2026-12-27"), ["2026-12-27T03:00:00.000Z", 0], "今天还没到中午:记此刻,不算将来");
  for (const [raw, want] of [
    ["2026-10-02 下午 3:05", "2026-10-02T07:05"], ["2026-10-02 上午 12:05", "2026-10-01T16:05"], ["10/2/2026 12:05 PM", "2026-10-02T04:05"], ["10/2/2026 12:05 AM", "2026-10-01T16:05"],
    ["2026-10-02T09:30:00+0900", "2026-10-02T00:30"], ["2026-10-02 09:30:00 -05:00", "2026-10-02T14:30"], ["October 2, 2026 9:30 AM", "2026-10-02T01:30"],
  ]) assert.deepEqual(at(raw), [`${want}:00.000Z`, 0], raw);
});

test("优先级:中英都认,普通不算,认不出的报数", () => {
  const out = csv("标题,优先级\n1,High\n2,中\n3,low\n4,Normal\n5,\n6,7\n7,Urgent");
  assert.deepEqual(out.items.map((i) => i.priority), [3, 2, 1, null, null, null, 3]);
  assert.equal(out.lost.priority, 1);
});

// ---- 微软接口的 JSON -------------------------------------------------------------------

const TASK = {
  title: "交房租", status: "notStarted", importance: "high", createdDateTime: "2026-09-01T02:03:04.0000000Z",
  dueDateTime: { dateTime: "2026-10-14T16:00:00.0000000", timeZone: "UTC" },
  body: { content: "走网银\r\n别忘了截图", contentType: "text" },
  checklistItems: [{ displayName: "看余额", isChecked: true }, { displayName: "转账", isChecked: false }],
  categories: ["钱"], hasAttachments: true, recurrence: { pattern: { type: "monthly" } },
};

test("微软接口的 JSON:清单带任务的、光任务的两种形", () => {
  const out = read(JSON.stringify([
    { displayName: "任务", wellKnownListName: "defaultList", tasks: [TASK] },
    { displayName: "家", wellKnownListName: "none", tasks: [{ title: "换灯泡", status: "completed", importance: "normal", completedDateTime: { dateTime: "2026-09-05T03:00:00.0000000", timeZone: "UTC" } }, { title: " " }] },
  ]), { must: "json" });
  assert.equal(out.kind, "json");
  assert.deepEqual(out.items, [
    { content: "交房租\n走网银\n别忘了截图\n- [x] 看余额\n- [ ] 转账", tags: ["钱"], due: "2026-10-15", priority: 3, created: "2026-09-01T02:03:04.000Z", done: false, doneAt: null },
    { content: "换灯泡", tags: ["家"], due: null, priority: null, created: null, done: true, doneAt: "2026-09-05T03:00:00.000Z" },
  ]);
  assert.deepEqual(out.lost, lost({ untitled: 1, files: 1, repeats: 1 }));
  const flat = read(JSON.stringify({ "@odata.nextLink": "https://…", value: [TASK] }));
  assert.equal(flat.items.length, 1);
  assert.equal(flat.partial, true);
  assert.equal(out.partial, false);
});

test("JSON 的几样边角:附件、重复、带钟点的截止、认不出的日子各数各的;做没做完两格有一格说了就算;清单没导全也说", () => {
  const out = read(JSON.stringify([{ displayName: "家", "tasks@odata.nextLink": "https://…", tasks: [
    { title: "一", status: "completed" },
    { title: "二", status: "notStarted", completedDateTime: { dateTime: "2026-09-05T03:00:00", timeZone: "UTC" } },
    { title: "三", status: "notStarted", hasAttachments: true, dueDateTime: { dateTime: "2026-10-15T09:30:00", timeZone: "China Standard Time" } },
    { title: "又一条带钟点的", status: "notStarted", dueDateTime: { dateTime: "2026-10-15T01:30:00", timeZone: "UTC" } },
    { title: "四", status: "notStarted", recurrence: { pattern: {} }, dueDateTime: { dateTime: "2026-10-15", timeZone: "China Standard Time" } },
    { title: "五", status: "notStarted", dueDateTime: { dateTime: "胡写", timeZone: "UTC" } },
    { title: "六", status: "notStarted", hasAttachments: false, recurrence: null, dueDateTime: { dateTime: "", timeZone: "UTC" } },
  ] }]));
  assert.deepEqual(out.items.map((i) => [i.done, i.due]), [[true, null], [true, null], [false, "2026-10-15"], [false, "2026-10-15"], [false, "2026-10-15"], [false, null], [false, null]]);
  assert.deepEqual(out.lost, lost({ files: 1, repeats: 1, dueTime: 2, dates: 1 }));
  assert.equal(out.partial, true);
});

test("JSON 的截止:旁边写着别的时区就直接取日子(导出器会给每格补上 Z)", () => {
  const one = (d) => read(JSON.stringify([{ title: "甲", status: "notStarted", dueDateTime: d }])).items[0].due;
  assert.equal(one({ dateTime: "2026-10-15T00:00:00Z", timeZone: "China Standard Time" }), "2026-10-15");
  assert.equal(one({ dateTime: "2026-10-15T00:00:00Z", timeZone: "Eastern Standard Time" }), "2026-10-15");
  assert.equal(one({ dateTime: "2026-10-14T16:00:00", timeZone: "Etc/UTC" }), "2026-10-15");
});

test("别的 JSON 照实说不认得;「[ ] 买菜」不是 JSON;空的说空的", () => {
  fails("json", null, () => read('{"a":1}'));
  fails("json", null, () => read("[1,2]"));
  fails("json", null, () => read('[{"title":"光有个标题"}]'));
  fails("json", null, () => read("{坏的", { must: "json" }));
  fails("empty", null, () => read('{"value":[]}'));
  assert.deepEqual(said(read("[ ] 买菜")), ["买菜"]);
  assert.deepEqual(said(read("123")), ["123"]);
});

test("HTML 的正文:换行留着、标签去掉、实体还原", () => {
  assert.equal(plain("<html><head><title>x</title><style>p{}</style></head><body><p>甲&amp;乙</p>\n<div>第一行<br>第二行</div><ul><li>一</li><li>二&nbsp;&#20108;</li></ul></body></html>"), "甲&乙\n第一行\n第二行\n\n- 一\n- 二 二");
  assert.equal(plain("1 < 2 而且 a<b"), "1 < 2 而且 a<b");
  assert.equal(plain("&#x4E8C;&#X4e8c;&#0;&#x110000;"), "二二&#0;&#x110000;");
});

// ---- 文件 → 字 -------------------------------------------------------------------------

test("编码:BOM 照 BOM,没有的先 UTF-8;中文电脑再试 GB18030,别的电脑试 Windows-1252", () => {
  const b = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));
  assert.equal(decode(b("efbbbfe4b9b0"), "zh-CN"), "买");
  assert.equal(decode(b("fffe704e"), "en-US"), "买");
  assert.equal(decode(b("feff4e70"), "en-US"), "买");
  assert.equal(decode(b("c2f2"), "zh-CN"), "买");
  assert.equal(decode(b("fc6c"), "de-DE"), "ül");
  assert.equal(decode(b("e92c"), "zh-CN"), "é,", "GB18030 也读不成的才轮到它");
});

test("Excel 自己的文件、不是文字的文件", () => {
  fails("excel", null, () => decode(Uint8Array.from([0x50, 0x4b, 3, 4, 0]), "zh-CN"));
  fails("excel", null, () => decode(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]), "zh-CN"));
  fails("binary", null, () => decode(Uint8Array.from([65, 0, 66]), "zh-CN"));
});
