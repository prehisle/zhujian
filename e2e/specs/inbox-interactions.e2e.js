import { $, $$, expect } from "@wdio/globals";
import { browser } from "@wdio/globals";
import { invoke, goNotebook, clearInbox, shownText, inboxCompose, typeText, enterAs } from "./support.js";

// ㊳ 两个交互需求的 e2e 覆盖(㊷ 已补 viewkeys,这里补剩下两个):
//   ③ 双击卡片 = 编辑(和单键 E 同一入口,回收站卡冻结不响应);
//   ④ 灵感视图按天时间轴(.timeline > .tl-group[.tl-date] 分组,后端已按时间倒序)。

async function setField(elem, value) {
  await browser.execute(
    (el, v) => {
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    elem,
    value,
  );
}

describe("灵感 · 双击卡片 = 编辑", () => {
  before(async () => {
    await goNotebook("inbox");
    await clearInbox();
  });

  it("双击想法卡 → 打开编辑器 → 保存改后库里 content 更新、原文进历史", async () => {
    const id = await invoke("capture_note", { content: "E2E-双击-原文" });

    await goNotebook("inbox");
    const card = await $(`.note*=E2E-双击-原文`);
    await card.waitForExist({ timeout: 10000 });

    // 双击卡片正文(.note-text)= 默认操作「编辑」,无需先开 ⋯ 菜单。
    const text = await card.$(".note-text");
    await text.doubleClick();

    const area = await card.$(".edit-area");
    await area.waitForExist({ timeout: 5000 });
    expect(await card.getAttribute("class")).toContain("editing");

    await setField(area, "E2E-双击-改后");
    // Enter 保存(取消/保存按钮已移除,Esc/Enter 代之)。
    await browser.execute((el) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }, area);

    // 851 起保存后整列补刷一发(「改过」标记要库里的派生值)⇒ 卡是新节点,按新文字重找。
    await $(".note*=E2E-双击-改后").waitForExist({ timeout: 8000 });

    const inbox = await invoke("list_inbox");
    expect(inbox.find((n) => n.id === id).content).toBe("E2E-双击-改后");
    // 目录只有元数据 ⇒ 先拿 revision_id 再取那一版正文断言(⛔ 别退化成只数目录条数)
    const cat = await invoke("list_revisions", { id, before: null });
    expect(cat.entries).toHaveLength(1);
    const pair = await invoke("revision_texts", { id, a: { rev: cat.entries[0].revision_id }, b: "current" });
    expect(pair.a.content).toBe("E2E-双击-原文");
    expect(pair.b.content).toBe("E2E-双击-改后");
  });
});

describe("灵感 · 编辑态显示标签(只读)", () => {
  before(async () => {
    await goNotebook("inbox");
    await clearInbox();
  });

  it("已打标签的灵感进编辑态 → 标签 chip 只读展示,Esc 退出回读态", async () => {
    const id = await invoke("capture_note", { content: "E2E-编辑态标签-灵感" });
    await invoke("file_note_to_topic", { id, newTitle: "E2E-编辑态标签" });

    await goNotebook("inbox");
    const card = await $(`.note*=E2E-编辑态标签-灵感`);
    await card.waitForExist({ timeout: 10000 });
    await card.$(".note-text").doubleClick();
    await card.$(".edit-area").waitForExist({ timeout: 5000 });

    // 编辑态标签是独立的只读展示(tagView,无 ✕/＋,增删走 ⋯ 菜单 L);读态 chip 则带 ✕ 可删,
    // 故读态文本落在 .tag-label 子里(.tag 本身还含 ✕)。编辑态 tagView 仍是纯 .tag 文本。
    const tag = await card.$(".tags .tag");
    await tag.waitForExist({ timeout: 5000 });
    expect(await shownText(tag)).toBe("E2E-编辑态标签"); // ⚠ 别退回 toHaveText,见 support.js

    // Esc 取消(监听在文档级)→ 回读态,标签 chip 仍在。
    await browser.execute((el) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }, await card.$(".edit-area"));
    await card.$(".note-text").waitForExist({ timeout: 5000 });
    expect(await shownText(card.$(".tags .tag-label"))).toBe("E2E-编辑态标签"); // 同上
  });
});

describe("灵感 · 按天时间轴分组", () => {
  before(async () => {
    await goNotebook("inbox");
    await clearInbox();
  });

  it("当天捕获的多条想法 → 归到同一个「今天」日期标头下", async () => {
    await invoke("capture_note", { content: "E2E-时间轴-甲" });
    await invoke("capture_note", { content: "E2E-时间轴-乙" });

    await goNotebook("inbox");
    await $(".timeline").waitForExist({ timeout: 10000 });

    // 同一天 → 恰好一个 .tl-group,标头文案「今天」。
    const groups = await $$(".timeline .tl-group");
    expect(groups).toHaveLength(1);
    await expect($(".timeline .tl-group .tl-date")).toHaveText("今天");

    // 两条想法都挂在这个分组下(读整组文本,避开 $$ 在本版本的迭代怪癖)。
    const groupText = await $(".timeline .tl-group").getText();
    expect(groupText).toContain("E2E-时间轴-甲");
    expect(groupText).toContain("E2E-时间轴-乙");
    const notes = await $(".timeline .tl-group").$$(".note");
    expect(notes.length).toBeGreaterThanOrEqual(2);
  });
});

describe("灵感 · 点「记下」钮后焦点回输入框(157 G2②)", () => {
  before(async () => {
    await goNotebook("inbox");
    await clearInbox();
  });

  it("点钮记下一条 → 新卡出现后焦点仍在记下框,接着打的字落进框里", async () => {
    // 真点那颗钮(inboxCompose):焦点先落到钮上,refresh 重建整条 bar —— 修前焦点就此掉到 body
    await inboxCompose("E2E-点钮记下-焦点");
    await $(".note*=E2E-点钮记下-焦点").waitForExist({ timeout: 10000 });
    await browser.waitUntil(
      () => browser.execute(() => document.activeElement?.classList.contains("compose-input") === true),
      {
        timeout: 5000,
        timeoutMsg: "记下后焦点没回到记下框",
      },
    );
    await typeText("ab");
    expect(await browser.execute(() => document.querySelector(".v-inbox .compose-input").value)).toBe("ab");
    // 收尾清框(连断电存底一起,input 事件写的那份):别把「ab」漏给后面的 spec
    await browser.execute(() => {
      const inp = document.querySelector(".v-inbox .compose-input");
      inp.value = "";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
});

// 主窗那一扇的闸(小纸条那一扇在 capture.e2e.js)。截在最外层,底下每个框都一样,这里只拿「记一笔」当代表。
describe("主窗 · 输入法上屏的那一记回车不是提交", () => {
  it("只剩 keyCode 229 的那一记不存、字还在框里;真回车才存", async () => {
    await goNotebook("inbox");
    await clearInbox();
    await goNotebook("inbox");
    const box = ".v-inbox .compose-input";
    await $(box).waitForExist({ timeout: 10000 });
    await setField(await $(box), "E2E-组字-主窗");

    expect(await enterAs(box, 229)).toEqual({ keyCode: 229, isComposing: false, eaten: false });
    await browser.pause(500);
    expect(await invoke("list_inbox")).toHaveLength(0);
    expect(await $(box).getValue()).toBe("E2E-组字-主窗");

    await enterAs(box, 13); // 没有这一步,上面那格可能是空的
    await browser.waitUntil(async () => (await invoke("list_inbox")).some((n) => n.content === "E2E-组字-主窗"), {
      timeout: 6000,
      timeoutMsg: "真回车没存下",
    });
  });
});

describe("灵感 · 捕获窗记下后主窗就地刷新(157 G3)", () => {
  it("收到 captured 事件 → 不等回窗,新卡就出现", async () => {
    await goNotebook("inbox");
    // 直调命令建条目不会让已挂载的视图重查(同 openCard 那条)—— 正是捕获窗那条路的样子
    await invoke("capture_note", { content: "E2E-捕获窗-事件" });
    await browser.pause(300);
    expect(await $(".note*=E2E-捕获窗-事件").isExisting()).toBe(false); // 自证:不发事件它不出来
    // 捕获窗 main.ts 那一发 emitTo("notebook", "captured") 的同形
    await browser.execute(() =>
      window.__TAURI_INTERNALS__.invoke("plugin:event|emit_to", {
        target: { kind: "AnyLabel", label: "notebook" },
        event: "captured",
        payload: { kind: "idea" },
      }),
    );
    await $(".note*=E2E-捕获窗-事件").waitForExist({ timeout: 5000 });
  });
});
