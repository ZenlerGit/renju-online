import { useMemo, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';

export const inviteUrl = (roomId: string) => `${location.origin}/r/${roomId}`;
export const inviteText = (roomId: string) => `⚫⚪ 来下五子棋！房间号 ${roomId}\n👉 点开直接加入：${inviteUrl(roomId)}`;

const inWeChat = () => /MicroMessenger/i.test(navigator.userAgent);

/** 复制到剪贴板；不支持 clipboard API 的内置浏览器退回到 execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** 等待区的邀请卡：房间号放大显示，一键复制或打开分享弹窗 */
export function InviteCard({ roomId, autoStart, onShare }: { roomId: string; autoStart: boolean; onShare: () => void }) {
  const [note, setNote] = useState('');
  return (
    <div
      class="card stack"
      style={{
        margin: '14px 16px 0',
        padding: '14px',
        gap: '10px',
        alignItems: 'center',
        textAlign: 'center',
      }}
    >
      <span class="tiny muted">房间号</span>
      <span class="bold num" style={{ fontSize: '30px', letterSpacing: '6px', lineHeight: 1 }}>
        {roomId}
      </span>
      <div class="row" style={{ alignSelf: 'stretch', gap: '8px' }}>
        <button class="btn grow" onClick={async () => setNote((await copyText(roomId)) ? '房间号已复制' : `复制失败，房间号是 ${roomId}`)}>
          复制房间号
        </button>
        <button class="btn btn-primary grow" onClick={onShare}>
          分享 / 复制链接
        </button>
      </div>
      <span class="tiny muted">{note || (autoStart ? '把链接或房间号发给好友，好友进来就自动开局' : '把链接或房间号发给好友')}</span>
    </div>
  );
}

/** 分享弹窗：房间号、邀请链接、二维码、邀请文案，各自一键复制 */
export function InviteDialog({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const url = inviteUrl(roomId);
  const [note, setNote] = useState('链接可以粘贴到聊天软件，也可以让好友扫码');
  const qr = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(url);
    q.make();
    return q.createDataURL(6, 2); // 用图片：微信里可以长按识别
  }, [url]);
  const copy = async (text: string, done: string) => setNote((await copyText(text)) ? done : '复制失败，请长按上面的文字手动复制');

  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog" style={{ width: 'min(360px, 92vw)', textAlign: 'left', gap: '12px' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="邀请好友对弈">
        <div class="row" style={{ alignItems: 'flex-start' }}>
          <div class="stack grow" style={{ gap: '2px' }}>
            <span class="bold" style={{ fontSize: '17px' }}>
              邀请好友对弈
            </span>
            <span class="tiny muted">点链接或输入房间号就能加入</span>
          </div>
          <button class="icon-btn" aria-label="关闭" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {inWeChat() ? (
          <div
            class="small"
            style={{
              padding: '8px 10px',
              borderRadius: '10px',
              background: 'var(--ok-bg)',
              color: 'var(--ok)',
            }}
          >
            在微信里：点右上角 ··· 发送给朋友，对方点卡片直接进房间
          </div>
        ) : null}

        <div class="stack" style={{ gap: '6px' }}>
          <span class="tiny muted">房间号</span>
          <div class="row" style={{ gap: '8px' }}>
            <span
              class="input grow bold num"
              style={{
                display: 'flex',
                alignItems: 'center',
                fontSize: '18px',
                letterSpacing: '4px',
                userSelect: 'all',
              }}
            >
              {roomId}
            </span>
            <button class="btn btn-sm" style={{ height: '44px' }} onClick={() => copy(roomId, '房间号已复制')}>
              复制房间号
            </button>
          </div>
        </div>

        <div class="stack" style={{ gap: '6px' }}>
          <span class="tiny muted">邀请链接</span>
          <div class="row" style={{ gap: '8px' }}>
            <span
              class="input grow small"
              style={{
                display: 'flex',
                alignItems: 'center',
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
                userSelect: 'all',
                minWidth: 0,
              }}
            >
              {url}
            </span>
            <button class="btn btn-sm btn-primary" style={{ height: '44px' }} onClick={() => copy(url, '邀请链接已复制，可以发到任意聊天软件')}>
              复制链接
            </button>
          </div>
        </div>

        <div class="row card" style={{ gap: '12px', padding: '10px' }}>
          <img src={qr} alt={`房间 ${roomId} 的邀请二维码`} width={120} height={120} style={{ imageRendering: 'pixelated', flex: 'none' }} />
          <span class="small muted">好友扫码打开邀请链接，也可以直接输入房间号。</span>
        </div>

        <button class="btn" onClick={() => copy(inviteText(roomId), '房间号和链接已复制，粘贴给好友就行')}>
          复制邀请文案
        </button>
        <span class="tiny" style={{ color: 'var(--ok)' }} aria-live="polite">
          {note}
        </span>
      </div>
    </div>
  );
}
