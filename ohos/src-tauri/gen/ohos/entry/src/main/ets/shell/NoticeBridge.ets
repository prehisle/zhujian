import common from '@ohos.app.ability.common';
import wantAgent from '@ohos.app.ability.wantAgent';
import web_webview from '@ohos.web.webview';
import notificationManager from '@ohos.notificationManager';
import hilog from '@ohos.hilog';
import { BusinessError } from '@kit.BasicServicesKit';

const DOMAIN = 0x0301;
const TAG = 'ZHUJIAN';

/** 送回页面的那一枚结果。⚠ 形与 `ohos/src/platform.ts` 的 `NoticeOutcome` 逐字对应,改一边就改另一边。 */
interface NoticeOutcome {
  id: number;
  ok: boolean;
  value?: boolean;
  code?: number;
  message?: string;
}

/**
 * 页面 → ArkTS 的第五座桥:系统通知(#114,截止提醒用)。挂成页面里的 `window.__zhujianNotice`。
 *
 * **形**同外链那座(`OpenerBridge`):页面发号、发令,成败经 `runJavaScript` 回推到
 * `window.__zhujianNoticeDone({ id, … })`。
 *
 * 「开着才响」与安卓一致(`android/src/reminder.ts` 头注):到点由页面自己发一条,⛔ 不用后台代理提醒
 * (那要另向华为申请权限,也不是用户要的那一档)。
 */
export class NoticeBridge {
  /** 点通知时带回来的记号(`EntryAbility.onNewWant` 认它)。 */
  static readonly TAP: string = 'zhujianNotice';

  private ctx: common.UIAbilityContext;
  private ctrl: web_webview.WebviewController;

  constructor(ctx: common.UIAbilityContext, ctrl: web_webview.WebviewController) {
    this.ctx = ctx;
    this.ctrl = ctrl;
  }

  /** 现在许不许发。只问,不弹框。 */
  allowed(id: number): void {
    this.run(id, () => notificationManager.isNotificationEnabled());
  }

  /** 还没问过就弹系统那道框。许了答 true;不许是以错误码回来的,认它归页面那半。 */
  ask(id: number): void {
    this.run(id, async () => {
      await notificationManager.requestEnableNotification(this.ctx);
      return true;
    });
  }

  /** 发一条。号恒是 1:新的顶掉旧的,通知栏里至多躺着一条。 */
  show(id: number, title: string, body: string): void {
    this.run(id, async () => {
      const params: Record<string, Object> = {};
      params[NoticeBridge.TAP] = true;
      const open = await wantAgent.getWantAgent({
        wants: [{ bundleName: this.ctx.abilityInfo.bundleName, abilityName: this.ctx.abilityInfo.name, parameters: params }],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: 0,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG],
      });
      await notificationManager.publish({
        id: 1,
        notificationSlotType: notificationManager.SlotType.SERVICE_INFORMATION,
        content: {
          notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
          normal: { title: title, text: body },
        },
        wantAgent: open,
      });
      return true;
    });
  }

  private run(id: number, start: () => Promise<boolean>): void {
    // ⛔ 系统接口参数不对时是同步抛,不是 reject ⇒ 两样都接住:每条路都得回一句,不然页面那半干等(同 `OpenerBridge`)。
    let work: Promise<boolean>;
    try {
      work = start();
    } catch (e) {
      this.fail(id, e as BusinessError);
      return;
    }
    work
      .then((value: boolean) => {
        const out: NoticeOutcome = { id: id, ok: true, value: value };
        this.deliver(out);
      })
      .catch((e: BusinessError) => this.fail(id, e));
  }

  private fail(id: number, e: BusinessError): void {
    hilog.info(DOMAIN, TAG, 'notice: #%{public}d err code=%{public}d msg=%{public}s', id, e.code, e.message);
    const out: NoticeOutcome = { id: id, ok: false, code: e.code, message: e.message };
    this.deliver(out);
  }

  private deliver(out: NoticeOutcome): void {
    this.ctrl.runJavaScript(`window.__zhujianNoticeDone(${JSON.stringify(out)})`)
      .catch((e: BusinessError) => {
        hilog.error(DOMAIN, TAG, 'notice: deliver failed code=%{public}d msg=%{public}s', e.code, e.message);
      });
  }
}
