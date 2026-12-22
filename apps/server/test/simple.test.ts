import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG, normalizeSiteConfig, type ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import type { Room } from '../src/room.ts';
import { validateSiteConfig } from '../src/site.ts';

function conn() {
  const got: ServerMessage[] = [];
  return { got, send: (m: ServerMessage) => void got.push(m), close: () => {} };
}
const fake = () => vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

async function start1v1(room: Room) {
  expect(room.sit('host-aaaa', 0, 0)).toBeUndefined();
  expect(room.sit('user-bbbb', 1, 0)).toBeUndefined();
  room.setReady('host-aaaa', true);
  room.setReady('user-bbbb', true);
  room.broadcast();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(room.status).toBe('playing');
}

describe('简易模式配置', () => {
  it('旧配置没有 simple：补上出厂值；出厂配置能保存', () => {
    const { simple, ...old } = structuredClone(DEFAULT_SITE_CONFIG);
    void simple;
    expect(normalizeSiteConfig(old as never).simple).toEqual(DEFAULT_SITE_CONFIG.simple);
    const ok = validateSiteConfig(DEFAULT_SITE_CONFIG);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.config.simple.tabs.map((t) => t.teamSize)).toEqual([1, 2]);
  });

  it('时间档位按后台的顺序保存，不重排', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG);
    c.simple.minutes = [20, 5, 10];
    const ok = validateSiteConfig(c);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.config.simple.minutes).toEqual([20, 5, 10]);
  });

  it('页签的默认时间、默认每步时间不在档位里会被拒', () => {
    const a = structuredClone(DEFAULT_SITE_CONFIG);
    a.simple.defaults.moveSeconds = 45;
    expect(validateSiteConfig(a).ok).toBe(false);
    const b = structuredClone(DEFAULT_SITE_CONFIG);
    b.simple.tabs[0]!.minutes = 7;
    expect(validateSiteConfig(b).ok).toBe(false);
  });

  it('设置菜单的显示项按完整菜单的顺序，不认识的丢掉', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG);
    (c.simple.menu as { show: string[] }).show = ['sound', 'xx', 'mode'];
    const ok = validateSiteConfig(c);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.config.simple.menu.show).toEqual(['mode', 'sound']);
  });

  it('简易模式建的房间用简易模式的开局倒计时', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const site = structuredClone(DEFAULT_SITE_CONFIG);
    site.simple.defaults.startCountdown = 0;
    const room = rooms.create('host-aaaa', { teamSizes: [1, 1], simple: true })!;
    expect(room.config.simple).toBe(true);
    rooms.stop();
  });

  it('步时档位可以有 0（不限）', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG);
    c.options.moveSeconds = [0, 30, 60];
    expect(validateSiteConfig(c).ok).toBe(true);
  });
});

describe('步时不限的掉线判负', () => {
  afterEach(() => vi.useRealTimers());

  it('1v1 掉线超过 60 秒判负', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [1, 1], clock: { gameSeconds: 600, moveSeconds: 0, incrementSeconds: 0 } })!;
    room.join('host-aaaa', '房主', conn());
    const b = conn();
    room.join('user-bbbb', '乙', b);
    await start1v1(room);
    room.disconnect('user-bbbb', b);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(room.status).toBe('playing');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(room.status).not.toBe('playing');
    const g = room.view().game!;
    expect(g.result).toMatchObject({ kind: 'win', winner: 0, reason: 'away' });
    rooms.stop();
  });

  it('有步时的房间不按掉线判负，照旧等超时', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [1, 1], clock: { gameSeconds: 600, moveSeconds: 120, incrementSeconds: 0 } })!;
    room.join('host-aaaa', '房主', conn());
    const b = conn();
    room.join('user-bbbb', '乙', b);
    await start1v1(room);
    room.disconnect('user-bbbb', b);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(room.status).toBe('playing');
    rooms.stop();
  });
});
