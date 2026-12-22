import { getUserId } from './identity.ts';

/** 当前界面模式（简易 / 完整），读取设置时更新，用来给每条事件打标签 */
let uiMode: 'simple' | 'full' | null = null;

export function setTrackedMode(m: 'simple' | 'full'): void {
  uiMode = m;
}

export function trackedMode(): 'simple' | 'full' | null {
  return uiMode;
}

/** 记一次操作到后台「用户日志」；失败不影响页面 */
export function track(event: string, detail?: Record<string, unknown>): void {
  void fetch('/api/rooms/event', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event, userId: getUserId(), uiMode, detail }),
  }).catch(() => {});
}
