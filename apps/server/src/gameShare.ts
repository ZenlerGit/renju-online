import type { ServerResponse } from 'node:http';
import { matchOpeningLabel, replay, type GameRecord, type SharedGame, type SharedTeam } from '@renju/core';
import type { Store } from './db.ts';
import { currentSite } from './site.ts';

/**
 * 分享一盘棋：GET /api/games/:id，给房间里的历史对局弹层用（分享链接 /r/<房间号>?g=<对局id>）。
 * 不需要身份、不连房间；返回的数据只含昵称，不含 userId。对局一直保存，不清理。
 */
const GAME_PATH = /^\/api\/games\/([\w-]{8,64})$/;

export function toSharedGame(g: GameRecord, roomOpen: boolean): SharedGame | null {
  let state;
  try {
    state = replay(g.config, g.roster, g.actions, g.startedAt);
  } catch {
    return null;
  }
  const team = (i: 0 | 1): SharedTeam => ({
    names: g.roster[i].map((id) => g.nicknames[id] ?? '?'),
    stone: state.colors[i],
  });
  return {
    id: g.id,
    roomId: g.roomId,
    number: g.number,
    rule: g.config.rule,
    balancedOpening: g.config.balancedOpening,
    openingName: g.config.balancedOpening?.name ?? matchOpeningLabel(state.moves, currentSite().openingLabels)?.name,
    teams: [team(0), team(1)],
    moves: state.moves.map((m) => ({
      x: m.x,
      y: m.y,
      stone: m.stone,
      ...(m.auto ? { auto: true as const } : {}),
      ...(g.roster[m.team].length > 1 ? { who: g.nicknames[m.by] ?? '?' } : {}),
    })),
    result: g.result ?? state.result,
    startedAt: g.startedAt,
    endedAt: g.endedAt,
    roomOpen,
  };
}

/** 处理了返回 true */
export function handleGameShare(
  method: string | undefined,
  url: URL,
  res: ServerResponse,
  store: Store,
  json: (res: ServerResponse, status: number, body: unknown) => void,
): boolean {
  if (method !== 'GET') return false;
  const m = GAME_PATH.exec(url.pathname);
  if (!m) return false;
  const rec = store.getGame(m[1]!);
  // 房间已解散的，回放页不显示“进入原房间”
  const open = !!rec && store.roomExists(rec.roomId) && !store.getMeta(`roomClosed:${rec.roomId}`);
  const shared = rec ? toSharedGame(rec, open) : null;
  if (!shared) json(res, 404, { error: 'not-found' });
  else json(res, 200, { game: shared });
  return true;
}
