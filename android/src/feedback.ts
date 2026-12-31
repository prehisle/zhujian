// 反馈(#154):设置首页最上面那一行开的二级页 #set-feedback;认不出的出错提示后面那枚「去反馈」、「关于」与
// 移除设备那两句里的「反馈」,开的也是它。发什么、怎么发、问回信在 shared/feedback.ts,「刚才做过什么」在 shared/trail.ts。
// 桌面同一件事是 src/feedback.ts 那只浮层。
//
// 写到一半走开:字、图、勾都留着,回来接着写;发成了才清。
import { getVersion } from "@tauri-apps/api/app";
import { askReplies, gatherScene, markSeen, MAX_PICS, MAX_TEXT, newId, NotSent, sendFeedback, sentList, shrink, unread, watchReplies, WECHAT } from "../../shared/feedback";
import { storedPalette } from "../../shared/palettes";
import { getCurrentSpace } from "./api";
import { SYNC_DEFAULT_URL, SYNC_SERVERS } from "./channel";
import { errDetail, errText } from "./err";
import { currentLang, t } from "./i18n";
import { openPicker } from "./images";
import { invoke } from "./ipc";
import { writeClipboard } from "./platform";
import { currentTextSize } from "./textsize";
import { $, actionBar, esc, showBar, showError } from "./ui";

/** 收信的口与同步服务器同一个域名(deploy.md)。 */
const BASE = SYNC_DEFAULT_URL.replace(/^ws/, "http");

/** `pics` = 要发出去的那一份(缩小过的 JPEG,base64);屏上摆的也是它。 */
let draft: { id: string; text: string; pics: string[]; scene: boolean } = fresh();
let scene: Promise<string> = Promise.resolve("");
let sending = false;
/** 动草稿的事排成一队,一件接一件:加图、发送。图还在缩就点了「发送」,缩完一起走;发着时才到的图,发完再摆出来 —— 不漏,也不会没摆出来就发走。 */
let queue: Promise<void> = Promise.resolve();

function fresh(): typeof draft {
  return { id: newId(), text: "", pics: [], scene: true };
}

const textBox = (): HTMLTextAreaElement => $("fb-text") as HTMLTextAreaElement;

function paintForm(): void {
  const text = textBox();
  if (text.value !== draft.text) text.value = draft.text;
  text.readOnly = sending;
  ($("fb-scene") as HTMLInputElement).checked = draft.scene;
  const send = $("fb-send") as HTMLButtonElement;
  send.disabled = sending || draft.text.trim() === "";
  send.textContent = sending ? t("feedback.sending") : t("feedback.send");
  ($("fb-add") as HTMLButtonElement).disabled = sending;
}

function paintPics(): void {
  $("fb-pics").innerHTML = draft.pics
    .map((p, i) => `<div class="cthumb"><img class="in" src="data:image/jpeg;base64,${p}" alt=""><button type="button" class="cthumb-del" data-fb-del="${i}" aria-label="${esc(t("feedback.picRemove"))}">×</button></div>`)
    .join("");
}

function paintList(note = ""): void {
  const sent = sentList();
  $("fb-list").hidden = sent.length === 0;
  $("fb-list").innerHTML = `<h2>${esc(t("feedback.listTitle"))}</h2>${sent
    .map((s) => {
      const d = new Date(s.at);
      const tail = s.reply
        ? `<div class="fb-reply"${s.seen ? "" : " data-new"}><b>${esc(t("feedback.reply"))}</b>${esc(s.reply.text)}</div>`
        : `<span class="fb-wait">· ${esc(t("feedback.waiting"))}</span>`;
      return `<div class="fb-item"><span class="fb-when">${d.getMonth() + 1}-${d.getDate()}</span>${esc(s.head)} ${tail}</div>`;
    })
    .join("")}${note ? `<p class="fine">${esc(note)}</p>` : ""}`;
}

/** 没看过的那条回信挪到眼前(它在表单底下,不挪就在屏外),这才算看过。 */
function showNew(): void {
  $("fb-list").querySelector("[data-new]")?.scrollIntoView({ block: "nearest" });
  markSeen();
}

/** 设置首页那一行右边:有没看过的回信才写字。 */
export function feedbackSummary(): string {
  return unread() ? t("feedback.unread") : "";
}

/** 有新回信:人不在这一页就说一声;在就添进去 —— 正写着字的不挪他的屏,也不算看过,下回进来再摆到眼前。 */
function gotReply(): void {
  if ($("set-feedback").hidden) return actionBar(t("feedback.gotReply"), t("feedback.see"), openPage);
  paintList();
  if (document.activeElement !== textBox() || draft.text === "") showNew();
}

/** 进这一页那一刻跑(main 的 openPane)。 */
export function loadFeedback(): void {
  // 现场在进页那一刻抄下来就不动了:摆给人看的与发出去的是同一份,在这一页里点的几下也不混进去。
  $("fb-pre").textContent = "…";
  $("fb-pre").closest("details")!.open = false;
  const mine = (scene = getVersion().then((version) =>
    gatherScene({ version, space: getCurrentSpace(), ui: `${currentLang()}, ${document.documentElement.dataset.theme} ${storedPalette()}, ${currentTextSize()}%`, official: SYNC_SERVERS.map((s) => s.url), invoke }),
  ));
  void mine.then((s) => {
    if (scene === mine) $("fb-pre").textContent = s; // 走开又回来、上一趟才抄完的:摆的仍是这一趟的
  });
  paintForm();
  paintPics();
  paintList();
  showNew();
  void askReplies(BASE).then((got) => got && gotReply(), () => paintList(t("feedback.askFailed")));
}

function addPic(file: File): void {
  queue = queue.then(async () => {
    if (draft.pics.length >= MAX_PICS) return showError(t("feedback.picMax", { n: MAX_PICS }));
    try {
      draft.pics.push(await shrink(file));
      paintPics();
    } catch (e) {
      showError(t("feedback.picFailed", { error: errDetail(e) }));
    }
  });
}

function send(): void {
  if (sending || draft.text.trim() === "") return;
  sending = true;
  paintForm();
  const shown = scene; // 点「发送」这一刻摆着的那份:等图的工夫走开又回来,屏上会换成新抄的
  queue = queue.then(async () => {
    try {
      await sendFeedback(BASE, { id: draft.id, text: draft.text.trim(), scene: draft.scene ? await shown : "", pics: draft.pics });
      draft = fresh();
      paintPics();
      paintList();
      showBar(t("feedback.sent"), true);
    } catch (e) {
      showError(!(e instanceof NotSent) ? errText(e) : e.busy ? t("feedback.busy") : t("feedback.offline"));
    } finally {
      sending = false;
      paintForm();
    }
  });
}

/** 开这一页(住 main:它管面的开合与返回键)。 */
let openPage: () => void;

export function initFeedback(open: () => void): void {
  openPage = open;
  const text = textBox();
  text.maxLength = MAX_TEXT;
  text.addEventListener("input", () => {
    draft.text = text.value;
    paintForm();
  });
  $("fb-scene").addEventListener("change", (e) => (draft.scene = (e.target as HTMLInputElement).checked));
  // 原图直接交给 shrink:走 pickImages 要先按「压缩大图」重编码一遍再缩一遍,字更糊,也更慢。
  $("fb-add").addEventListener("click", () => {
    void openPicker((el) => (el.multiple = true)).then((files) => files.forEach(addPic));
  });
  $("fb-pics").addEventListener("click", (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>("[data-fb-del]")?.dataset.fbDel;
    if (i === undefined || sending) return;
    draft.pics.splice(Number(i), 1);
    paintPics();
  });
  $("fb-send").addEventListener("click", send);
  ($("wechat-id") as HTMLInputElement).value = WECHAT;
  $("fb-wechat").hidden = currentLang() !== "zh";
  $("wechat-copy").addEventListener("click", () => {
    writeClipboard(WECHAT).then(
      () => showBar(t("feedback.wechatCopied"), true),
      () => showError(t("feedback.copyFailed")),
    );
  });
  watchReplies(BASE, gotReply);
}
