import { useEffect, useState } from 'preact/hooks';
import { isHomeTabPath } from '../pages/home/routes.ts';
import { usePathname } from 'wouter-preact/use-browser-location';
import { go, useSearch } from '../nav.ts';
import { useMode } from '../mode.ts';
import { useSite } from '../site.ts';

export interface ActiveRoomRef {
  kind: 'room' | 'pk';
  roomId: string;
  title: string;
  href: string;
  isHost?: boolean;
  hasOthers?: boolean;
  inGame?: boolean;
  updatedAt: number;
}

const KEY_ACTIVE_ROOM = 'renju.activeRoom.v1';
const EVENT_NAME = 'renju:active-room-change';

export function getActiveRoom(): ActiveRoomRef | null {
  try {
    const raw = localStorage.getItem(KEY_ACTIVE_ROOM);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveRoomRef>;
    if (!parsed || !parsed.roomId || !parsed.href || !parsed.kind) return null;
    return {
      kind: parsed.kind,
      roomId: String(parsed.roomId),
      title: String(parsed.title || parsed.roomId),
      href: String(parsed.href),
      isHost: !!parsed.isHost,
      hasOthers: !!parsed.hasOthers,
      inGame: !!parsed.inGame,
      updatedAt: Number(parsed.updatedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

export function setActiveRoom(ref: ActiveRoomRef): void {
  try {
    localStorage.setItem(KEY_ACTIVE_ROOM, JSON.stringify({ ...ref, updatedAt: Date.now() }));
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  } catch {
    // ignore storage errors
  }
}

export function clearActiveRoom(roomId?: string): void {
  try {
    if (roomId) {
      const cur = getActiveRoom();
      if (cur && cur.roomId !== roomId) return;
    }
    localStorage.removeItem(KEY_ACTIVE_ROOM);
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  } catch {
    // ignore
  }
}

/**
 * 全局返回房间悬浮窗：
 * - 在房间 / PK 房点返回时记录到 localStorage，回到大厅/复盘/残局时自动显示；
 * - 点击胶囊主体跳回房间；
 * - 点击 × 退出并清除悬浮窗（若为房主且房内有其他人且非对局中，先弹提醒确认）。
 */
export function ActiveRoomFloat() {
  const [room, setRoom] = useState<ActiveRoomRef | null>(() => getActiveRoom());
  const [confirmExit, setConfirmExit] = useState(false);

  useEffect(() => {
    const sync = () => setRoom(getActiveRoom());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const pathname = usePathname();
  const tabbar = useMode(useSite()) === 'full'; // 简易模式首页没有底部 tab
  const search = useSearch();
  if (!room) return null;

  // 已经在目标房间页时不显示
  if (room.kind === 'room' && pathname === `/r/${room.roomId}`) return null;
  if (room.kind === 'pk' && pathname === '/endgame') {
    const q = new URLSearchParams(search);
    if (q.get('pk') === room.roomId || q.get('tab') === 'pk') return null;
  }

  const doLeave = () => {
    setConfirmExit(false);
    clearActiveRoom(room.roomId);
  };

  const onCloseClick = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    if (room.kind === 'room' && room.isHost && room.hasOthers && !room.inGame) {
      setConfirmExit(true);
      return;
    }
    doLeave();
  };

  return (
    <>
      <div class={`active-room-float glass${tabbar && isHomeTabPath(pathname) ? ' has-tabbar' : ''}`} role="region" aria-label="返回房间悬浮窗">
        <a
          class="arf-main"
          href={room.href}
          onClick={(e) => {
            // 房间整页打开（微信转发要房间链接）；残局 PK 在站内换页
            if (room.kind !== 'pk') return;
            e.preventDefault();
            go(room.href);
          }}
        >
          <span class="arf-dot" aria-hidden="true" />
          <span class="arf-text">
            <b>{room.kind === 'pk' ? 'PK房' : '房间'} · {room.title}</b>
            <span class="arf-sub">{room.roomId} · 点此返回</span>
          </span>
        </a>
        <button type="button" class="arf-close" aria-label="退出房间" onClick={onCloseClick}>×</button>
      </div>
      {confirmExit ? (
        <div class="overlay nick-overlay" role="presentation" onClick={() => setConfirmExit(false)}>
          <div class="dialog" role="dialog" aria-modal="true" aria-label="退出房间提醒" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 6px' }}>退出房间 {room.roomId}？</h3>
            <p class="small muted" style={{ margin: '0 0 14px', lineHeight: 1.5 }}>
              你是房主，退出后房主将自动转给房间里的其他成员。
            </p>
            <div class="row" style={{ gap: '8px', justifyContent: 'flex-end' }}>
              <button type="button" class="btn btn-sm" onClick={() => setConfirmExit(false)}>取消</button>
              <button type="button" class="btn btn-sm btn-primary" onClick={doLeave}>退出房间</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
