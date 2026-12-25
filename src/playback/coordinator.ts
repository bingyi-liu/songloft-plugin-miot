import type { ConfigManager } from '../config/manager';
import type { InterruptResult, MinaService } from '../service/service';
import type { PlaylistManager, PlaylistManagerMap } from '../player/manager';
import type { DeviceTargetRef } from '../types';
import { chatScope } from '../chat/types';
export interface InteractionToken {
  id: string;
  order: number;
  account: string;
  device: string;
  active: boolean;
  members: DeviceTargetRef[];
  manager?: PlaylistManager;
  position: number;
  revision: number;
  restore: boolean;
  restoring?: boolean;
  wasPaused?: boolean;
  isCurrent: () => boolean;
  onCancel?: () => void;
  releaseGuard?: () => void;
}
/** 交互只借用队列；所有新媒体操作都撤销恢复凭证。 */
export class PlaybackCoordinator {
  private sequence = 0;
  private tokens = new Set<InteractionToken>();
  private onDeviceControl?: (account: string, device: string) => void;
  private quickInterrupts = new Map<string, { at: number; promise: Promise<InterruptResult> }>();
  setOnDeviceControl(callback: (account: string, device: string) => void): void { this.onDeviceControl = callback; }
  sameScope(a: string, d: string, account: string, device: string): boolean {
    if (a === account && d === device)
      return true;
    const manager = this.players.get(a, d);
    return !!manager && manager === this.players.get(account, device);
  }
  constructor(private players: PlaylistManagerMap, private devices: MinaService, private config: ConfigManager) {
    devices.setOnControl((account, device) => { this.invalidate(account, device); this.onDeviceControl?.(account, device); });
  }
  /**
   * 语音快路径：拿到识别文本后立刻打断官方回答，不等规则匹配/AI 分析。
   * 后续 `prepare()` 会复用这次中断结果，避免重复发送停止指令。
   */
  quickInterrupt(account: string, device: string): Promise<InterruptResult> {
    const key = chatScope(account, device);
    // 快打断由本次语音请求发起，必须传 current 以跳过 MinaService 的 onControl 通知：
    // 否则会回调 VoiceDispatcher.invalidateDevice() 把当前版本立即作废，导致后续
    // handleMessage 因 current() === false 直接退出，表现为小爱被打断后什么都不播。
    const promise = this.devices.interruptAnswer(account, device, () => true);
    this.quickInterrupts.set(key, { at: Date.now(), promise });
    void promise.catch(error => songloft.log.warn('[ChatPlayback] quick interrupt failed: ' + String(error)));
    return promise;
  }

  private takeQuickInterrupt(account: string, device: string): Promise<InterruptResult> | undefined {
    const key = chatScope(account, device);
    const entry = this.quickInterrupts.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.at > 3000) {
      this.quickInterrupts.delete(key);
      return undefined;
    }
    this.quickInterrupts.delete(key);
    return entry.promise;
  }

  token(id: string, account: string, device: string): InteractionToken {
    this.invalidate(account, device);
    const token: InteractionToken = {
      id, order: ++this.sequence, account, device, active: true, members: [{ account_id: account, device_id: device }], position: 0, revision: 0, restore: false,
      isCurrent: () => token.active && (!token.manager || ((token.restoring || token.manager.getPlaybackRevision() === token.revision) && !token.manager.isExternalPlayback()))
    };
    this.tokens.add(token);
    return token;
  }
  invalidate(account?: string, device?: string): void {
    for (const token of [...this.tokens]) {
      if (account && !token.members.some(m => m.account_id === account && (!device || m.device_id === device)))
        continue;
      this.release(token);
      token.onCancel?.();
    }
  }
  async prepare(token: InteractionToken, onReserved?: () => void): Promise<void> {
    const group = await this.config.findDeviceGroup(token.account, token.device);
    if (!token.active)
      return;
    token.members = group?.members || token.members;
    for (const other of [...this.tokens]) {
      if (other !== token && other.members.some(m => token.members.some(n => chatScope(m.account_id, m.device_id) === chatScope(n.account_id, n.device_id)))) {
        if (other.order > token.order) {
          this.release(token);
          token.onCancel?.();
          return;
        }
        this.release(other);
        other.onCancel?.();
      }
    }
    const manager = this.players.get(token.account, token.device);
    if (manager?.isExternalPlayback())
      throw new Error('请先停止 DLNA 投放，再开始 AI 对话');
    token.manager = manager || undefined;
    token.position = manager?.getInteractionPosition?.() ?? manager?.getPosition() ?? 0;
    token.revision = manager?.getPlaybackRevision() || 0;
    token.restore = !!manager?.isPlaying();
    token.wasPaused = manager?.getStatus?.().state === 'paused';
    token.releaseGuard = manager?.setInteractionGuard(() => this.invalidate(token.account, token.device));
    manager?.cancelHourlyResume();
    if (manager?.reserveForVoiceInteraction)
      manager.reserveForVoiceInteraction();
    else if (token.restore)
      manager!.suspendForVoiceInteraction();
    token.revision = manager?.getPlaybackRevision() || 0;
    // The lease and group are now validated. Model work can overlap cloud stop
    // requests; speech still waits for prepare to resolve.
    onReserved?.();
    // 提问音箱由两轮打断直接停止，避免重复停止及等待其他成员后才接管。
    // 所有停止任务完成后才允许播报，分组恢复锚点仍由同一个凭证保护。
    const quickInterrupt = this.takeQuickInterrupt(token.account, token.device);
    await Promise.all([
      (async () => {
        let result = quickInterrupt ? await quickInterrupt : undefined;
        if (result?.status !== 'accepted' && token.isCurrent()) {
          // quick 被打断/取消/过旧时兜底补发；成功则不再重复发送停止指令。
          result = await this.devices.interruptAnswer(token.account, token.device, token.isCurrent);
        }
        if (token.isCurrent() && result?.status !== 'accepted')
          throw new Error('无法打断音箱原回答');
      })(),
      ...(token.restore ? token.members
        .filter(member => member.account_id !== token.account || member.device_id !== token.device)
        .map(async member => {
          const result = await this.devices.stopForInteraction(member.account_id, member.device_id, token.isCurrent);
          if (result !== 'stopped' && token.isCurrent())
            songloft.log.warn(`[ChatPlayback] task=${token.id} member_pause_failed`);
        }) : []),
    ]);
  }
  async finish(token: InteractionToken, restore: boolean): Promise<void> {
    if (!token.isCurrent()) {
      this.release(token);
      return;
    }
    const manager = token.manager;
    token.restoring = true;
    // 删除凭证前仍保留 isCurrent，恢复推送在排队及返回时都核对。
    try {
      if (manager && (token.restore || token.wasPaused)) {
        if (restore && token.restore) {
          const resumed = await manager.replayCurrent(token.position, token.isCurrent);
          if (!resumed && token.isCurrent()) {
            await manager.holdAfterInteraction(token.position);
            throw new Error('音乐恢复失败，请手动继续播放');
          }
        }
        else
          await manager.holdAfterInteraction(token.position);
      }
    }
    finally {
      this.release(token);
    }
  }
  release(token: InteractionToken): void {
    token.active = false;
    this.tokens.delete(token);
    token.releaseGuard?.();
    token.releaseGuard = undefined;
  }
  busyReason(): string { return this.tokens.size ? 'voice interaction active' : ''; }
  close(): void { this.invalidate(); this.quickInterrupts.clear(); }
}
