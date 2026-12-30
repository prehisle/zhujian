import { invoke, invokeInSpace, mirrorSpace, spaceLabel, listSpaces, dotClass, MAIN_SPACE } from "./space";
import { invoke as rawInvoke } from "./ipc";
import { emitTo, listen } from "@tauri-apps/api/event";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { followZoom, followedZoom } from "./zoom-follow";
import { REPASTE_HINT, openLightboxBlob, pendingImages } from "./item-images";
import { saveTextDraft, loadTextDraft, clearTextDraft } from "./compose-draft";
import { createCaptureCommands } from "./capture-commands";
import { initTheme } from "./theme-mode";
import { t, currentLang, initLang, applyStaticI18n } from "./i18n";
import { armAppContextMenu } from "./context-menu";
import { dropEmptyChecklistLines, enterContinuesChecklist, wireChecklistInput } from "./checklist-input";
import { errDetail, errText } from "./err";
import { armImeGuard, armLinuxUndo, IS_MAC } from "./keys";
import "@fontsource-variable/noto-serif-sc/wght.css"; // 正文字体(scripts/lib/serif-font.mjs)

const input = document.getElementById("capture") as HTMLTextAreaElement;
const slip = document.querySelector(".slip") as HTMLElement;
const imagesBar = document.getElementById("cap-images") as HTMLElement;
const errLine = document.getElementById("cap-err") as HTMLElement;
const spaceTag = document.getElementById("cap-space") as HTMLElement;
const modsBar = document.getElementById("cap-mods") as HTMLElement;
const hotkeyBar = document.getElementById("cap-hotkey") as HTMLElement;
const cmdPanel = document.getElementById("cap-cmd") as HTMLElement;
const spacesPanel = document.getElementById("cap-spaces") as HTMLElement;
const keyHints = document.getElementById("cap-keys") as HTMLElement;
const appWindow = getCurrentWindow();
// mac 的拼写更正气泡一开着,系统就先不告诉我们「键盘让给别的软件了」,要等下一下点击才说 ⇒ 点了别处再点回纸条,那一下反而
// 把键盘弄丢(macOS 15 实录);它还会自己改刚打的字。匆匆记一笔用不着它,主窗里照旧。
if (IS_MAC) input.spellcheck = false;

// 捕获目标空间(工序 8,§9「目标可见」/§16.2 提案 B):壳侧 ForegroundSpace 的
// 影子,只用于**显示**;保存那刻才 mirrorSpace 锁进 invoke 注入层——保存期间它
// 若再变(notebook 并发切空间),后端复核「目标已变」响亮拒、草稿保留,绝不改写
// 目标。切换入口刻意不放捕获窗(要换空间去 notebook 切,克制:浮窗只做记录)。
//
// 启动时序(codex 工序 7/8 M5):**先 await 装好 listener、再查快照**,且事件一到
// 就以事件为准(sawEvent)——否则 notebook 恢复上次空间的 "space-foreground" 可能
// 在 listener 就位前发出,capture 永久停在 main、保存每次被「目标已变」拒。
let targetSpace = MAIN_SPACE;
let targetNames: Record<string, string | null> = {};
let sawForegroundEvent = false;

function renderSpaceTag(): void {
  // 单空间落点无歧义,徽章是纯噪音 → 只在 ≥2 空间时亮(名字表空 = 壳未就绪/查询
  // 失败,同样按单空间藏——宁缺勿错)。显隐改变浮窗自然高度,重新量窗。
  const multi = Object.keys(targetNames).length >= 2;
  spaceTag.hidden = !multi;
  if (multi) {
    spaceTag.textContent = spaceLabel({ id: targetSpace, name: targetNames[targetSpace] ?? null });
  }
  void fitWindow();
}

async function refreshSpaceNames(): Promise<void> {
  try {
    const all = await listSpaces();
    targetNames = Object.fromEntries(all.map((s) => [s.id, s.name]));
  } catch {
    // 壳还没就绪:名字表空着,先显缺省人话。
  }
  renderSpaceTag();
}

async function initSpaceTag(): Promise<void> {
  await listen<string>("space-foreground", (e) => {
    sawForegroundEvent = true;
    targetSpace = e.payload;
    void refreshSpaceNames(); // 顺带刷新名字表(改名/新建后标签不腐)。
    refreshKnownTags(); // /tag 的候选跟着落点空间走
  });
  // 空间名变了(本地改名 / 远端改名落地 / 引导落名;space-name-sync-plan §4.7):
  // 徽章只靠 space-foreground 顺带刷会漏「没切空间只改名」的一切路径。
  await listen("space-name-changed", () => {
    void refreshSpaceNames();
  });
  try {
    const fg = await rawInvoke<string>("get_foreground_space");
    // 查询期间事件已到 = 事件更新(它是壳广播的最新态),快照作废。
    if (!sawForegroundEvent) targetSpace = fg;
  } catch {
    // 壳还没就绪(启动竞速):保持 main;随后的事件会对齐。
  }
  refreshKnownTags();
  await refreshSpaceNames();
}
void initSpaceTag();

// ---- 全局热键冲突提示条(232 起撞键不崩,此处告知用户)-------------------------
// 启动时某枚全局热键被别的程序占用会注册失败(壳把失效键记进 HotkeyConflicts)。捕获窗
// 是启动唯一可见的窗,在这里挂一条非模态提示条:「点此改键」直达主窗设置面板去换键。
// 用户按 × 收起后本会话不再出现(捕获窗隐藏不销毁,dismiss 稳);改好键后壳清空冲突,
// 下次唤起(onFocusChanged 复查)自然消失。
let hotkeyDismissed = false;
function renderHotkeyBar(conflicts: string[]): void {
  hotkeyBar.replaceChildren();
  if (hotkeyDismissed || conflicts.length === 0) {
    hotkeyBar.hidden = true;
    void fitWindow();
    return;
  }
  const fix = document.createElement("button");
  fix.type = "button";
  fix.className = "hk-fix";
  fix.textContent = t("capture.hotkeyConflict", { keys: conflicts.join(t("capture.listSep")) });
  fix.addEventListener("click", () => {
    void rawInvoke("open_settings");
    void appWindow.hide(); // 让位给主窗设置面板(草稿原样留着,同 Esc 收窗)
  });
  const x = document.createElement("span");
  x.className = "hk-x";
  x.textContent = "✕"; // 909 E14:关闭一律「✕」(同浮层那几枚)
  x.title = t("capture.gotIt");
  x.addEventListener("click", () => {
    hotkeyDismissed = true;
    renderHotkeyBar([]);
  });
  hotkeyBar.append(fix, x);
  hotkeyBar.hidden = false;
  void fitWindow();
}
async function refreshHotkeyBar(): Promise<void> {
  if (hotkeyDismissed) return; // 收起后不再打扰(会话级)
  try {
    renderHotkeyBar(await rawInvoke<string[]>("hotkey_conflicts"));
  } catch {
    // 壳未就绪 / 无此命令(不该发生):静默,不拦记录。
  }
}
void refreshHotkeyBar();

// ---- 本次捕获的修饰(模式 + 标签)+ 空间选择器 + 斜杠命令 -----------------------
// 捕获默认存成想法;/task 把本次转任务(存看板)、/tag 给本次挂标签、/space 换落点
// 空间。修饰是「本条」状态,存完即结算回想法;和文字/图草稿一样断电可恢复(念头别丢)。
type CaptureMode = "idea" | "task";
let captureMode: CaptureMode = "idea";
let captureTags: string[] = []; // 标签名(存 title,存那刻才由后端复用/新建 topic,弃稿不留孤儿)

// 修饰草稿(纯设备本地 UI 状态,不进 DB / 同步;与 compose-draft 同体感,单列小键)。
const MODS_KEY = "zhujian.capture-mods";
function saveMods(): void {
  if (captureMode === "idea" && captureTags.length === 0) {
    localStorage.removeItem(MODS_KEY);
    return;
  }
  try {
    localStorage.setItem(MODS_KEY, JSON.stringify({ mode: captureMode, tags: captureTags }));
  } catch {
    // 持久化尽力而为,不拦输入。
  }
}
function loadMods(): void {
  const raw = localStorage.getItem(MODS_KEY);
  if (!raw) return;
  try {
    const v = JSON.parse(raw) as { mode?: string; tags?: unknown };
    captureMode = v.mode === "task" ? "task" : "idea";
    captureTags = Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === "string") : [];
  } catch {
    // 坏 JSON:当没有修饰。
  }
}
function resetMods(): void {
  captureMode = "idea";
  captureTags = [];
  saveMods();
  renderMods();
}
function chipX(title: string, onClick: () => void): HTMLSpanElement {
  const x = document.createElement("span");
  x.className = "x";
  x.textContent = "✕"; // 909 E14:同上
  x.title = title;
  x.addEventListener("click", onClick);
  return x;
}
function renderMods(): void {
  modsBar.replaceChildren();
  if (captureMode === "task") {
    const chip = document.createElement("span");
    chip.className = "cap-chip mode";
    const label = document.createElement("span");
    label.textContent = t("capture.kindTask");
    chip.append(
      label,
      chipX(t("capture.chipBackToIdea"), () => {
        captureMode = "idea";
        saveMods();
        renderMods();
        void fitWindow();
        input.focus();
      }),
    );
    modsBar.appendChild(chip);
  }
  for (const tagName of captureTags) {
    const chip = document.createElement("span");
    chip.className = "cap-chip";
    const label = document.createElement("span");
    label.textContent = "#" + tagName;
    chip.append(
      label,
      chipX(t("capture.chipRemoveTag"), () => {
        captureTags = captureTags.filter((g) => g !== tagName);
        saveMods();
        renderMods();
        void fitWindow();
        input.focus();
      }),
    );
    modsBar.appendChild(chip);
  }
}

// 空间选择器(方案 B:切壳侧前台空间 → 广播 space-foreground → 本窗 targetSpace 更新、
// notebook 连带切)。徽章点击 + /space 命令共用这一个入口;单空间无从切,不开。
let spacePickerOpen = false;
async function openSpacePicker(): Promise<void> {
  if (spacePickerOpen) {
    closeSpacePicker();
    return;
  }
  const alive = (await listSpaces()).filter((s) => s.alive);
  if (alive.length < 2) return;
  spacesPanel.replaceChildren();
  for (const s of alive) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "space-pick-row";
    const dot = document.createElement("span");
    dot.className = `sync-dot ${dotClass(s.status)}`;
    const name = document.createElement("span");
    name.textContent = spaceLabel(s);
    row.append(dot, name);
    if (s.id === targetSpace) {
      const cur = document.createElement("span");
      cur.className = "cur";
      cur.textContent = "✓";
      row.append(cur);
    }
    row.addEventListener("click", () => {
      closeSpacePicker();
      void pickSpace(s.id);
    });
    spacesPanel.appendChild(row);
  }
  spacesPanel.hidden = false;
  spacePickerOpen = true;
  void fitWindow();
  input.focus();
}
function closeSpacePicker(): void {
  spacesPanel.hidden = true;
  spacesPanel.replaceChildren();
  spacePickerOpen = false;
  void fitWindow();
  input.focus();
}
async function pickSpace(id: string): Promise<void> {
  // 只切壳侧前台空间;本窗 targetSpace 由随后的 space-foreground 广播更新(见 initSpaceTag)。
  try {
    await rawInvoke("set_foreground_space", { spaceId: id });
  } catch (e) {
    console.error("set_foreground_space:", e);
  }
}
spaceTag.addEventListener("click", () => void openSpacePicker());

// ---- /tag 的候选:落点空间里已有的标签(902 E5)----
// 此前 `/tag 家` 回车直接记下「家」,已有「家里」也不提 —— 存的时候后端只认**完全同名**(不分大小写)的那枚,
// 差一个字就新建。⇒ 打到 `/tag 词` 时把名字里含这个词的已有标签列在命令那一行下面,↓ + 回车 / 点选就用那一枚;
// 不选直接回车照旧(完全同名的那枚存的时候照旧被后端复用,不会重名)。
// 名单按落点空间取:开窗(获得焦点)、落点空间变了各取一次;取回来时面板开着就重画。
let knownTags: string[] = [];
let knownTagsSeq = 0;
function refreshKnownTags(): void {
  const seq = ++knownTagsSeq;
  void invokeInSpace<{ title: string }[]>(targetSpace, "list_topics").then(
    (list) => {
      if (seq !== knownTagsSeq) return; // 有更晚的一趟(空间又变了):旧响应不落
      knownTags = [...new Set(list.map((x) => x.title))];
      cmd.refresh();
      void fitWindow();
    },
    (e: unknown) => {
      if (seq !== knownTagsSeq) return;
      knownTags = []; // 取不到就不列候选(/tag 照旧能用);别拿上一个空间的名单充数
      console.error("list_topics:", e);
    },
  );
}
/** 名字里含 `arg` 的已有标签(不分大小写;已挂在这一条上的不列):以它开头的排前面,其余按名字。 */
function tagOptions(arg: string): string[] {
  const q = arg.toLowerCase();
  const taken = new Set(captureTags.map((g) => g.toLowerCase()));
  return knownTags
    .filter((name) => name.toLowerCase().includes(q) && !taken.has(name.toLowerCase()))
    .sort((a, b) => {
      const pa = a.toLowerCase().startsWith(q) ? 0 : 1;
      const pb = b.toLowerCase().startsWith(q) ? 0 : 1;
      return pa - pb || a.localeCompare(b);
    });
}

const cmd = createCaptureCommands({
  input,
  panel: cmdPanel,
  commands: [
    {
      id: "space",
      label: t("capture.cmdSpaceLabel"),
      hint: t("capture.cmdSpaceHint"),
      takesArg: false,
      enabled: () => Object.keys(targetNames).length >= 2,
    },
    { id: "task", label: t("capture.cmdTaskLabel"), hint: t("capture.cmdTaskHint"), takesArg: false },
    {
      id: "tag",
      label: t("capture.cmdTagLabel"),
      hint: t("capture.cmdTagHint"),
      takesArg: true,
      argOptions: tagOptions,
    },
  ],
  onExec: (id, arg) => {
    if (id === "space") {
      void openSpacePicker();
    } else if (id === "task") {
      captureMode = "task";
      saveMods();
      renderMods();
    } else if (id === "tag") {
      const name = arg.trim();
      if (name && !captureTags.includes(name)) captureTags.push(name);
      saveMods();
      renderMods();
    }
    persistCaptureText();
    void fitWindow();
  },
});

// The slip is a fixed 560px-wide floating window, but its HEIGHT grows with content so
// multi-line text + a pasted-image preview strip aren't crammed into one short box. The
// textarea auto-grows to its content (down to a one-line floor), the slip wraps it + the
// strip + the error line, and the window is sized to the slip — clamped so a huge paste /
// long text can't fill the screen (past the cap the textarea scrolls inside).
const WIN_W = 560;
const MIN_H = 110; // floor; one comfortable line is naturally ~114, so it rarely clamps
const MAX_H = 460;
const BODY_PAD_V = 16 + 26; // body padding: top + bottom (see index.html)

// Grow the textarea to fit its text (CSS min-height keeps a comfortable single-line box).
function autoGrowInput(): void {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}

/** 上一次摆的窗宽(逻辑 px)。null = 还没摆过(窗按 tauri.conf 的 center 出生,那一次不挪)。 */
let lastWinW: number | null = null;
/** 换字号档时窗宽变了:左右各让一半,窗口中线不动(否则宽度只往右长,纸片偏到一边)。 */
async function keepCenter(oldW: number, newW: number): Promise<void> {
  const pos = await appWindow.outerPosition();
  const sf = await appWindow.scaleFactor();
  await appWindow.setPosition(new PhysicalPosition(Math.round(pos.x - ((newW - oldW) / 2) * sf), pos.y));
}

async function fitWindow(): Promise<void> {
  // 按键说明条(621):正文一有字就让位 —— 它此前是 placeholder 的后半截,placeholder 本来
  // 就这么消失。⭐ 切显隐必须在量高之前:它是 slip 高度的一部分(实测这条占 34px),量完再切
  // 就是差一条说明条的窗。
  // ⛔ 别把这句散到每个改文字的地方去:改 input.value 的四条路(打字 / 草稿回填 / 记下清空 /
  // dismiss)本来就各自调 fitWindow,挂在这儿是唯一一处对得齐的地方。
  keyHints.hidden = input.value !== "";
  autoGrowInput();
  const maxSlip = MAX_H - BODY_PAD_V;
  if (slip.offsetHeight > maxSlip) {
    // Capped: shrink the textarea so the whole slip fits MAX_H, and let it scroll inside.
    const others = slip.offsetHeight - input.offsetHeight; // strip + error line
    input.style.height = `${Math.max(0, maxSlip - others)}px`;
    input.style.overflowY = "auto";
  } else {
    input.style.overflowY = "hidden";
  }
  const h = Math.max(MIN_H, Math.min(MAX_H, slip.offsetHeight + BODY_PAD_V));
  // 909 E2:界面字号跟主窗(zoom-follow.ts)⇒ 上面量的都是 CSS px,窗口要按同一倍数摆(否则 150% 时纸片被窗口裁掉一截)。
  const z = followedZoom();
  const w = Math.round(WIN_W * z);
  try {
    const prevW = lastWinW;
    lastWinW = w; // 先记后挪:fitWindow 常被连着叫好几次(不等上一次),别让两次都按同一个旧宽各挪一回
    if (prevW !== null && prevW !== w) await keepCenter(prevW, w);
    await appWindow.setSize(new LogicalSize(w, Math.round(h * z)));
  } catch {
    // setSize needs core:window:allow-set-size + an app restart to take effect; until then
    // the window keeps its fixed height (content scrolls) rather than crashing.
  }
}

// Images pasted while composing, held in memory until save — the shared pendingImages
// controller (item-images.ts, 同灵感/看板的新建输入框). Capture creates the item (and its
// id) only on Enter, so the images ride along and get attached right after capture_note
// returns the new id. onChange re-fits the window as previews come and go.
// 点预览看大图:606 起遮罩是**独立的一只全屏透明窗**(lightbox.ts),浮窗自己一个字节不动
// (605 那版把当前窗切全屏、138 那版把当前窗撑成图的尺寸,两条都被用户否掉了)。这里只剩
// 「换一句 alt」;⚠ 交给它的是 **blob** 不是 object URL —— 那玩意跨不了窗。
const pend = pendingImages({
  // A stale save-error shouldn't linger once the previews change (matches the old paste
  // handler); the failure message from attachBatch is set AFTER it resolves, so it survives.
  onChange: () => {
    errLine.textContent = "";
    void fitWindow();
  },
  openPreview: (blob) => void openLightboxBlob(blob, t("capture.preview")),
  // 断电恢复(198 桌面侧):暂存图落 IndexedDB,重开回填。捕获浮窗不分空间(落点在按
  // 回车那刻定),文字草稿见下方 CAPTURE_DRAFT_KEY。
  persistKey: "zhujian.capture-images",
});
imagesBar.replaceChildren(pend.root);
pend.wire(input);

// compose 文字草稿断电恢复:输入即写 localStorage、记下/dismiss 清、启动回填(见 compose-draft.ts)。
// 捕获浮窗落点在回车那刻才定,草稿不分空间(space 恒 null)。程序改值处(记下清空、dismiss)
// 显式补调 persistCaptureText——input.value 赋值不触发 input 事件,不补调就与磁盘脱节。
const CAPTURE_DRAFT_KEY = "zhujian.capture-draft";
function persistCaptureText(): void {
  saveTextDraft(CAPTURE_DRAFT_KEY, { text: input.value, space: null });
}

// Grow/shrink the window as the text wraps to more / fewer lines; persist the draft live.
input.addEventListener("input", () => {
  persistCaptureText();
  cmd.refresh(); // 首行以 / 起且有匹配时亮命令面板(非承诺式,见 capture-commands)
  void fitWindow();
});

// 启动回填:上次没记下的文字 + 暂存图(意外断电 / 杀进程后重开还在)。文字同步灌回、
// 量窗;图走 IndexedDB 异步回填(填好经 onChange 再量一次窗)。
loadMods();
renderMods(); // 上次没记下的模式/标签 chip(意外断电 / 杀进程后重开还在)
const captureDraft = loadTextDraft(CAPTURE_DRAFT_KEY);
if (captureDraft && captureDraft.text) input.value = captureDraft.text;
void fitWindow();
void pend.restore();

// 无合成器的桌面(418):本窗那圈透明底在没有合成器的桌面上是一块黑(为什么见壳里的
// wm_composited)。问壳一次,顺手把结论回写 localStorage —— 下次启动 index.html 头里那段
// 在首帧之前就用得上,不必再等这一趟往返。Win/mac 恒 true,那两端这里恒是空操作。
void (async () => {
  try {
    const composited = await rawInvoke<boolean>("wm_composited");
    if (composited) {
      delete document.documentElement.dataset.wm;
      localStorage.removeItem("zhujian.wm");
    } else {
      document.documentElement.dataset.wm = "flat";
      localStorage.setItem("zhujian.wm", "flat");
    }
  } catch {
    // 壳没答上来(理论上到不了:这是个不会失败的纯读命令)——保持首帧那一刻的样子,
    // 别凭猜改外观,也别把上次的结论抹掉。
  }
})();

// 明暗三档(250):首帧定色已由 index.html 头里的内联脚本做掉,这里接上「自动」档跟随
// 系统变化 + 主窗改档时的跨窗广播(捕获窗自己没有开关,只跟)。
initTheme();

// 多语言(358):壳层静态文案(placeholder / title)按 data-i18n 覆写,并挂
// 「主窗改档 → 本窗 reload」(捕获窗自己没有语言开关,只跟)。
initLang();
applyStaticI18n();
// 托盘菜单由壳画、字归字典(Rust 侧不翻)⇒ 由本窗交过去(三只窗开机都会载入,交一次就够);改语言时本窗重载,自然再交一次。
void rawInvoke("set_tray_words", {
  words: { capture: t("shell.trayCapture"), notebook: t("shell.trayNotebook"), quit: t("shell.trayQuit") },
  zh: currentLang() === "zh", // mac 屏幕顶上那条菜单也跟着换
});

// 界面字号(909 E2):跟主窗同一档(捕获窗自己没有字号开关,只跟);落下去之后按新倍数重新量窗。
followZoom(() => void fitWindow());

// 505:浮窗上的右键同样归应用管 —— 纸条背景 / 徽章 / 提示行右键不再弹浏览器菜单
// (这里那个「刷新」重载的是捕获窗本身,正在打的草稿看着就没了)。⭐ 正文那个 textarea
// 在让位名单里 ⇒ **粘贴照常**,而「凡是能输入条目正文的地方都能 Ctrl+V 配图」那条
// 规则正靠它。
armAppContextMenu();
armImeGuard();
armLinuxUndo();

// Capture-first: Enter saves, Shift+Enter is a newline, Esc hides but KEEPS the draft.
// in-flight 闸(ui-audit P0 #2):capture_note 往返窗口里第二记 Enter 会用同一内容再建
// 一条重复灵感——保存中直接让位(同编辑态的 saving 闸)。
let capSaving = false;
input.addEventListener("keydown", async (e) => {
  // 斜杠命令面板开着时先吃键(↑↓ 选、Enter/Tab 执行、Esc 关面板)——绝不让 Enter 直接
  // 保存、Esc 直接收窗。面板没开返回 false,照旧走下面的保存/收窗。
  if (cmd.handleKey(e)) {
    void fitWindow(); // Esc 关面板 / 执行后正文变短 → 缩回窗口
    return;
  }
  // 空间选择器开着时 Esc 只关它(不收窗)。
  if (e.key === "Escape" && spacePickerOpen) {
    e.preventDefault();
    closeSpacePicker();
    return;
  }
  // While a preview lightbox is open it owns Esc (close it, don't dismiss/save the capture).
  if (document.querySelector(".img-lightbox")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    // Esc 收窗**保稿**:文字与暂存图原样留着,下次 Ctrl+Alt+N 唤起接着写——半打的
    // 念头不因随手一按而丢(「数据永不丢」的体感延伸)。清空只发生在存完(dismiss);
    // 真不要这段草稿,删掉字再关就是。错误行不属于稿,过时了,收窗顺手清。
    errLine.textContent = "";
    await appWindow.hide();
    return;
  }
  // 待办项上的裸回车归后面那条 wireChecklistInput 续下一项(157 G4 / P6);本条挂在它之前,只能先问。
  if (enterContinuesChecklist(input, e)) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (capSaving) return;
    capSaving = true;
    try {
      await pend.ready(); // 刚开机、上次没记下的图还在往回读:等它回来,跟着这一条走
      // 空的待办项提交前摘掉(901);摘完为空就是下面那条「没东西可存」的老路。
      const content = dropEmptyChecklistLines(input.value).trim();
      // Nothing to save (no text AND no image) → just close.
      if (content.length === 0 && pend.count() === 0) {
        await dismiss();
        return;
      }

      // 落库目标 = 按下回车这一刻看到的空间(§16.2 提案 B):锁进 invoke 注入层,
      // 本次保存(建条目 + attachBatch 附图)全程用它——期间 notebook 并发切空间,
      // capture_note 会被后端「目标已变」响亮拒(草稿保留);已建成再切,附图仍
      // 注入同一空间,绝不把图挂进别的空间。
      mirrorSpace(targetSpace);

      // 「按下回车那刻」冻结图批(codex 三审 M):IPC 等待期间新粘贴的图属于下一条,
      // 不结算进这条。Create the note first to get its id. On failure put the batch back
      // and keep the text so the user can retry (don't pretend it saved).
      // 冻结本次形态(与图批同理):IPC 等待期间改模式/标签属于下一条,不算进这条。
      const mode = captureMode;
      const tags = captureTags.slice();
      const batch = pend.takeBatch();
      let id: string;
      try {
        // /task 走 create_task(存看板),否则 capture_note(存灵感);两者都带前台空间守卫,
        // 保存往返里空间切走会响亮拒(草稿保留)。
        id =
          mode === "task"
            ? await invoke<string>("create_task", {
                title: content,
                dueOn: null,
                priority: null,
                topicId: null,
              })
            : await invoke<string>("capture_note", { content });
      } catch (err) {
        pend.putBack(batch);
        errLine.textContent = errText(err);
        void fitWindow();
        return;
      }
      // The note is now saved — clear the text so a re-Enter can't create a duplicate.
      input.value = "";
      persistCaptureText(); // 落库成功即清磁盘草稿(空文字 → 清键;剩下的暂存图属下一条,自留)
      resetMods(); // 模式/标签随本条结算,下一条从想法起(chip 清空)

      // 挂标签:**一个标签名 = 一条命令**(387 可优化项第①条)。后端按标题在**同一事务**里
      // 复用同名 / 缺则新建 / 挂链,前端不再自己走「先 create_topic 拿 id、再挂链」那两步——
      // 那两步之间断掉(第二步失败、进程没了)会留下一枚谁也没挂上的空标签,而这里一次可能挂
      // 好几个,失败面比看板那处还大。任务走 add_task_topic_by_title、想法走 file_note_to_topic
      // 的 newTitle 分支(两条都自带「同名复用」)。失败不假装成功、也不吞图批——记一句提示,
      // 继续附图。
      let tagErr = "";
      if (tags.length > 0) {
        try {
          for (const title of tags) {
            if (mode === "task") await invoke("add_task_topic_by_title", { id, title });
            else await invoke("file_note_to_topic", { id, topicId: null, newTitle: title });
          }
        } catch (err) {
          tagErr = errDetail(err);
        }
      }

      // Attach the frozen batch to the new note. A failed attach is surfaced (fail-fast, not
      // swallowed): the note is already saved, so keep the window open with a note that the
      // image didn't stick — the user can re-paste it on the idea card.
      const kind = mode === "task" ? t("capture.kindTask") : t("capture.kindIdea");
      const { failed, why } = await pend.attachBatch(id, batch);
      if (failed > 0) {
        errLine.textContent = t("capture.savedImagesFailed", {
          kind,
          failed,
          // ⛔ why 说得准就替掉 REPASTE_HINT(538,同 board/inbox 的判据)。
          hint: why || REPASTE_HINT,
          tagWarn: tagErr ? t("capture.tagWarnSuffix", { err: tagErr }) : "",
        });
        void fitWindow();
        return; // stay open so the message is seen; text already cleared (no duplicate)
      }
      if (tagErr) {
        errLine.textContent = t("capture.savedTagsFailed", { kind, err: tagErr });
        void fitWindow();
        return; // 留窗让提示被看到;正文已清,不会重复
      }
      // 告诉主窗「刚记下一条」(157 G3,W1 走查 WD-10):主窗就地重查、出新卡并给一句回执 ——
      // 此前它要等下次回窗(focus)才刷,浮窗这边又一收了之,记没记下没人交代。浮窗自己仍是一记即收(capture-first)。
      void emitTo("notebook", "captured", { kind: mode === "task" ? "task" : "idea" });
      if (pend.count() > 0) {
        // 保存等待期间又粘了图:它们属于下一条,不许被 dismiss 的 clear 连坐(codex
        // 四审 H)——留窗接着写,正文已清、图在预览区。
        errLine.textContent = "";
        void fitWindow();
        return;
      }
      await dismiss();
    } finally {
      capSaving = false;
    }
  }
});

// Shift+Enter 续待办项 / Ctrl+L 起一条 / Tab 缩进(562,600 添 Tab)。
// ⛔ **必须挂在上面那条 keydown 之后**(600,原本在文件开头):`preventDefault()` 拦不住
// 同一元素上的其它监听 —— 斜杠命令面板开着时 Tab 是「执行选中的命令」,先挂的先跑、这边
// 认 `defaultPrevented` 让位;挪回开头就变成「缩进与执行命令同时发生」。⚠ 另四个入口的
// 竞争者都是**文档级**监听(元素级天然先跑),只有这个框上挂着第二条元素级的。
wireChecklistInput(input);

async function dismiss(): Promise<void> {
  input.value = "";
  errLine.textContent = "";
  clearTextDraft(CAPTURE_DRAFT_KEY); // 稿了结:清磁盘(pend.clear() 自会清图存)
  pend.clear();
  resetMods(); // 修饰(模式/标签)随稿了结一并清
  await appWindow.hide();
}

// Re-focus the field every time the window is shown again, and re-fit (a fresh blank capture
// snaps back to the compact MIN_H after a previous tall session).
appWindow.onFocusChanged(({ payload: focused }) => {
  if (focused) {
    input.focus();
    // 顺带刷新空间名字表:新建第二个空间不一定伴随前台切换事件,唤起浮窗这一刻
    // 对齐(徽章该出现就出现、改名不腐)。
    void refreshSpaceNames();
    refreshKnownTags(); // /tag 的候选名单(别的窗里可能刚建 / 改名 / 删了标签)
    // 热键冲突也复查:去设置改好键后壳已清空冲突,这次唤起提示条自然消失。
    void refreshHotkeyBar();
    void fitWindow();
  }
});
