// src/item-images.ts 与 src/clipboard.ts(配图 / 复制)的文案分片。
import { defineMessages } from "./entry";

export const images = defineMessages({
  "itemImages.repasteHint": { zh: "(编辑这张卡片时可以再贴一次)", en: " (you can paste again in the card's edit mode)" },
  // 挂图失败时**说得准的那几句**(538,用户面 56)。⛔ 它们**替掉** repasteHint,不是并列:
  // 这三种拒法都是确定性的,同样的字节再贴一次还是同样被拒 ⇒ 叫用户「重新粘贴」是错的。
  "itemImages.failEmpty": { zh: "(图片是空的)", en: " (the image is empty)" },
  "itemImages.failTooBig": { zh: "(有 {mb} MB,最大只能 {max} MB)", en: " ({mb} MB is over the {max} MB limit)" },
  "itemImages.failBadType": { zh: "(不能加 {mime} 格式的,可以用 png / jpeg / webp / gif)", en: " ({mime} isn’t a supported format; only png / jpeg / webp / gif)" },
  "itemImages.copiedImage": { zh: "已复制图片", en: "Image copied" },
  "itemImages.pasteFail": { zh: "图没贴上", en: "Couldn't paste the image" },
  "itemImages.badge": { zh: "图{n}", en: "Image {n}" },
  // 909 E3:缩略框太窄(竖图)放不下全称时的角标。中文本来就短,与全称同句。
  "itemImages.badgeShort": { zh: "图{n}", en: "#{n}" },
  "itemImages.loading": { zh: "读取中…", en: "Loading image…" },
  "itemImages.loadFail": { zh: "图片没读出来", en: "Couldn't load the image" },
  "itemImages.close": { zh: "关闭(Esc)", en: "Close (Esc)" },
  "itemImages.prev": { zh: "上一张(←)", en: "Previous (←)" },
  "itemImages.next": { zh: "下一张(→)", en: "Next (→)" },
  "itemImages.counter": { zh: "图{n} · {i}/{total}", en: "Image {n} · {i}/{total}" },
  "itemImages.preview": { zh: "预览", en: "Preview" },
  "itemImages.deleteImage": { zh: "删掉这张图(保存时才真的删,会进回收站,还原后编号不变)", en: "Delete this image (takes effect when you save; it goes to the trash and can be restored to the same number)" },
  "itemImages.undoDelete": { zh: "保存时会删掉这张 · 点一下撤销", en: "Will be deleted when you save · click to undo" },
  "itemImages.deleteFailed": { zh: "图没删掉:{err}", en: "Couldn’t delete the image: {err}" },
  "itemImages.linkTitle": { zh: "{url}\n点击打开 · 右键复制链接", en: "{url}\nClick to open · right-click to copy the link" },
  "itemImages.copiedLink": { zh: "已复制链接", en: "Link copied" },
  "itemImages.clickZoom": { zh: "点击放大", en: "Click to enlarge" },
  "itemImages.removeImage": { zh: "去掉这张图", en: "Remove this image" },
  // 回收站里的「已删配图」一节(用户面 149,src/trash-images.ts)。
  "trashImages.title": { zh: "删掉的图片", en: "Deleted images" },
  "trashImages.row": { zh: "图{n} · 删于 {when}", en: "Image {n} · deleted {when}" },
  "trashImages.noText": { zh: "(没有文字)", en: "(no text)" },
  "trashImages.restore": { zh: "还原", en: "Restore" },
  "trashImages.deleteForever": { zh: "彻底删除", en: "Delete forever" },
  "trashImages.deleteForeverQ": { zh: "彻底删除这张图?删了就找不回来了", en: "Delete this image forever? This cannot be undone" },
  "trashImages.cancel": { zh: "取消", en: "Cancel" },
  "clipboard.copy": { zh: "复制", en: "Copy" },
  "clipboard.copied": { zh: "已复制", en: "Copied" },
  // 复制失败一律带原因(902 F3;此前六个键全是「复制失败」、调用点把系统给的原话丢了)。全句与手机 `cardpanel.copyLinkFailed` 同句。
  // `copyFailShort` 只给钮上 / 菜单行里闪字那种窄位置用,旁边恒另出一条全句的错误提示条(clipboard.ts::copyFailed)。
  "clipboard.copyFail": { zh: "没复制成:{err}", en: "Couldn't copy: {err}" },
  "clipboard.copyFailShort": { zh: "没复制成", en: "Couldn't copy" },
});
