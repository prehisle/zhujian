import { $, expect, browser } from "@wdio/globals";
import { invoke, goNotebook } from "./support.js";

// Seed a tag holding several processed notes by hand: capture each note, then
// file the first into a brand-new topic and the rest into that same topic by id.
// They land processed and filed under that single tag. Returns the note ids.
// (Backend command names still use "topic"; the UI calls it 标签.)
async function seedTopicWithNotes(title, contents) {
  const ids = [];
  let topicId = null;
  for (const c of contents) {
    const id = await invoke("capture_note", { content: c });
    ids.push(id);
    topicId = await invoke("file_note_to_topic", {
      id,
      topicId,
      newTitle: topicId ? null : title,
    });
  }
  return ids;
}

// Set a field deterministically (CJK-safe).
async function setField(sel, value) {
  await browser.execute(
    (s, v) => {
      const el = document.querySelector(s);
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    sel,
    value,
  );
}

// 把鼠标停到视口左上角(任何标签行都够不着),让「本行是否被悬停」成为**已知量**。
// 由来:`.topic-actions` 悬停才现身(opacity:0→1),而 WebDriver 的 isDisplayed 把
// 「祖先 opacity 为 0」判成不可见 —— 于是 `.tk-input` 的 waitForDisplayed 读的其实是
// **物理指针落在哪**(上一次真实 .click() 把它丢在哪儿),行序一变就翻面:376 量到
// 6 轮红 2 轮。停在这里 = 判据变确定,且它此刻正好断言了修法本身(动作区就地展开
// 要交互的东西时钉住可见,src/topics.ts swapActions):摘掉 `.topic-actions.open`
// 那条规则,这只测必红。
async function parkPointerAway() {
  await browser.action("pointer").move({ x: 3, y: 3, duration: 0 }).perform();
}

// Click a per-tag row action (重命名/删除) — they are opacity:0 until hover, so
// drive them programmatically (the same escape hatch used for other hover reveals).
async function clickTopicAction(topicText, label) {
  await browser.execute(
    (t, lbl) => {
      const sec = [...document.querySelectorAll(".topic")].find((s) => s.textContent.includes(t));
      const btn = [...sec.querySelectorAll(".tbtn")].find((b) => b.textContent === lbl);
      btn.click();
    },
    topicText,
    label,
  );
}

describe("标签 · 浏览与收缩展开", () => {
  it("展开标签 → 看到它名下的想法,再点收起", async () => {
    const T = "E2E-标签-甲";
    await seedTopicWithNotes(T, ["E2E-想法-A1", "E2E-想法-A2"]);

    await goNotebook("topics");
    const sec = await $(`.topic*=${T}`);
    await sec.waitForExist({ timeout: 10000 });

    // The flat row shows a notes/tasks count —— 908 D11:为 0 的那项不写(此前「2 条随记 · 0 张卡片」)。
    await expect(sec.$(".topic-count")).toHaveText("2 条随记");

    // Clicking the row expands it INLINE (no separate page) — both notes show under 想法.
    await sec.$(".topic-head").click();
    const noteA1 = await $(".tnote-text*=E2E-想法-A1");
    await noteA1.waitForExist({ timeout: 10000 });
    await expect(noteA1).toBeDisplayed();
    await expect(await $(".tnote-text*=E2E-想法-A2")).toExist();

    // Clicking the row again collapses it (no back button).
    await sec.$(".topic-head").click();
    await (await $(".tnote-text*=E2E-想法-A1")).waitForExist({ reverse: true, timeout: 10000 });
  });

  it("展开 → 看到挂这个标签的任务(标签把想法和任务聚到一起)", async () => {
    const T = "E2E-标签-任务壬";
    const tid = await invoke("create_topic", { title: T });
    await invoke("create_task", { title: "E2E-标签任务-甲", topicId: tid });

    await goNotebook("topics");
    const sec = await $(`.topic*=${T}`);
    await sec.waitForExist({ timeout: 10000 });
    await expect(sec.$(".topic-count")).toHaveText("1 张卡片"); // 908 D11:0 不写

    await sec.$(".topic-head").click();
    const task = await $(".dtask-title*=E2E-标签任务-甲");
    await task.waitForExist({ timeout: 10000 });
    await expect(task).toBeDisplayed();
  });

  it("前缀分组:父/子 缩进到父下只显后缀;没有同名父的照平铺显全名", async () => {
    const P = "E2E-父组-丙";
    await invoke("create_topic", { title: P });
    await invoke("create_topic", { title: `${P}/子刊` });
    await invoke("create_topic", { title: "E2E-孤前缀/尾巴" }); // 没有同名父标签

    await goNotebook("topics");
    await (await $(`.topic-title*=${P}`)).waitForExist({ timeout: 10000 });

    // 分组是纯视觉层级:子行带 .child、标题只显后缀、悬停 title 是全名,并收进父行紧跟的
    // .topic-kids 子容器里(父行仍是列表直接子、nextElementSibling = .topic-kids;子标签
    // 建得更晚,不分组的话按「最近变动在前」会排到父前面——收进容器即分组生效)。
    const got = await browser.execute((parent) => {
      const secs = [...document.querySelectorAll(".topic")];
      const byTitle = (txt) => secs.find((s) => s.querySelector(".topic-title").textContent === txt);
      const parentSec = byTitle(parent);
      const childSec = byTitle("子刊");
      const orphanSec = byTitle("E2E-孤前缀/尾巴");
      const kids = parentSec ? parentSec.nextElementSibling : null;
      return {
        parentFlat: parentSec ? !parentSec.classList.contains("child") : null,
        childIndented: childSec ? childSec.classList.contains("child") : null,
        childFullName: childSec ? childSec.querySelector(".topic-title").title : null,
        childInParentKids:
          !!kids && kids.classList.contains("topic-kids") && !!childSec && kids.contains(childSec),
        orphanFlatFullName: orphanSec ? !orphanSec.classList.contains("child") : null,
      };
    }, P);
    expect(got).toEqual({
      parentFlat: true,
      childIndented: true,
      childFullName: `${P}/子刊`,
      childInParentKids: true,
      orphanFlatFullName: true,
    });
  });

  it("父标签折叠开关:收起 / 展开子标签组(0031 需求 3)", async () => {
    const P = "E2E-折叠-父";
    await invoke("create_topic", { title: P });
    await invoke("create_topic", { title: `${P}/子一` });
    await invoke("create_topic", { title: `${P}/子二` });

    await goNotebook("topics");
    await (await $(`.topic-title*=${P}`)).waitForExist({ timeout: 10000 });

    // 父行折叠态 + 钮文案 + 子容器是否 collapsed。
    const state = () =>
      browser.execute((parent) => {
        const secs = [...document.querySelectorAll(".topic")];
        const parentSec = secs.find((s) => s.querySelector(".topic-title").textContent === parent);
        const kids = parentSec ? parentSec.nextElementSibling : null;
        const toggle = parentSec ? parentSec.querySelector(".topic-kids-toggle") : null;
        return {
          hasToggle: !!toggle,
          toggleText: toggle ? toggle.textContent.trim() : null,
          kidsCollapsed:
            kids && kids.classList.contains("topic-kids") ? kids.classList.contains("collapsed") : null,
        };
      }, P);
    const clickToggle = () =>
      browser.execute((parent) => {
        const secs = [...document.querySelectorAll(".topic")];
        const parentSec = secs.find((s) => s.querySelector(".topic-title").textContent === parent);
        parentSec.querySelector(".topic-kids-toggle").click();
      }, P);

    // 默认:有折叠钮(标「2 个子标签」)、子标签组展开(未 collapsed)。
    let s = await state();
    expect(s.hasToggle).toBe(true);
    expect(s.toggleText).toContain("2 个子标签");
    expect(s.kidsCollapsed).toBe(false);

    // 点一下 → 子标签组收起。
    await clickToggle();
    await browser.waitUntil(async () => (await state()).kidsCollapsed === true, {
      timeout: 8000,
      timeoutMsg: "点折叠钮后子标签组未收起",
    });

    // 再点 → 展开(收起是可逆的)。
    await clickToggle();
    await browser.waitUntil(async () => (await state()).kidsCollapsed === false, {
      timeout: 8000,
      timeoutMsg: "再点后子标签组未展开",
    });
  });

  it("想法归档后,空标签仍留在列表里(可管理),计数归零", async () => {
    const content = "E2E-标签-乙-源";
    const [noteId] = await seedTopicWithNotes("E2E-标签-乙", [content]);

    await goNotebook("topics");
    await expect(await $(".topic-title*=E2E-标签-乙")).toExist();

    // Soft-delete its only note. The management list keeps the now-empty tag so it
    // can still be renamed/deleted.
    await invoke("archive_note", { id: noteId });

    await goNotebook("topics");
    const sec = await $(".topic*=E2E-标签-乙");
    await sec.waitForExist({ timeout: 10000 });
    // 908 D11:全 0 就空着(此前「0 条随记 · 0 张卡片」)。⛔ 别用 toHaveText("") —— 空串判据认不认「空」随版本变,直接读 textContent。
    expect(await browser.execute((el) => el.textContent, await sec.$(".topic-count"))).toBe("");
  });

  // 908 D11(用户拍「分项保留、0 一律不写」):三项都有 / 只缺长文 = 两端同句的整句键;缺项的几种 = 分项拼,0 的那项不出现。
  it("标签行计数:哪项为 0 就不写哪项(随记 / 长文 / 卡片三项各种组合)", async () => {
    const P = "E2E-计数-";
    const mk = async (title) => invoke("create_topic", { title: P + title });
    const note = async (tid, c) => invoke("file_note_to_topic", { id: await invoke("capture_note", { content: c }), topicId: tid, newTitle: null });
    const doc = async (tid, c) => invoke("file_note_to_topic", { id: await invoke("capture_doc", { content: c }), topicId: tid, newTitle: null });
    const task = async (tid, c) => invoke("create_task", { title: c, topicId: tid });
    const all = await mk("全");
    await note(all, `${P}全-随记`);
    await doc(all, `# ${P}全-长文`);
    await task(all, `${P}全-卡`);
    const it2 = await mk("随卡");
    await note(it2, `${P}随卡-随记`);
    await task(it2, `${P}随卡-卡`);
    const dOnly = await mk("只长文");
    await doc(dOnly, `# ${P}只长文`);
    const dt = await mk("长卡");
    await doc(dt, `# ${P}长卡-长文`);
    await task(dt, `${P}长卡-卡1`);
    await task(dt, `${P}长卡-卡2`);

    await goNotebook("topics");
    await $(`.topic*=${P}长卡`).waitForExist({ timeout: 10000 });
    const counts = await browser.execute((p) => {
      const out = {};
      for (const sec of document.querySelectorAll(".v-topics .topic")) {
        const title = sec.querySelector(".topic-title")?.textContent ?? "";
        if (title.startsWith(p)) out[title.slice(p.length)] = sec.querySelector(".topic-count").textContent;
      }
      return out;
    }, P);
    expect(counts).toEqual({
      全: "1 条随记 · 1 篇长文 · 1 张卡片",
      随卡: "1 条随记 · 1 张卡片",
      只长文: "1 篇长文",
      长卡: "1 篇长文 · 2 张卡片",
    });
  });
});

describe("标签 · 人工维护(CRUD)", () => {
  it("新建标签 → 出现在列表,落库", async () => {
    const T = "E2E-新建-辛";

    await goNotebook("topics");
    await $("#new-toggle").click();
    await $("#nt-title").waitForDisplayed({ timeout: 5000 });
    await setField("#nt-title", T);
    await $("#nt-create").click();

    const sec = await $(`.topic*=${T}`);
    await sec.waitForExist({ timeout: 10000 });

    // Backend is the source of truth: the tag exists.
    const topics = await invoke("list_topics_full");
    expect(topics.some((t) => t.title === T)).toBe(true);
  });

  it("重命名标签 → 改名落库", async () => {
    const id = await invoke("create_topic", { title: "E2E-改前-壬" });

    await goNotebook("topics");
    await (await $(".topic-title*=E2E-改前-壬")).waitForExist({ timeout: 10000 });

    await clickTopicAction("E2E-改前-壬", "重命名");
    await $(".te-title").waitForDisplayed({ timeout: 5000 });
    await setField(".te-title", "E2E-改后-癸");
    await $(".te-actions .go").click();

    await browser.waitUntil(
      async () => {
        const t = (await invoke("list_topics_full")).find((x) => x.id === id);
        return t && t.title === "E2E-改后-癸";
      },
      { timeout: 8000 },
    );
  });

  it("删除标签 → 标签消失,但想法仍在(已归类可查)", async () => {
    const [noteId] = await seedTopicWithNotes("E2E-删标签-子", ["E2E-删标签-源想法"]);

    await goNotebook("topics");
    await (await $(".topic-title*=E2E-删标签-子")).waitForExist({ timeout: 10000 });

    // 删除 is a two-step confirm in the row actions.
    await clickTopicAction("E2E-删标签-子", "删除");
    await clickTopicAction("E2E-删标签-子", "删除"); // confirm

    await browser.waitUntil(
      async () => !(await invoke("list_topics_full")).some((t) => t.title === "E2E-删标签-子"),
      { timeout: 8000 },
    );
    // The note survives — only the tag projection was removed.
    expect((await invoke("list_processed")).some((n) => n.id === noteId)).toBe(true);
  });
});

describe("标签 · 手动排序 + 类型(1c)", () => {
  // 合成 HTML5 拖拽:dragstart 落被拖行的手柄、drop 落目标行 —— clientY 缺省 0 < 目标行中点,
  // 故走 drop-before(插到目标之前),等价真实拖到目标上半区(board-tag-drag 同手法)。
  async function dragTopicBefore(dragTitle, targetTitle) {
    await browser.execute(
      (dt, tt) => {
        const secs = [...document.querySelectorAll(".topic")];
        const byTitle = (txt) => secs.find((s) => s.querySelector(".topic-title")?.textContent === txt);
        const drag = byTitle(dt);
        const target = byTitle(tt);
        const handle = drag.querySelector(".topic-drag");
        const xfer = new DataTransfer();
        handle.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: xfer }));
        target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: xfer }));
        target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: xfer }));
        handle.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: xfer }));
      },
      dragTitle,
      targetTitle,
    );
  }

  it("给标签点类型(人名)→ 徽标显示 + 落库;清除回无类型", async () => {
    const T = "E2E-类型-甲";
    const id = await invoke("create_topic", { title: T });

    await goNotebook("topics");
    await (await $(`.topic-title*=${T}`)).waitForExist({ timeout: 10000 });

    // 打开「类型」→ 输入「人名」→ 保存。指针先停到够不着的地方:见 parkPointerAway。
    await parkPointerAway();
    await clickTopicAction(T, "类型");
    await $(".tk-input").waitForDisplayed({ timeout: 5000 });
    await setField(".tk-input", "人名");
    await clickTopicAction(T, "保存");

    await browser.waitUntil(
      async () => {
        const t = (await invoke("list_topics_full")).find((x) => x.id === id);
        return t && t.kind === "人名";
      },
      { timeout: 8000 },
    );
    const sec = await $(`.topic*=${T}`);
    await expect(sec.$(".topic-kind.on")).toHaveText("人名");

    // 清除 → 回无类型(kind = null)。同上,指针位置不留给运气。
    await parkPointerAway();
    await clickTopicAction(T, "类型");
    await $(".tk-input").waitForDisplayed({ timeout: 5000 });
    await clickTopicAction(T, "清除");
    await browser.waitUntil(
      async () => {
        const t = (await invoke("list_topics_full")).find((x) => x.id === id);
        return t && t.kind === null;
      },
      { timeout: 8000 },
    );
  });

  it("拖动手柄调整标签顺序:把丙拖到甲之前 → 顺序变更并落库", async () => {
    const A = "E2E-序-甲子";
    const B = "E2E-序-乙丑";
    const C = "E2E-序-丙寅";
    const ida = await invoke("create_topic", { title: A });
    const idb = await invoke("create_topic", { title: B });
    const idc = await invoke("create_topic", { title: C });

    await goNotebook("topics");
    await (await $(`.topic-title*=${C}`)).waitForExist({ timeout: 10000 });

    // 建档序 = 甲 乙 丙(新标签落末尾,position 递增)。拖 丙 到 甲 之前 → 丙 甲 乙。
    await dragTopicBefore(C, A);

    await browser.waitUntil(
      async () => {
        const trees = await invoke("list_topics_full");
        const order = trees.filter((t) => [ida, idb, idc].includes(t.id)).map((t) => t.id);
        return order.length === 3 && order[0] === idc && order[1] === ida && order[2] === idb;
      },
      { timeout: 8000 },
    );
  });
});

describe("标签合并(手动把碎标签并成一个)", () => {
  // The merge bar is a bottom footer; in the harness window it can sit below the
  // fold and WebDriver deems it "not interactable" (a window-size artifact). Drive
  // those clicks programmatically, the same escape hatch used elsewhere.
  const clickJs = async (sel) => {
    const elem = await $(sel);
    await elem.waitForExist({ timeout: 10000 });
    await browser.execute((el) => el.click(), elem);
  };

  it("两个标签合并成一个:源标签消失,想法都归到存续标签之下", async () => {
    const KEEP = "E2E-合并-存续丙";
    const GONE = "E2E-合并-并入丁";
    await seedTopicWithNotes(KEEP, ["E2E-合并-想法K"]);
    await seedTopicWithNotes(GONE, ["E2E-合并-想法G"]);

    await goNotebook("topics");
    await (await $(`.topic-title*=${KEEP}`)).waitForExist({ timeout: 10000 });

    // Enter merge mode; select the survivor first (default survivor) then the other.
    await $("#merge-toggle").click();
    await (await $(`.topic*=${KEEP}`)).$(".topic-head").click();
    await (await $(`.topic*=${GONE}`)).$(".topic-head").click();

    // 「合并」开出确认行(W3 159:后果一句 +「并入」;原钮置灰,双击不再直接并),「并入」才落库。
    await clickJs("#mb-merge");
    await clickJs("#mb-yes");

    // The flat list no longer shows notes inline, so verify the merge via the backend:
    // the survivor now holds both notes; the merged-in tag is gone.
    await browser.waitUntil(
      async () => {
        const trees = await invoke("list_topics_full");
        const keep = trees.find((t) => t.title === KEEP);
        const gone = trees.find((t) => t.title === GONE);
        return (
          keep &&
          !gone &&
          keep.notes.length === 2 &&
          keep.notes.some((n) => n.content === "E2E-合并-想法K") &&
          keep.notes.some((n) => n.content === "E2E-合并-想法G")
        );
      },
      { timeout: 10000 },
    );
    await expect(await $(`.topic-title*=${GONE}`)).not.toExist();
  });

  it("合并时可改名,并可点标签块改存续目标", async () => {
    const FIRST = "E2E-改名-先选戊";
    const KEEP = "E2E-改名-后定己";
    await seedTopicWithNotes(FIRST, ["E2E-改名-想法1"]);
    await seedTopicWithNotes(KEEP, ["E2E-改名-想法2"]);

    await goNotebook("topics");
    await (await $(`.topic-title*=${FIRST}`)).waitForExist({ timeout: 10000 });

    await $("#merge-toggle").click();
    // Select FIRST (becomes default survivor) then KEEP.
    await (await $(`.topic*=${FIRST}`)).$(".topic-head").click();
    await (await $(`.topic*=${KEEP}`)).$(".topic-head").click();

    // Re-crown the survivor by clicking KEEP's chip label in the merge bar.
    await clickJs(`.mb-chip-label*=${KEEP}`);
    // 904 H3:合并条上的叫法是「留下」(此前「存续」);角标只挂在留下的那一枚上。
    const words = await browser.execute(() => ({
      bar: document.querySelector("#mb-chips").parentElement.textContent,
      badges: [...document.querySelectorAll(".mb-chip-keep")].map((n) => n.textContent),
      keepChip: document.querySelector(".mb-chip.is-keep .mb-chip-label")?.textContent ?? "",
      tips: [...new Set([...document.querySelectorAll(".mb-chip-label")].map((n) => n.title))],
    }));
    expect(words.badges).toEqual(["留下"]);
    expect(words.keepChip).toContain(KEEP);
    expect(words.tips).toEqual(["设为留下的那枚"]);
    expect(words.bar).toContain("(想留下另一个,就点下面的标签改)");

    // Type a fresh title (CJK via execute + input event), then merge.
    const RENAMED = "E2E-改名-合并后庚";
    const rename = await $("#mb-rename");
    await browser.execute(
      (el, v) => {
        el.value = v;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
      rename,
      RENAMED,
    );
    await clickJs("#mb-merge");
    await clickJs("#mb-yes");

    // The survivor kept its identity but wears the new title and holds both notes; the
    // other source and the survivor's old title are gone.
    await browser.waitUntil(
      async () => {
        const trees = await invoke("list_topics_full");
        const merged = trees.find((t) => t.title === RENAMED);
        return (
          merged &&
          merged.notes.length === 2 &&
          !trees.some((t) => t.title === FIRST) &&
          !trees.some((t) => t.title === KEEP)
        );
      },
      { timeout: 10000 },
    );
    await (await $(`.topic-title*=${RENAMED}`)).waitForExist({ timeout: 10000 });
  });
});
