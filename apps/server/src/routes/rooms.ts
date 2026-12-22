import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { AVATAR_MAX_BYTES, matchOpeningLabel, replay, sanitizeNickname, type ConfigPatch, type GameSummary } from '@renju/core';
import { compressed } from '../compress.ts';
import type { Store } from '../db.ts';
import { ERROR_TEXT } from '../errorText.ts';
import { clientIp, readJson, router, send, userAgent } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';
import type { RoomManager } from '../rooms.ts';
import { currentSite } from '../site.ts';

/** /api/rooms：建房、开放房间、历史对局、访问和操作日志、意见反馈、上传头像、快捷语语音 */

const HOUR = 60 * 60_000;
const FEEDBACK_MAX = 500;
const VOICE_MIME: Record<string, string> = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const CLIENT_EVENTS = new Set([
  'endgame_challenge', 'endgame_practice', 'endgame_pk',
  'mode_switch', 'share', 'answer_view', 'review', 'rule_change', 'add_bot',
  'undo', 'draw_offer', 'resign', 'recognize', 'endgame_right', 'endgame_wrong',
]);
export const uiModeOf = (v: unknown): string | null => (v === 'simple' || v === 'full' ? v : null);

/** 按文件头认图片：只收 webp / jpg / png */
function imageKind(b: Buffer): 'webp' | 'jpg' | 'png' | null {
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  return null;
}

export function roomRoutes({ store, rooms, avatarDir, voiceDir }: { store: Store; rooms: RoomManager; avatarDir: string; voiceDir: string }) {
  const createLimiter = new RateLimiter(20, HOUR); // 每个网络每小时最多建 20 个房间
  const feedbackLimiter = new RateLimiter(5, HOUR); // 每个网络每小时最多提交 5 条意见
  const avatarLimiter = new RateLimiter(30, HOUR); // 上传头像：每个网络每小时最多 30 次
  /** 首页房间列表的缓存 */
  let openCache: { at: number; body: string; etag: string } | null = null;
  const r = router();

  r.post('/api/rooms', async (c) => {
    if (!createLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { userId?: unknown; config?: unknown; client?: unknown; uiMode?: unknown };
    if (typeof body.userId !== 'string' || body.userId.length > 64) return send(c, 400, { error: 'bad-request' });
    const patch = body.config && typeof body.config === 'object' && !Array.isArray(body.config) ? (body.config as ConfigPatch) : {};
    const room = rooms.create(body.userId, patch, body.client === 'minigame' ? 'minigame' : 'web');
    if (!room) return send(c, 400, { error: 'rule-disabled', message: ERROR_TEXT['rule-disabled'] });
    store.addUserEvent({
      event: 'room_create',
      userId: body.userId,
      nickname: null,
      roomId: room.id,
      mode: room.config.rule,
      uiMode: uiModeOf(body.uiMode),
      detail: JSON.stringify({
        client: body.client === 'minigame' ? 'minigame' : 'web',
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

  // 玩家进站 / 访问日志（前端每次会话上报一次，后台「用户日志」查看）
  r.post('/api/rooms/visit', async (c) => {
    if (!feedbackLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { userId?: unknown; nickname?: unknown; path?: unknown; client?: unknown; uiMode?: unknown };
    const userId = typeof body.userId === 'string' && /^[\w-]{8,64}$/.test(body.userId) ? body.userId : null;
    const path = typeof body.path === 'string' ? body.path.slice(0, 120) : '/';
    const client = body.client === 'android' || body.client === 'pwa' || body.client === 'wechat' ? body.client : 'web';
    store.addUserEvent({
      event: 'visit',
      userId,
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

  // 残局等前端模式事件上报（后台「用户日志」报表统计）
  r.post('/api/rooms/event', async (c) => {
    if (!feedbackLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { event?: unknown; userId?: unknown; nickname?: unknown; mode?: unknown; uiMode?: unknown; detail?: unknown };
    const ev = typeof body.event === 'string' && CLIENT_EVENTS.has(body.event) ? body.event : null;
    if (!ev) return send(c, 400, { error: 'bad-request' });
    const userId = typeof body.userId === 'string' && /^[\w-]{8,64}$/.test(body.userId) ? body.userId : null;
    const mode = typeof body.mode === 'string' ? body.mode.slice(0, 60) : null;
    const detail = body.detail && typeof body.detail === 'object' ? JSON.stringify(body.detail).slice(0, 300) : null;
    store.addUserEvent({
      event: ev,
      userId,
      nickname: sanitizeNickname(body.nickname) ?? null,
      roomId: null,
      mode,
      uiMode: uiModeOf(body.uiMode),
      detail,
      ip: clientIp(c),
      ua: userAgent(c),
      at: Date.now(),
    });
    return send(c, 200, { ok: true });
  });

  // 玩家意见反馈（任何人都能提交，后台查看）
  r.post('/api/rooms/feedback', async (c) => {
    if (!feedbackLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c)) as { userId?: unknown; nickname?: unknown; text?: unknown };
    const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
    if (!text || Array.from(text).length > FEEDBACK_MAX) return send(c, 400, { error: 'bad-request' });
    const userId = typeof body.userId === 'string' && /^[\w-]{8,64}$/.test(body.userId) ? body.userId : null;
    store.addFeedback({ userId, nickname: sanitizeNickname(body.nickname) ?? '棋手', text, at: Date.now() });
    return send(c, 200, { ok: true });
  });

  r.get('/api/rooms/open', async (c) => {
    // 首页每人每 10 秒取一次：整份列表缓存 2 秒，内容没变回 304
    const now = Date.now();
    if (!openCache || now - openCache.at > 2000) {
      const body = JSON.stringify({ rooms: rooms.openList() });
      openCache = { at: now, body, etag: openCache?.body === body ? openCache.etag : `"${now.toString(36)}"` };
    }
    if (c.req.header('if-none-match') === openCache.etag) {
      return new Response(null, { status: 304, headers: { etag: openCache.etag, 'cache-control': 'no-cache' } });
    }
    return compressed(c, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', etag: openCache.etag }, openCache.body, 'rooms-open');
  });

  // 本房间历史对局列表（复盘用）
  r.get('/api/rooms/:id{[0-9]{6}}/games', async (c) => {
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

  r.get('/api/rooms/voice/:name{[0-9a-f]{16}\\.(?:mp3|ogg|wav|m4a)}', async (c) => {
    const name = c.req.param('name');
    const bytes = await readFile(join(voiceDir, name)).catch(() => null);
    if (!bytes) return send(c, 404, { error: 'not-found' });
    return new Response(bytes, { headers: { 'content-type': VOICE_MIME[extname(name)]!, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
  });

  return r;
}
