// 键盘判据里唯一一条不能只看 `e.key` 的:Tab。
//
// 地面事实(602 在 Linux/WebKitGTK 上两支探针实测,读数在 progress-log 602 —— 一支经
// WebDriver、一支 xdotool/XTEST 真键盘,**两者同形** ⇒ 不是驱动合成的差异):按下
// **Shift+Tab** 时 WebKitGTK 把 `e.key` 报成 `"Unidentified"`,而 `code=Tab` /
// `keyCode=9` / `shiftKey` 全都在。裸 Tab(不带 Shift)那一端报得对 ⇒ 只有「带 Shift
// 的那一记」漏。
// ⇒ 判 `e.key === "Tab"` 的地方,在这一端**用户按下去真的没反应**:那是我们判得太窄,
//   ⛔ **不是**「这一端没有这个能力」—— 与 571 那格(Ctrl+Z:整个应用没有撤销能力,
//   故显式跳过并记诚实边界)**不同族**,别照那条判例读。
// ⛔ 也别把它当「Windows 无关」:同一份代码在两端跑,放宽只是让漏掉的那一端跟上,
//   `e.key === "Tab"` 成立的那一端一个字都没变。
//
// 判据 = 「`key` 或 `code` 任一个说这是 Tab」。⛔ 别精简成只看 `e.code`:合成事件与某些
// IME 路径上 `code` 是空串,而那时 `key` 才是对的。
//
// ⚠ **这条判据只此一份**,理由是它此前恰好是两份:`checklist-input.ts`(缩进 / 退回)与
//   `item-images.ts`(灯箱焦点陷阱)当初各写各的 `e.key === "Tab"`,而只有前者有 e2e 盯着
//   ⇒ 后者一直没人发现也漏 —— 396 那份读数里「焦点溜到背后的 `BUTTON.hk-btn`」正是它,
//   当时被记成了驱动差异(603 推翻)。
export function isTabKey(e: KeyboardEvent): boolean {
  return e.key === "Tab" || e.code === "Tab";
}

/** 输入法接走的按键(选字 / 上屏 / 取消组字)不是给我们的:在最外层截住,底下的处理器一只都收不到。每扇有输入框的窗
 *  一载入就接一次;⛔ 管回车 / Esc 的地方别再各写一句 `isComposing` —— 那样写漏过十来处,写了的在 Mac 上也不够。
 *  ⚠ 判据要两半:苹果的网页内核上屏那一记回车是**先** `compositionend`、**后** `keydown`,到手时 `isComposing` 已经是
 *  false,只剩 `keyCode === 229`(各家引擎给「输入法处理过的键」的同一个记号)。只看前一半 ⇒ Mac 上打着拼音按回车,
 *  半截字母当场存成一条(macOS 15 / 26 实录)。只拦、不取消(不 preventDefault):字照常上屏。
 *  ⛔ 别为了快捷键放过带 Cmd / Ctrl 的 229:没在组字时它们到手本来就是正常的键码(苹果自带的拼音、五笔、繁体拼音、日文都量过);
 *  是 229 的只有「打着字按 Cmd+回车」这种,那一下输入法刚把半截字母上了屏。 */
export function armImeGuard(): void {
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation();
    },
    true,
  );
}

/** Linux(WebKitGTK)/ mac(WKWebView)。⚠ 只许用在「这个系统的惯例 / 引擎缺的那一格」上,别拿它分功能。 */
export const IS_LINUX = navigator.userAgent.includes("Linux");
export const IS_MAC = navigator.userAgent.includes("Macintosh");

/** 主修饰键在屏上怎么写。判按键用下面的 `modDown`,⛔ 别自己写:只认 ctrl,mac 上写着 Cmd+B 按了没反应;
 *  两枚随便哪枚都认,又把 mac 自己的键抢走 —— Ctrl+Cmd+F 是全屏,Ctrl+F / Ctrl+B 是光标挪一格。 */
export const MOD = IS_MAC ? "Cmd" : "Ctrl";
export function modDown(e: KeyboardEvent | MouseEvent): boolean {
  return IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** 点过鼠标再用键盘,也看得见焦点在哪。WebKit(苹果电脑、Linux)判 `:focus-visible` 只问「上一次焦点是不是点出来的」:点过一下以后,
 *  脚本挪的焦点一律不算键盘来的 —— ⋯ 菜单里按 ↓ 看不出停在哪一项;按 ↓ 走卡片,列表一滚,指针底下那张就把选中抢回去
 *  (hotkey-menu.ts 规矩 ③ 靠这个判;Ubuntu 上 40 下只走到第 13 张)。⇒ 最近一次输入是键盘,就明说一声。
 *  Windows 的引擎本来就问「最近一次输入是不是键盘」,不装。认 `focusVisible` 的最低版本 = Safari 18.4,更老的照旧。 */
export function armKeyFocus(): void {
  if (!IS_LINUX && !IS_MAC) return;
  let byKey = false;
  document.addEventListener("keydown", () => (byKey = true), true);
  document.addEventListener("mousedown", () => (byKey = false), true);
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (opts?: FocusOptions): void {
    focus.call(this, byKey ? ({ ...opts, focusVisible: true } as FocusOptions) : opts);
  };
}

/** Linux 上打字的框里按 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 要有反应(#33)。WebKitGTK 存着撤销历史,只是没人把这几枚键接上去
 *  (tauri#16299;修法 wry#1912 还没并)⇒ 每扇有输入框的窗启动时接一次。⛔ 别去掉 Linux 那道判断:Windows / mac 的引擎
 *  自己接着,再接一遍就是按一下撤两步。走捕获相:浮层会把冒泡的键截住(dom.ts `holdKeyboard`)。 */
export function armLinuxUndo(): void {
  if (!IS_LINUX) return;
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      const cmd = k === "z" ? (e.shiftKey ? "redo" : "undo") : k === "y" && !e.shiftKey ? "redo" : null;
      const at = document.activeElement;
      if (cmd === null || !(at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement)) return;
      e.preventDefault();
      document.execCommand(cmd);
    },
    true,
  );
}
