import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AVATAR_MAX_BYTES, isBotLevel, matchOpeningLabel, replay, sanitizeNickname, SHELF_KEY, type ConfigPatch, type GameSummary } from '@renju/core';
import type { AccountService } from '../account/routes.ts';
import type { Store } from '../db.ts';
import { ERROR_TEXT } from '../errorText.ts';
import { clientIp, compressed, readJson, router, send, userAgent } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';
import type { RoomManager } from '../rooms.ts';
import { currentSite } from '../site.ts';

/** 建房、首页房间列表、进站和操作上报、意见反馈、房间历史对局、上传头像 */

const HOUR = 60 * 60_000;
const FEEDBACK_MAX = 500;
const CLIENT_EVENTS = new Set([
  'endgame_challenge', 'endgame_practice', 'endgame_pk',
  'mode_switch', 'share', 'answer_view', 'review', 'rule_change', 'add_bot',
  'undo', 'draw_offer', 'resign', 'recognize', 'endgame_right', 'endgame_wrong',
]);
export const uiModeOf = (v: unknown): string | null => (v === 'simple' || v === 'full' ? v : null);
const userIdOf = (v: unknown): string | null => (typeof v === 'string' && /^[\w-]{8,64}$/.test(v) ? v : null);

/** 按文件头认图片：只收 webp / jpg / png */
export function imageKind(b: Buffer): 'webp' | 'jpg' | 'png' | null {
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  return null;
}

export function roomRoutes({ store, rooms, account, avatarDir }: { store: Store; rooms: RoomManager; account: AccountService; avatarDir: string }) {
  const createLimiter = new RateLimiter(20, HOUR); // 每个网络每小时最多建 20 个房间
  const visitLimiter = new RateLimiter(120, HOUR); // 进站上报：每个网络每小时最多 120 次
  const eventLimiter = new RateLimiter(600, HOUR); // 做题等操作上报：每个网络每小时最多 600 次
  const feedbackLimiter = new RateLimiter(5, HOUR); // 每个网络每小时最多提交 5 条意见
  const avatarLimiter = new RateLimiter(30, HOUR); // 上传头像：每个网络每小时最多 30 次
  /** 首页房间列表的缓存 */
  let openCache: { at: number; body: string; etag: string } | null = null;
  const r = router();

  r.post('/api/rooms', async (c) => {
    if (!createLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { userId?: unknown; config?: unknown; bot?: unknown; client?: unknown; uiMode?: unknown };
    if (typeof body.userId !== 'string' || body.userId.length > 64) return send(c, 400, { error: 'bad-request' });
    const patch = body.config && typeof body.config === 'object' && !Array.isArray(body.config) ? (body.config as ConfigPatch) : {};
    const client = body.client === 'minigame' ? 'minigame' : 'web';
    const room = rooms.create(body.userId, patch, client);
    if (!room) return send(c, 400, { error: 'rule-disabled', message: ERROR_TEXT['rule-disabled'] });
    // 对面先坐一个机器人；这个难度后台没开、或规则用不了，就开空房
    if (isBotLevel(body.bot)) room.addBot(body.userId, 1, 0, body.bot);
    store.addUserEvent({
      event: 'room_create',
      userId: body.userId,
      nickname: null,
      roomId: room.id,
      mode: room.config.rule,
      uiMode: uiModeOf(body.uiMode),
      detail: JSON.stringify({
        client,
        teamSizes: room.config.teamSizes,
        rule: room.config.rule,
        opening: room.config.opening,
        mainTimeSec: room.config.clock.gameSeconds,
        moveTimeSec: room.config.clock.moveSeconds,
      }),
      ip: clientIp(c),
      ua: userAgent(c),
      at: Date.now(),
    });
    return send(c, 200, { roomId: room.id });
  });

  // 玩家进站 / 访问日志（前端每次会话上报一次，后台「行为日志」查看）
  r.post('/api/rooms/visit', async (c) => {
    if (!visitLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { userId?: unknown; nickname?: unknown; path?: unknown; client?: unknown; uiMode?: unknown };
    const path = typeof body.path === 'string' ? body.path.slice(0, 120) : '/';
    const client = body.client === 'android' || body.client === 'pwa' || body.client === 'wechat' ? body.client : 'web';
    store.addUserEvent({
      event: 'visit',
      userId: userIdOf(body.userId),
      nickname: sanitizeNickname(body.nickname) ?? null,
      roomId: null,
      mode: null,
      uiMode: uiModeOf(body.uiMode),
      detail: JSON.stringify({ path, client }),
      ip: clientIp(c),
      ua: userAgent(c),
      at: Date.now(),
    });
    return send(c, 200, { ok: true });
  });

  // 残局等前端模式事件上报（后台「行为日志」报表统计）
  r.post('/api/rooms/event', async (c) => {
    if (!eventLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { event?: unknown; userId?: unknown; nickname?: unknown; mode?: unknown; uiMode?: unknown; detail?: unknown };
    const ev = typeof body.event === 'string' && CLIENT_EVENTS.has(body.event) ? body.event : null;
    if (!ev) return send(c, 400, { error: 'bad-request' });
    store.addUserEvent({
      event: ev,
      userId: userIdOf(body.userId),
      nickname: sanitizeNickname(body.nickname) ?? null,
      roomId: null,
      mode: typeof body.mode === 'string' ? body.mode.slice(0, 60) : null,
      uiMode: uiModeOf(body.uiMode),
      detail: body.detail && typeof body.detail === 'object' ? JSON.stringify(body.detail).slice(0, 300) : null,
      ip: clientIp(c),
      ua: userAgent(c),
      at: Date.now(),
    });
    return send(c, 200, { ok: true });
  });

  // 玩家意见反馈：所有人都能看到没隐藏的，任何人都能提交（后台查看、可隐藏）
  r.get('/api/rooms/feedback', (c) => send(c, 200, { feedback: store.listPublicFeedback(account.authUserId(c.env.incoming)) }));
  r.post('/api/rooms/feedback', async (c) => {
    if (c.req.header('x-device-key') && !account.authUserId(c.env.incoming)) return send(c, 401, { error: 'bad-key' });
    if (!feedbackLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { userId?: unknown; nickname?: unknown; text?: unknown; unlock?: unknown };
    const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
    if (!text || Array.from(text).length > FEEDBACK_MAX) return send(c, 400, { error: 'bad-request' });
    const unlock = typeof body.unlock === 'string' && SHELF_KEY.test(body.unlock) ? body.unlock : null;
    store.addFeedback({ userId: userIdOf(body.userId), nickname: sanitizeNickname(body.nickname) ?? '棋手', text, at: Date.now(), unlock });
    return send(c, 200, { ok: true });
  });

  r.get('/api/rooms/open', (c) => {
    // 首页每人每 10 秒取一次：整份列表缓存 2 秒，内容没变回 304
    const now = Date.now();
    if (!openCache || now - openCache.at > 2000) {
      const body = JSON.stringify({ rooms: rooms.openList() });
      openCache = { at: now, body, etag: openCache?.body === body ? openCache.etag : `"${now.toString(36)}"` };
    }
    if (c.req.header('if-none-match') === openCache.etag) return new Response(null, { status: 304, headers: { etag: openCache.etag, 'cache-control': 'no-cache' } });
    return compressed(c, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', etag: openCache.etag }, openCache.body, 'rooms-open');
  });

  // 房间还开着没有（输房间号加入前先问）
  r.get('/api/rooms/:id{\\d{6}}', (c) => send(c, 200, { alive: !!rooms.get(c.req.param('id')) }));

  // 本房间历史对局列表（复盘用）
  r.get('/api/rooms/:id{\\d{6}}/games', (c) => {
    const list = store.listGames(c.req.param('id'), 50);
    const analyzed = store.analyzedGames(list.map((g) => g.id));
    const games: GameSummary[] = list.map((g) => {
      let game: ReturnType<typeof replay> | null = null;
      try { game = replay(g.config, g.roster, g.actions, g.startedAt); } catch { /* 坏记录也不阻塞其余历史对局 */ }
      return {
        id: g.id,
        number: g.number,
        nicknames: g.nicknames,
        roster: g.roster,
        result: g.result,
        moves: game?.moves.length ?? 0,
        startedAt: g.startedAt,
        endedAt: g.endedAt,
        openingName: g.config.balancedOpening?.name ?? (game ? matchOpeningLabel(game.moves, currentSite().openingLabels)?.name : undefined),
        ...(analyzed.has(g.id) ? { analyzed: true as const } : {}),
      };
    });
    return send(c, 200, { games });
  });

  // 上传头像：放在 /api/rooms/ 下，线上 nginx 只把几个固定前缀转给本服务
  r.post('/api/rooms/avatar', async (c) => {
    if (!avatarLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit', message: '上传太频繁，过一会儿再试' });
    const body = (await readJson(c, Math.ceil(AVATAR_MAX_BYTES * 1.4) + 200)) as { data?: unknown };
    const m = typeof body.data === 'string' ? /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(body.data) : null;
    if (!m) return send(c, 400, { error: 'bad-request', message: '图片格式不对' });
    const bytes = Buffer.from(m[2]!, 'base64');
    const ext = imageKind(bytes);
    if (!ext || bytes.length > AVATAR_MAX_BYTES) return send(c, 400, { error: 'bad-request', message: '图片格式不对或太大' });
    const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
    await mkdir(avatarDir, { recursive: true });
    await writeFile(join(avatarDir, name), bytes);
    return send(c, 200, { avatar: `u:${name}` });
  });

  return r;
}
