import { randomInt } from 'node:crypto';
import {
  CUSTOM_PUZZLE_ID,
  beijingDay,
  checkPuzzleMoves,
  checkPuzzlePosition,
  movesToString,
  parsePositionCode,
  positionKey,
  toCoord,
  type Point,
  type PuzzlePosition,
  type PuzzleVerdict,
} from '@renju/core';
import type { AccountService } from './account/routes.ts';
import type { Store } from './db.ts';
import { clientIp, readJson, Refuse, router, send, type Ctx } from './http.ts';
import { toAnswer, toPuzzle, type PuzzleRow, type PuzzleStore } from './puzzleStore.ts';
import { RateLimiter } from './ratelimit.ts';
import { currentSite } from './site.ts';

/**
 * 自己出题的接口：
 * - 广场和题目 /api/puzzles、/api/puzzles/<题号>，任何人能看；其余要带账号。
 * - 出题人才能看全部答案、批改、下架和重新发布；做题人只能看自己的答案。
 */

const PAGE = 20;
const HOUR = 60 * 60_000;
const CLEANUP_META = 'customPuzzle.cleanupAt';
const NO_PUZZLE = '没有这道题';

/** 整理标题、描述：去掉控制字符，换行当空格；太长就拒绝 */
function text(raw: unknown, max: number, name: string): string {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  if (Array.from(s).length > max) throw new Refuse(400, `${name}最多 ${max} 字`);
  return s;
}

const positionOf = (r: PuzzleRow): PuzzlePosition => parsePositionCode(`b:${r.black};w:${r.white}`)!;

/** 读一串坐标（h8i9 连写），写错就拒绝 */
function movesOf(raw: unknown): Point[] {
  const pos = typeof raw === 'string' && raw.length <= 400 ? parsePositionCode(`b:${raw};w:`) : null;
  if (!pos) throw new Refuse(400, '落子坐标不对');
  return pos.black;
}

export class CustomPuzzleService {
  private readonly store: Store;
  private readonly puzzles: PuzzleStore;
  private readonly account: AccountService;
  private readonly writeLimiter = new RateLimiter(60, HOUR); // 出题、作答、批改、下架：每人每小时最多 60 次
  private readonly ipLimiter = new RateLimiter(200, HOUR); // 同上，每个网络
  private readonly likeLimiter = new RateLimiter(1, 24 * HOUR); // 点赞：每人每题每天一次

  constructor(store: Store, account: AccountService) {
    this.store = store;
    this.puzzles = store.puzzles;
    this.account = account;
  }

  /** 到了后台设的间隔就把旧题下架一次；间隔或天数是 0 时不清理 */
  cleanup(now = Date.now()): number {
    const { cleanupEveryDays, cleanupOlderThanDays } = currentSite().customPuzzle;
    if (!cleanupEveryDays || !cleanupOlderThanDays) return 0;
    const last = Number(this.store.getMeta(CLEANUP_META) ?? 0);
    if (now - last < cleanupEveryDays * 24 * HOUR) return 0;
    this.store.setMeta(CLEANUP_META, String(now));
    return this.puzzles.cleanup(now - cleanupOlderThanDays * 24 * HOUR);
  }

  private need(c: Ctx): string {
    const uid = this.account.authUserId(c);
    if (!uid) throw new Refuse(401, '身份没确认，刷新页面再试');
    return uid;
  }

  private puzzle(id: string): PuzzleRow {
    const row = this.puzzles.get(id);
    if (!row) throw new Refuse(404, NO_PUZZLE);
    return row;
  }

  routes() {
    const r = router();
    const offsetOf = (c: Ctx) => Math.max(0, Math.floor(Number(c.req.query('offset'))) || 0);

    r.get('/api/puzzles', (c) => {
      const side = c.req.query('side');
      const rule = c.req.query('rule');
      const size = Math.min(PAGE, Math.max(1, Math.floor(Number(c.req.query('limit'))) || PAGE));
      const rows = this.puzzles.list({
        sort: c.req.query('sort') === 'hot' ? 'hot' : 'new',
        side: side === 'black' || side === 'white' ? side : undefined,
        rule: rule === 'renju' || rule === 'freestyle' ? rule : undefined,
        offset: offsetOf(c),
        limit: size + 1,
      });
      const uid = this.account.authUserId(c);
      return send(c, 200, { puzzles: rows.slice(0, size).map((x) => toPuzzle(x, uid)), more: rows.length > size });
    });

    r.get('/api/me/puzzle-badges', (c) => send(c, 200, this.puzzles.badges(this.need(c))));

    r.get('/api/me/puzzles', (c) => {
      const uid = this.need(c);
      return send(c, 200, { puzzles: this.puzzles.listByAuthor(uid).map((x) => toPuzzle(x, uid)) });
    });

    r.get('/api/me/puzzle-answers', (c) => {
      const uid = this.need(c);
      const answers = this.puzzles.listByAccount(uid);
      const puzzles = new Map(answers.map((a) => [a.puzzle_id, this.puzzles.get(a.puzzle_id)]));
      return send(c, 200, { answers: answers.map((a) => ({ ...toAnswer(a, uid), puzzle: toPuzzle(puzzles.get(a.puzzle_id)!, uid) })) });
    });

    r.get('/api/puzzles/answers/:aid{[0-9]{1,12}}', (c) => {
      const uid = this.need(c);
      const a = this.puzzles.answer(Number(c.req.param('aid')));
      const row = a ? this.puzzles.get(a.puzzle_id) : null;
      if (!a || !row || (a.account_id !== uid && row.author_id !== uid)) throw new Refuse(404, '没有这份答案');
      return send(c, 200, { puzzle: toPuzzle(row, uid), answer: toAnswer(a, uid) });
    });

    r.get('/api/puzzles/:id{[0-9]{8}}', (c) => {
      const row = this.puzzle(c.req.param('id'));
      const uid = this.account.authUserId(c);
      const mine = uid ? this.puzzles.answersOf(row.id, uid) : [];
      // 被屏蔽的题只有出题人和答过的人还能看
      if (row.status === 'hidden' && row.author_id !== uid && !mine.length) throw new Refuse(404, NO_PUZZLE);
      return send(c, 200, { puzzle: toPuzzle(row, uid), answers: mine.map((a) => toAnswer(a, uid!)) });
    });

    r.get('/api/puzzles/:id{[0-9]{8}}/answers', (c) => {
      const row = this.puzzle(c.req.param('id'));
      const uid = this.need(c);
      if (row.author_id !== uid) throw new Refuse(403, '只有出题人能看全部答案');
      const v = c.req.query('verdict');
      const verdict: PuzzleVerdict = v === 'ok' || v === 'wrong' ? v : '';
      const list = this.puzzles.answersByVerdict(row.id, verdict, PAGE + 1, offsetOf(c));
      return send(c, 200, { counts: this.puzzles.answerCounts(row.id), answers: list.slice(0, PAGE).map((a) => toAnswer(a, uid)), more: list.length > PAGE });
    });

    r.post('/api/puzzles/answers/:aid{[0-9]{1,12}}/seen', (c) => {
      const uid = this.need(c);
      const a = this.puzzles.answer(Number(c.req.param('aid')));
      if (!a || a.account_id !== uid) throw new Refuse(404, '没有这份答案');
      if (a.verdict) this.puzzles.markSeen(a.id);
      return send(c, 200, this.puzzles.badges(uid));
    });

    /** 会写库的请求：确认身份、限流、读内容 */
    const write = async (c: Ctx): Promise<{ uid: string; body: Record<string, unknown> }> => {
      const body = ((await readJson(c)) ?? {}) as Record<string, unknown>;
      const uid = this.need(c);
      if (!this.writeLimiter.hit(uid) || !this.ipLimiter.hit(clientIp(c))) throw new Refuse(429, '操作太频繁，稍后再试');
      return { uid, body };
    };
    /** 点赞、作答：别人的、还在广场上的题 */
    const openPuzzle = (id: string, uid: string): PuzzleRow => {
      const row = this.puzzle(id);
      if (row.author_id === uid) throw new Refuse(400, '这是你自己出的题');
      if (row.status !== 'open') throw new Refuse(410, '这道题已下架');
      return row;
    };

    r.post('/api/puzzles', async (c) => {
      const { uid, body } = await write(c);
      return send(c, 200, this.publish(body, uid));
    });

    r.post('/api/puzzles/answers/:aid{[0-9]{1,12}}/review', async (c) => {
      const { uid, body } = await write(c);
      return send(c, 200, this.review(Number(c.req.param('aid')), body, uid));
    });

    r.post('/api/puzzles/:id{[0-9]{8}}/status', async (c) => {
      const { uid, body } = await write(c);
      const row = this.puzzle(c.req.param('id'));
      if (row.author_id !== uid) throw new Refuse(403, '只有出题人能操作');
      if (row.status === 'hidden') throw new Refuse(403, '这道题被管理员屏蔽了');
      if (body.open && row.status !== 'open') this.refuseRepeat(row.pos_key, row.rule);
      this.puzzles.setStatus(row.id, body.open ? 'open' : 'off', Date.now());
      return send(c, 200, { ok: true });
    });

    r.post('/api/puzzles/:id{[0-9]{8}}/like', async (c) => {
      const { uid } = await write(c);
      const row = openPuzzle(c.req.param('id'), uid);
      if (this.likeLimiter.hit(`${uid}:${row.id}`)) this.puzzles.like(row.id);
      return send(c, 200, { likes: this.puzzles.get(row.id)!.likes });
    });

    r.post('/api/puzzles/:id{[0-9]{8}}/answers', async (c) => {
      const { uid, body } = await write(c);
      return send(c, 200, this.submit(openPuzzle(c.req.param('id'), uid), body, uid));
    });

    r.all('/api/puzzles/*', () => {
      throw new Refuse(404, NO_PUZZLE);
    });

    return r;
  }

  private submit(row: PuzzleRow, body: Record<string, unknown>, uid: string): { id: number } {
    const site = currentSite().customPuzzle;
    const old = this.puzzles.answersOf(row.id, uid);
    if (old.some((a) => !a.verdict)) throw new Refuse(409, '上一份答案还没批改');
    if (old.some((a) => a.verdict === 'ok')) throw new Refuse(409, '这道题你已经答对了');
    if (old.length >= site.triesPerPuzzle) throw new Refuse(409, `每道题最多交 ${site.triesPerPuzzle} 次`);
    const moves = movesOf(body.moves);
    if (!moves.length) throw new Refuse(400, '先在棋盘上点出你的走法');
    const bad = checkPuzzleMoves(positionOf(row), moves, site.maxMoves);
    if (bad) throw new Refuse(400, bad);
    return { id: this.puzzles.addAnswer(row.id, uid, movesToString(moves), Date.now()) };
  }

  /** 广场上已经有同样的局面就拒绝，带上那道题的题号 */
  private refuseRepeat(posKey: string, rule: PuzzleRow['rule']): void {
    const same = this.puzzles.findOpen(posKey, rule);
    if (same) throw new Refuse(409, '广场上已经有这个局面了', { sameId: same });
  }

  private publish(body: Record<string, unknown>, uid: string): { id: string } {
    const site = currentSite().customPuzzle;
    const { rule, side } = body;
    if (rule !== 'freestyle' && rule !== 'renju') throw new Refuse(400, '请选有禁或无禁');
    if (side !== 'black' && side !== 'white') throw new Refuse(400, '请选黑先或白先');
    const pos = typeof body.code === 'string' && body.code.length <= 1200 ? parsePositionCode(body.code) : null;
    if (!pos) throw new Refuse(400, '局面不对');
    const bad = checkPuzzlePosition(pos);
    if (bad) throw new Refuse(400, bad);
    const title = text(body.title, site.titleMax, '标题');
    const note = text(body.note, site.noteMax, '描述');
    const now = Date.now();
    if (this.puzzles.countSince(uid, Date.parse(`${beijingDay(now)}T00:00:00+08:00`)) >= site.perDay) throw new Refuse(429, `每天最多出 ${site.perDay} 道题，明天再来`);
    const posKey = positionKey(side, pos.black.map((x) => toCoord(x)), pos.white.map((x) => toCoord(x)));
    this.refuseRepeat(posKey, rule);
    let id = '';
    do id = String(randomInt(10_000_000, 100_000_000));
    while (this.puzzles.get(id));
    this.puzzles.insert({ id, authorId: uid, rule, side, black: movesToString(pos.black), white: movesToString(pos.white), posKey, title, note, at: now });
    return { id };
  }

  private review(answerId: number, body: Record<string, unknown>, uid: string): { ok: true } {
    const a = this.puzzles.answer(answerId);
    const row = a ? this.puzzles.get(a.puzzle_id) : null;
    if (!a || !row) throw new Refuse(404, '没有这份答案');
    if (row.author_id !== uid) throw new Refuse(403, '只有出题人能批改');
    if (a.verdict) throw new Refuse(409, '这份答案已经批改过了');
    if (body.verdict !== 'ok' && body.verdict !== 'wrong') throw new Refuse(400, '先选对或错');
    const line = movesOf(body.line ?? '');
    const bad = checkPuzzleMoves(positionOf(row), line, currentSite().customPuzzle.maxMoves);
    if (bad) throw new Refuse(400, bad);
    this.puzzles.review(a, body.verdict, movesToString(line), Date.now());
    return { ok: true };
  }

  /** 后台：看全部题 */
  adminList(offset: number): unknown {
    const rows = this.puzzles.listAll(PAGE + 1, offset);
    return { puzzles: rows.slice(0, PAGE).map((r) => toPuzzle(r, null)), more: rows.length > PAGE };
  }

  /** 后台：屏蔽一道题；取消屏蔽后回到下架，由出题人重新发布 */
  adminHide(id: unknown, hidden: boolean): boolean {
    const row = typeof id === 'string' && CUSTOM_PUZZLE_ID.test(id) ? this.puzzles.get(id) : null;
    if (!row) return false;
    if (hidden) this.puzzles.setStatus(row.id, 'hidden', Date.now());
    else if (row.status === 'hidden') this.puzzles.setStatus(row.id, 'off', Date.now());
    return true;
  }
}
