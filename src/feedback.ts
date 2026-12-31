// 反馈(#154):侧栏那枚「反馈」与认不出的出错提示后面那枚「去反馈」,开的都是这一只浮层。
// 发什么、怎么发、问回信在 shared/feedback.ts;「刚才做过什么」在 shared/trail.ts。
//
// 写到一半关掉:字、图、勾都留着,再打开接着写;发成了才清。
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { askReplies, gatherScene, markSeen, MAX_PICS, MAX_TEXT, newId, NotSent, sendFeedback, sentList, shrink, unread, watchReplies, WECHAT } from "../shared/feedback";
import { storedPalette } from "../shared/palettes";
import { copyButton } from "./clipboard";
import { btn, elText as el, holdKeyboard, type KeyboardHold } from "./dom";
import { errDetail, errText, onTell } from "./err";
import { closeHistoryDialog } from "./history-panel";
import { currentLang, t } from "./i18n";
import { invoke } from "./ipc";
import { pasteImage } from "./item-images";
import { MOD, modDown } from "./keys";
import { currentSpaceId } from "./space";
import { closeSettingsPanel } from "./settings";
import { closeSyncPanel, DEFAULT_SYNC_URL, OFFICIAL_SERVERS } from "./sync";
import { toastAction, toastError, toastGo } from "./toast";
import { currentZoomPercent } from "./zoom";
import "./feedback.css";

/** 收信的口与同步服务器同一个域名(deploy.md)。 */
const BASE = DEFAULT_SYNC_URL.replace(/^ws/, "http");
/** 手机那份的出处是 android/index.html 那个 input 的 value;改地址两处一起改,外加政策页那几处。 */
const MAIL = "3069848@qq.com";

/** `pics` = 要发出去的那一份(缩小过的 JPEG,base64);框里摆的也是它。 */
let draft: { id: string; text: string; pics: string[]; scene: boolean } = fresh();
let overlay: HTMLElement | null = null;
let hold: KeyboardHold | null = null;
let sending = false;
/** 动草稿的事排成一队,一件接一件:加图、发送。图还在缩就点了「发送」,缩完一起走;发着时才到的图,发完再摆出来 —— 不漏,也不会没摆出来就发走。 */
let queue: Promise<void> = Promise.resolve();
/** 开着的那只框怎么重画、怎么说话。队里的事比一只框活得久(写到一半关掉、又开一只),完事了往**这会儿开着的**那只上画。 */
let box: { form: () => void; pics: () => void; list: (note?: string) => void; tell: (cls: "ok" | "err", words: string) => void } | null = null;

function fresh(): typeof draft {
  return { id: newId(), text: "", pics: [], scene: true };
}

export function initFeedback(): void {
  const entry = document.getElementById("feedback-entry");
  if (!entry) throw new Error("侧栏缺 #feedback-entry(notebook.html 漂移?)");
  entry.addEventListener("click", () => openFeedback());
  onTell(openFeedback);
  paintEntry();
  watchReplies(BASE, gotReply);
}

/** 有新回信:框开着就添进去;没开就在入口上写一笔、右下角说一声。 */
function gotReply(): void {
  if (box) return box.list();
  paintEntry();
  toastGo(t("feedback.gotReply"), t("feedback.see"), openFeedback);
}

/** 有没看过的回信,入口后面写着「回信」。 */
function paintEntry(): void {
  document.getElementById("feedback-word")!.hidden = !unread();
}

/** 留言框、拖动那几处的 Esc 挂在 document 的捕获相上:不赶在它们前头接,按一下关掉的是底下那只。 */
function onEsc(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  close();
}

function close(): void {
  window.removeEventListener("keydown", onEsc, true);
  hold?.release();
  hold = null;
  overlay?.remove();
  overlay = null;
  box = null;
}

/** 框开着就写在框里,关了走右下角那条。 */
function tell(cls: "ok" | "err", words: string): void {
  if (box) box.tell(cls, words);
  else if (cls === "ok") toastAction(words);
  else toastError(words);
}

function addPic(blob: Blob): void {
  queue = queue.then(async () => {
    if (draft.pics.length >= MAX_PICS) return tell("err", t("feedback.picMax", { n: MAX_PICS }));
    try {
      draft.pics.push(await shrink(blob));
      box?.pics();
    } catch (e) {
      tell("err", t("feedback.picFailed", { error: errDetail(e) }));
    }
  });
}

function send(scene: Promise<string>): void {
  if (sending || draft.text.trim() === "") return;
  sending = true;
  box?.form();
  queue = queue.then(async () => {
    try {
      await sendFeedback(BASE, { id: draft.id, text: draft.text.trim(), scene: draft.scene ? await scene : "", pics: draft.pics });
      draft = fresh();
      tell("ok", t("feedback.sent"));
    } catch (e) {
      tell("err", !(e instanceof NotSent) ? errText(e) : e.busy ? t("feedback.busy") : t("feedback.offline"));
    } finally {
      sending = false;
      box?.form();
      box?.pics();
      box?.list();
    }
  });
}

export function openFeedback(): void {
  if (overlay) return;
  // 一次只开一层(W4 A9):「去反馈」「反馈」会从同步浮层、设置、改动历史里点出来。先收掉它们,焦点回到打开它们的那枚,关掉反馈框就落在那儿。
  // 写着字的那几层(留言、管理列、正在改的卡)不收:收了,没存上的字就没了。
  closeSyncPanel();
  closeSettingsPanel();
  closeHistoryDialog();
  const text = el("textarea", "fb-text");
  text.placeholder = t("feedback.placeholder");
  text.maxLength = MAX_TEXT;
  const file = el("input", "");
  file.type = "file";
  file.accept = "image/*";
  file.multiple = true;
  file.hidden = true;
  const shots = el("div", "fb-shots");
  const pics = el("div", "fb-pics");
  pics.append(shots, btn(t("feedback.addPic"), "hbtn", () => file.click()), el("span", "fb-hint", t("feedback.picHint", { mod: MOD })));

  // 现场在开框那一刻抄下来就不动了:摆给人看的与发出去的是同一份,在这框里点的几下也不混进去。
  const pre = el("pre", "", "…");
  const scene = getVersion()
    .then((version) => gatherScene({ version, space: currentSpaceId(), ui: `${currentLang()}, ${document.documentElement.dataset.theme} ${storedPalette()}, ${currentZoomPercent()}%`, official: OFFICIAL_SERVERS.map((s) => s.url), os: () => invoke<string>("os_version"), invoke }))
    .then((s) => (pre.textContent = s));
  const check = el("input", "");
  check.type = "checkbox";
  const label = el("label", "");
  label.append(check, t("feedback.scene"));
  const fold = el("details", "");
  fold.append(el("summary", "", t("feedback.sceneShow")), pre);
  const sceneBox = el("div", "fb-scene");
  sceneBox.append(label, el("p", "", t("feedback.sceneSub")), fold);

  const say = el("p", "", t("feedback.foot"));
  const go = el("button", "hbtn primary", t("feedback.send"));
  const foot = el("div", "fb-foot");
  foot.append(say, go);
  const list = el("div", "fb-list");

  const paintForm = (): void => {
    if (text.value !== draft.text) text.value = draft.text;
    text.readOnly = sending;
    pics.inert = sending;
    check.checked = draft.scene;
    go.disabled = sending || draft.text.trim() === "";
    go.textContent = sending ? t("feedback.sending") : t("feedback.send");
  };
  const paintPics = (): void => {
    shots.replaceChildren(
      ...draft.pics.map((p, i) => {
        const pic = el("div", "fb-pic");
        const img = el("img", "");
        img.src = `data:image/jpeg;base64,${p}`;
        img.alt = "";
        const x = btn("✕", "", () => {
          draft.pics.splice(i, 1);
          paintPics();
          text.focus();
        });
        x.setAttribute("aria-label", t("feedback.picRemove"));
        pic.append(img, x);
        return pic;
      }),
    );
  };
  const paintList = (note = ""): void => {
    const sent = sentList();
    list.hidden = sent.length === 0;
    list.replaceChildren(
      el("h3", "", t("feedback.listTitle")),
      ...sent.map((s) => {
        const row = el("div", "fb-item");
        const d = new Date(s.at);
        row.append(el("span", "fb-when", `${d.getMonth() + 1}-${d.getDate()}`), s.head, " ");
        if (s.reply) {
          const r = el("div", "fb-reply");
          if (!s.seen) r.dataset.new = "";
          r.append(el("b", "", t("feedback.reply")), s.reply.text);
          row.append(r);
        } else {
          row.append(el("span", "fb-wait", `· ${t("feedback.waiting")}`));
        }
        return row;
      }),
      ...(note ? [el("p", "fb-hint", note)] : []),
    );
    paintEntry();
  };
  /** 没看过的那条回信挪到眼前(它在表单底下,发过几条就在框外了),这才算看过。 */
  const showNew = (): void => {
    list.querySelector("[data-new]")?.scrollIntoView({ block: "nearest" });
    markSeen();
    paintEntry();
  };

  text.addEventListener("input", () => {
    draft.text = text.value;
    paintForm();
  });
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && modDown(e)) send(scene);
  });
  text.addEventListener("paste", (e) => pasteImage(e, addPic, (e2) => tell("err", t("feedback.picFailed", { error: errDetail(e2) }))));
  file.addEventListener("change", () => {
    for (const f of file.files ?? []) addPic(f);
    file.value = "";
  });
  check.addEventListener("change", () => (draft.scene = check.checked));
  go.addEventListener("click", () => {
    text.focus(); // 钮这就变灰,焦点留在它身上会掉到框外头去
    send(scene);
  });

  const mail = el("a", "about-link", MAIL);
  mail.href = `mailto:${MAIL}`;
  mail.title = t("feedback.mailTitle");
  mail.addEventListener("click", (e) => {
    e.preventDefault(); // 裸 href 会把 webview 自己导走 —— 交给系统(同关于页那几条链接)
    void openUrl(mail.href).catch((err) => tell("err", t("feedback.mailFailed", { error: errText(err) })));
  });
  const byMail = el("p", "fb-mail", t("feedback.mail"));
  byMail.append(mail, copyButton(MAIL, "hbtn"));
  const byWechat = el("p", "fb-wechat", t("feedback.wechat"));
  byWechat.append(el("b", "", WECHAT), copyButton(WECHAT, "hbtn"));
  byWechat.hidden = currentLang() !== "zh";

  const x = btn("✕", "fb-close", close);
  x.setAttribute("aria-label", t("feedback.close"));
  const head = el("div", "fb-head");
  head.append(el("h2", "fb-title", t("feedback.title")), x);
  const panel = el("div", "fb-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", t("feedback.title"));
  panel.append(head, el("p", "fb-sub", t("feedback.sub")), text, pics, file, sceneBox, foot, list, byMail, byWechat);
  overlay = el("div", "fb-overlay");
  overlay.append(panel);
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) close();
  });
  const tellHere = (cls: "ok" | "err", words: string): void => {
    say.className = cls;
    say.textContent = words;
  };
  // 正写着字时来的回信:添进去,不挪他的屏,也不算看过(入口上写着「回信」),下回打开再摆到眼前。
  const relist = (note?: string): void => {
    paintList(note);
    if (document.activeElement !== text || draft.text === "") showNew();
  };
  box = { form: paintForm, pics: paintPics, list: relist, tell: tellHere };
  paintForm();
  paintPics();
  paintList();
  document.body.append(overlay);
  hold = holdKeyboard(overlay, panel, { focus: text, preventScroll: true, onEscape: close }); // 下面 showNew 要自己滚
  window.addEventListener("keydown", onEsc, true);
  showNew();
  void askReplies(BASE).then((got) => got && gotReply(), () => box?.list(t("feedback.askFailed")));
}
