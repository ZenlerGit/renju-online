import { randomInt } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  CUSTOM_PUZZLE_ID,
  PUZZLE_VERDICTS,
  addsAreLeaves,
  beijingDay,
  checkAnswerTree,
  judgeVcf,
  replayVcf,
  vcfJudgeOf,
  keepsAnswer,
  treeVerdict,
  type TreeNode,
  checkFunPosition,
  checkPuzzleMoves,
  checkPuzzlePosition,
  funMoves,
  movesToString,
  parseFunCode,
  parsePositionCode,
  positionKey,
  toCoord,
  type Point,
  type PuzzlePosition,
  type PuzzleVerdict,
} from '@renju/core';
import type { AccountService, JsonFn } from './account/routes.ts';
import type { Store } from './db.ts';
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

class Refuse extends Error {
  readonly status: number;
  readonly extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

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

const NO_VCF = '这个局面没有 VCF，不能当 VCF 题发布';

/** 出题人网页找到的一条杀法：先手方依次下的点。只看格式，走不走得通由回放定 */
function proofOf(raw: unknown): Point[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 200) throw new Refuse(400, NO_VCF);
  return raw.map((p) => ({ x: Number(p?.x), y: Number(p?.y) }));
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

  async handle(req: IncomingMessage, res: ServerResponse, url: URL, ip: string, json: JsonFn, readBody: (limit: number) => Promise<unknown>): Promise<boolean> {
    const p = url.pathname;
    if (!/^\/api\/(puzzles(\/|$)|me\/puzzle)/.test(p)) return false;
    try {
      const body = req.method === 'POST' ? (((await readBody(32_768)) ?? {}) as Record<string, unknown>) : null;
      const out = body ? this.post(p, body, this.need(req), ip) : this.get(p, url.searchParams, req);
      if (out === null) json(res, 404, { error: '没有这道题' });
      else json(res, 200, out);
    } catch (e) {
      if (!(e instanceof Refuse)) throw e;
      json(res, e.status, { error: e.message, ...e.extra });
    }
    return true;
  }

  private need(req: IncomingMessage): string {
    const uid = this.account.authUserId(req);
    if (!uid) throw new Refuse(401, '身份没确认，刷新页面再试');
    return uid;
  }

  private get(p: string, q: URLSearchParams, req: IncomingMessage): unknown {
    const offset = Math.max(0, Math.floor(Number(q.get('offset'))) || 0);
    if (p === '/api/puzzles') {
      const side = q.get('side');
      const rule = q.get('rule');
      const kind = q.get('kind');
      const style = q.get('style');
      const size = Math.min(PAGE, Math.max(1, Math.floor(Number(q.get('limit'))) || PAGE));
      const rows = this.puzzles.list({
        sort: q.get('sort') === 'hot' ? 'hot' : 'new',
        side: side === 'black' || side === 'white' ? side : undefined,
        rule: rule === 'renju' || rule === 'freestyle' ? rule : undefined,
        kind: kind === 'vct' || kind === 'vcf' ? kind : undefined,
        style: style === 'plain' || style === 'fun' ? style : undefined,
        offset,
        limit: size + 1,
      });
      const uid = this.account.authUserId(req);
      return { puzzles: rows.slice(0, size).map((r) => toPuzzle(r, uid)), more: rows.length > size };
    }
    if (p === '/api/me/puzzle-badges') return this.puzzles.badges(this.need(req));
    if (p === '/api/me/puzzles') {
      const uid = this.need(req);
      return { puzzles: this.puzzles.listByAuthor(uid).map((r) => toPuzzle(r, uid)) };
    }
    if (p === '/api/me/puzzle-answers') {
      const uid = this.need(req);
      const answers = this.puzzles.listByAccount(uid);
      const puzzles = new Map(answers.map((a) => [a.puzzle_id, this.puzzles.get(a.puzzle_id)]));
      return { answers: answers.map((a) => ({ ...toAnswer(a, uid), puzzle: toPuzzle(puzzles.get(a.puzzle_id)!, uid) })) };
    }
    const single = /^\/api\/puzzles\/answers\/(\d{1,12})$/.exec(p);
    if (single) {
      const uid = this.need(req);
      const a = this.puzzles.answer(Number(single[1]));
      const row = a ? this.puzzles.get(a.puzzle_id) : null;
      if (!a || !row || (a.account_id !== uid && row.author_id !== uid)) throw new Refuse(404, '没有这份答案');
      // 出题人点开就算确认收到，做题人之后不能再改
      if (row.author_id === uid && a.account_id !== uid && a.opened_at === null) {
        this.puzzles.markOpened(a.id, Date.now());
        return { puzzle: toPuzzle(row, uid), answer: toAnswer(this.puzzles.answer(a.id)!, uid) };
      }
      return { puzzle: toPuzzle(row, uid), answer: toAnswer(a, uid) };
    }
    const one = /^\/api\/puzzles\/(\d{8})(\/answers)?$/.exec(p);
    const row = one ? this.puzzles.get(one[1]!) : null;
    if (!one || !row) return null;
    const uid = one[2] ? this.need(req) : this.account.authUserId(req);
    if (one[2]) {
      if (row.author_id !== uid) throw new Refuse(403, '只有出题人能看全部答案');
      const v = q.get('verdict');
      const verdict: PuzzleVerdict = PUZZLE_VERDICTS.find((x) => x === v) ?? '';
      const list = this.puzzles.answersByVerdict(row.id, verdict, PAGE + 1, offset);
      return { counts: this.puzzles.answerCounts(row.id), answers: list.slice(0, PAGE).map((a) => toAnswer(a, uid)), more: list.length > PAGE };
    }
    const mine = uid ? this.puzzles.answersOf(row.id, uid) : [];
    // 被屏蔽的题只有出题人和答过的人还能看
    if (row.status === 'hidden' && row.author_id !== uid && !mine.length) return null;
    return { puzzle: toPuzzle(row, uid), answers: mine.map((a) => toAnswer(a, uid!)) };
  }

  private post(p: string, body: Record<string, unknown>, uid: string, ip: string): unknown {
    const answerPath = /^\/api\/puzzles\/answers\/(\d{1,12})(?:\/(seen|review|edit))?$/.exec(p);
    if (answerPath?.[2] === 'seen') {
      const a = this.puzzles.answer(Number(answerPath[1]));
      if (!a || a.account_id !== uid) throw new Refuse(404, '没有这份答案');
      if (a.verdict) this.puzzles.markSeen(a.id);
      return this.puzzles.badges(uid);
    }
    if (!this.writeLimiter.hit(uid) || !this.ipLimiter.hit(ip)) throw new Refuse(429, '操作太频繁，稍后再试');
    if (p === '/api/puzzles') return this.publish(body, uid);
    if (answerPath?.[2] === 'review') return this.review(Number(answerPath[1]), body, uid);
    if (answerPath?.[2] === 'edit') return this.edit(Number(answerPath[1]), body, uid);

    const one = /^\/api\/puzzles\/(\d{8})\/(answers|like|delete)$/.exec(p);
    const row = one ? this.puzzles.get(one[1]!) : null;
    if (!one || !row) return null;
    if (one[2] === 'delete') {
      if (row.author_id !== uid) throw new Refuse(403, '只有出题人能删');
      this.puzzles.remove(row.id);
      return { ok: true };
    }
    if (row.author_id === uid) throw new Refuse(400, '这是你自己出的题');
    if (row.status !== 'open') throw new Refuse(410, '这道题已下架');
    if (one[2] === 'like') {
      if (this.likeLimiter.hit(`${uid}:${row.id}`)) this.puzzles.like(row.id);
      return { likes: this.puzzles.get(row.id)!.likes };
    }
    if (row.board) throw new Refuse(400, '趣味题走完就知道对错，不用交答案');
    const site = currentSite().customPuzzle;
    const old = this.puzzles.answersOf(row.id, uid);
    if (old.some((a) => !a.verdict)) throw new Refuse(409, '上一份答案还没批改');
    if (old.some((a) => a.verdict === 'ok')) throw new Refuse(409, '这道题你已经答对了');
    if (old.length >= site.triesPerPuzzle) throw new Refuse(409, `每道题最多交 ${site.triesPerPuzzle} 次`);
    if (row.kind === 'vct') return { id: this.puzzles.addAnswer(row.id, uid, JSON.stringify(this.treeOf(row, body.tree)), Date.now()) };
    const moves = movesOf(body.moves);
    if (!moves.length) throw new Refuse(400, '先在棋盘上点出你的走法');
    const bad = checkPuzzleMoves(positionOf(row), moves, site.maxMoves);
    if (bad) throw new Refuse(400, bad);
    // VCF 题当场按规则判，不用出题人批
    const r = judgeVcf(positionOf(row), row.rule, row.side, moves);
    return { id: this.puzzles.addAnswer(row.id, uid, movesToString(moves), Date.now(), { verdict: r.ok ? 'ok' : 'wrong', note: r.reason }) };
  }

  /** VCT 题的答案树（作答、修改用，不带批改标记） */
  private treeOf(row: PuzzleRow, raw: unknown): TreeNode[] {
    const tree = checkAnswerTree(raw, positionOf(row), { marks: false });
    if (typeof tree === 'string') throw new Refuse(400, tree);
    return tree;
  }

  /** 出题人点开之前，做题人可以改还没批的 VCT 答案 */
  private edit(answerId: number, body: Record<string, unknown>, uid: string): { ok: true } {
    const a = this.puzzles.answer(answerId);
    const row = a ? this.puzzles.get(a.puzzle_id) : null;
    if (!a || !row || a.account_id !== uid) throw new Refuse(404, '没有这份答案');
    if (row.kind !== 'vct' || a.verdict) throw new Refuse(409, '这份答案不能改了');
    if (a.opened_at !== null) throw new Refuse(409, '出题人已经看过了，不能再改');
    this.puzzles.editAnswer(a.id, JSON.stringify(this.treeOf(row, body.tree)), Date.now());
    return { ok: true };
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
    const kind = body.kind === 'vct' ? 'vct' : 'vcf';
    if (kind === 'vcf' && rule !== 'renju') throw new Refuse(400, 'VCF 题只有有禁');
    if (side !== 'black' && side !== 'white') throw new Refuse(400, '请选黑先或白先');
    const code = typeof body.code === 'string' ? body.code : '';
    const fun = parseFunCode(code);
    const pos = fun ?? (code.length <= 1200 ? parsePositionCode(code) : null);
    if (!pos) throw new Refuse(400, '局面不对');
    const bad = fun ? checkFunPosition(fun, rule, side) : checkPuzzlePosition(pos);
    if (bad) throw new Refuse(400, bad);
    if ((fun || kind === 'vcf') && !replayVcf(vcfJudgeOf(pos, rule), side, proofOf(body.proof)).won) throw new Refuse(400, NO_VCF);
    const title = text(body.title, site.titleMax, '标题');
    const note = text(body.note, site.noteMax, '描述');
    const now = Date.now();
    if (this.puzzles.countSince(uid, Date.parse(`${beijingDay(now)}T00:00:00+08:00`)) >= site.perDay) throw new Refuse(429, `每天最多出 ${site.perDay} 道题，明天再来`);
    const write = (list: readonly Point[]) => (fun ? funMoves([...list].sort((a, b) => a.y - b.y || a.x - b.x), fun.size) : movesToString(list));
    const board = fun ? `${fun.size.w}x${fun.size.h}` : '';
    const black = write(pos.black);
    const white = write(pos.white);
    const posKey = fun ? `${side}:${board}:${black}/${white}` : positionKey(side, pos.black.map((x) => toCoord(x)), pos.white.map((x) => toCoord(x)));
    this.refuseRepeat(posKey, rule);
    let id = '';
    do id = String(randomInt(10_000_000, 100_000_000));
    while (this.puzzles.get(id));
    this.puzzles.insert({ id, authorId: uid, rule, side, kind: fun ? 'vcf' : kind, board, black, white, posKey, title, note, at: now });
    return { id };
  }

  private review(answerId: number, body: Record<string, unknown>, uid: string): { ok: true } {
    const a = this.puzzles.answer(answerId);
    const row = a ? this.puzzles.get(a.puzzle_id) : null;
    if (!a || !row) throw new Refuse(404, '没有这份答案');
    if (row.author_id !== uid) throw new Refuse(403, '只有出题人能批改');
    if (a.verdict) throw new Refuse(409, '这份答案已经批改过了');
    if (row.kind === 'vct') {
      // 结果由标记定：根上那手错是错，别处有错是有分支错，补了分支是缺分支
      const tree = checkAnswerTree(body.tree, positionOf(row), { marks: true });
      if (typeof tree === 'string') throw new Refuse(400, tree);
      if (!keepsAnswer(JSON.parse(a.moves) as TreeNode[], tree) || !addsAreLeaves(tree)) throw new Refuse(400, '批改只能打标记、补分支，不能删掉答案里的手');
      this.puzzles.review(a, treeVerdict(tree), JSON.stringify(tree), Date.now());
      return { ok: true };
    }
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

  /** 后台：删一道题，答案一起删 */
  adminRemove(id: unknown): boolean {
    const row = typeof id === 'string' && CUSTOM_PUZZLE_ID.test(id) ? this.puzzles.get(id) : null;
    if (!row) return false;
    this.puzzles.remove(row.id);
    return true;
  }

  /** 后台：删掉所有玩家出的题和答案 */
  adminRemoveAll(): number {
    return this.puzzles.removeAll();
  }

  /** 后台：屏蔽一道题；取消屏蔽回到广场上 */
  adminHide(id: unknown, hidden: boolean): boolean {
    const row = typeof id === 'string' && CUSTOM_PUZZLE_ID.test(id) ? this.puzzles.get(id) : null;
    if (!row) return false;
    if (hidden) this.puzzles.setStatus(row.id, 'hidden', Date.now());
    else if (row.status === 'hidden') this.puzzles.setStatus(row.id, 'open', Date.now());
    return true;
  }
}
