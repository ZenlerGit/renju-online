import type { DatabaseSync } from 'node:sqlite';
import type { CustomPuzzle, PuzzleAnswer, PuzzleBadges, PuzzleKind, PuzzleRule, PuzzleStatus, PuzzleVerdict, Stone } from '@renju/core';

/** 玩家自己出的题和收到的答案（custom_puzzles、puzzle_answers 两张表） */

export interface PuzzleRow {
  id: string;
  author_id: string;
  rule: PuzzleRule;
  side: Stone;
  kind: PuzzleKind;
  board: string;
  black: string;
  white: string;
  pos_key: string;
  title: string;
  note: string;
  status: PuzzleStatus;
  likes: number;
  answers: number;
  pending: number;
  created_at: number;
  published_at: number;
  author: string;
}

export interface AnswerRow {
  id: number;
  puzzle_id: string;
  account_id: string;
  moves: string;
  verdict: PuzzleVerdict;
  review_line: string;
  seen: number;
  opened_at: number | null;
  judge_note: string;
  created_at: number;
  reviewed_at: number | null;
  nickname: string;
  avatar: string;
}

export interface ListFilter {
  sort: 'new' | 'hot';
  side?: Stone;
  rule?: PuzzleRule;
  kind?: PuzzleKind;
  /** plain 是 15 路的题，fun 是趣味 VCF */
  style?: 'plain' | 'fun';
  offset: number;
  limit: number;
}

const PUZZLE = `SELECT p.*, COALESCE(NULLIF(a.nickname, ''), '棋手') AS author FROM custom_puzzles p LEFT JOIN accounts a ON a.id = p.author_id`;
const ANSWER = `SELECT s.*, COALESCE(NULLIF(a.nickname, ''), '棋手') AS nickname, COALESCE(a.avatar, '') AS avatar FROM puzzle_answers s LEFT JOIN accounts a ON a.id = s.account_id`;

export function toPuzzle(r: PuzzleRow, uid: string | null): CustomPuzzle {
  const mine = r.author_id === uid;
  return {
    id: r.id,
    author: r.author,
    mine,
    rule: r.rule,
    side: r.side,
    kind: r.kind,
    board: r.board,
    black: r.black,
    white: r.white,
    title: r.title || `${r.author}出的题`,
    note: r.note,
    status: r.status,
    likes: r.likes,
    answers: r.answers,
    pending: mine ? r.pending : 0,
    publishedAt: r.published_at,
  };
}

export function toAnswer(r: AnswerRow, uid: string): PuzzleAnswer {
  return {
    id: r.id,
    puzzleId: r.puzzle_id,
    nickname: r.nickname,
    avatar: r.avatar,
    mine: r.account_id === uid,
    moves: r.moves,
    verdict: r.verdict,
    line: r.review_line,
    seen: !!r.seen,
    opened: r.opened_at !== null,
    note: r.judge_note,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
  };
}

export class PuzzleStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS custom_puzzles (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        rule TEXT NOT NULL,
        side TEXT NOT NULL,
        black TEXT NOT NULL,
        white TEXT NOT NULL,
        pos_key TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        likes INTEGER NOT NULL DEFAULT 0,
        answers INTEGER NOT NULL DEFAULT 0,
        pending INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        published_at INTEGER NOT NULL,
        board TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS custom_puzzles_author ON custom_puzzles(author_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS custom_puzzles_new ON custom_puzzles(status, published_at DESC);
      CREATE INDEX IF NOT EXISTS custom_puzzles_hot ON custom_puzzles(status, likes DESC);
      CREATE INDEX IF NOT EXISTS custom_puzzles_pos ON custom_puzzles(pos_key, rule, status);
      CREATE TABLE IF NOT EXISTS puzzle_answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        puzzle_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        moves TEXT NOT NULL,
        verdict TEXT NOT NULL DEFAULT '',
        review_line TEXT NOT NULL DEFAULT '',
        seen INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        reviewed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS puzzle_answers_puzzle ON puzzle_answers(puzzle_id, verdict, created_at);
      CREATE INDEX IF NOT EXISTS puzzle_answers_account ON puzzle_answers(account_id, created_at DESC);
    `);
    const cols = db.prepare('PRAGMA table_info(custom_puzzles)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'board')) db.exec(`ALTER TABLE custom_puzzles ADD COLUMN board TEXT NOT NULL DEFAULT ''`);
    // 题型：以前出的题都是只摆自己一方的，算 VCF
    if (!cols.some((c) => c.name === 'kind')) db.exec(`ALTER TABLE custom_puzzles ADD COLUMN kind TEXT NOT NULL DEFAULT 'vcf'`);
    const answerCols = db.prepare('PRAGMA table_info(puzzle_answers)').all() as { name: string }[];
    if (!answerCols.some((c) => c.name === 'opened_at')) db.exec('ALTER TABLE puzzle_answers ADD COLUMN opened_at INTEGER');
    if (!answerCols.some((c) => c.name === 'judge_note')) db.exec(`ALTER TABLE puzzle_answers ADD COLUMN judge_note TEXT NOT NULL DEFAULT ''`);
  }

  private tx(f: () => void): void {
    this.db.exec('BEGIN');
    try {
      f();
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  get(id: string): PuzzleRow | null {
    return (this.db.prepare(`${PUZZLE} WHERE p.id = ?`).get(id) as unknown as PuzzleRow | undefined) ?? null;
  }

  /** 广场上还挂着的同一局面（旋转、镜像后一样，规则也一样）的题号 */
  findOpen(posKey: string, rule: PuzzleRule): string | null {
    const r = this.db.prepare(`SELECT id FROM custom_puzzles WHERE pos_key = ? AND rule = ? AND status = 'open' LIMIT 1`).get(posKey, rule) as { id: string } | undefined;
    return r ? r.id : null;
  }

  countSince(authorId: string, since: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM custom_puzzles WHERE author_id = ? AND created_at >= ?').get(authorId, since) as { c: number }).c;
  }

  insert(p: { id: string; authorId: string; rule: PuzzleRule; side: Stone; kind: PuzzleKind; board: string; black: string; white: string; posKey: string; title: string; note: string; at: number }): void {
    this.db
      .prepare(`INSERT INTO custom_puzzles (id, author_id, rule, side, kind, black, white, pos_key, title, note, status, created_at, published_at, board) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`)
      .run(p.id, p.authorId, p.rule, p.side, p.kind, p.black, p.white, p.posKey, p.title, p.note, p.at, p.at, p.board);
  }

  /** 广场列表 */
  list(f: ListFilter): PuzzleRow[] {
    const where = [`p.status = 'open'`];
    const args: (string | number)[] = [];
    if (f.side) {
      where.push('p.side = ?');
      args.push(f.side);
    }
    if (f.rule) {
      where.push('p.rule = ?');
      args.push(f.rule);
    }
    if (f.kind) {
      where.push('p.kind = ?');
      args.push(f.kind);
    }
    if (f.style) where.push(f.style === 'fun' ? `p.board <> ''` : `p.board = ''`);
    const order = f.sort === 'hot' ? 'p.likes DESC, p.published_at DESC' : 'p.published_at DESC';
    return this.db.prepare(`${PUZZLE} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, f.limit, f.offset) as unknown as PuzzleRow[];
  }

  /** 后台：全部题，最新的在前 */
  listAll(limit: number, offset: number): PuzzleRow[] {
    return this.db.prepare(`${PUZZLE} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`).all(limit, offset) as unknown as PuzzleRow[];
  }

  /** 我出的题：有待批改的在前 */
  listByAuthor(uid: string): PuzzleRow[] {
    return this.db.prepare(`${PUZZLE} WHERE p.author_id = ? ORDER BY p.pending > 0 DESC, p.created_at DESC LIMIT 500`).all(uid) as unknown as PuzzleRow[];
  }

  /** open 时同时更新发布时间 */
  /** 删掉一道题和它收到的答案 */
  remove(id: string): void {
    this.db.prepare('DELETE FROM puzzle_answers WHERE puzzle_id = ?').run(id);
    this.db.prepare('DELETE FROM custom_puzzles WHERE id = ?').run(id);
  }

  /** 删掉所有玩家出的题和答案，返回删了几道题 */
  removeAll(): number {
    this.db.prepare('DELETE FROM puzzle_answers').run();
    return Number(this.db.prepare('DELETE FROM custom_puzzles').run().changes);
  }

  setStatus(id: string, status: PuzzleStatus, now: number): void {
    if (status === 'open') this.db.prepare(`UPDATE custom_puzzles SET status = 'open', published_at = ? WHERE id = ?`).run(now, id);
    else this.db.prepare('UPDATE custom_puzzles SET status = ? WHERE id = ?').run(status, id);
  }

  like(id: string): void {
    this.db.prepare('UPDATE custom_puzzles SET likes = likes + 1 WHERE id = ?').run(id);
  }

  /** 下架 before 之前发布的题，返回下架了几道 */
  cleanup(before: number): number {
    return Number(this.db.prepare(`UPDATE custom_puzzles SET status = 'off' WHERE status = 'open' AND published_at < ?`).run(before).changes);
  }

  answer(id: number): AnswerRow | null {
    return (this.db.prepare(`${ANSWER} WHERE s.id = ?`).get(id) as unknown as AnswerRow | undefined) ?? null;
  }

  /** 某人在某题交过的答案，最新的在前 */
  answersOf(puzzleId: string, uid: string): AnswerRow[] {
    return this.db.prepare(`${ANSWER} WHERE s.puzzle_id = ? AND s.account_id = ? ORDER BY s.id DESC`).all(puzzleId, uid) as unknown as AnswerRow[];
  }

  /** 一道题在某个批改状态下的答案，最新的在前 */
  answersByVerdict(puzzleId: string, verdict: PuzzleVerdict, limit: number, offset: number): AnswerRow[] {
    return this.db.prepare(`${ANSWER} WHERE s.puzzle_id = ? AND s.verdict = ? ORDER BY s.created_at DESC LIMIT ? OFFSET ?`).all(puzzleId, verdict, limit, offset) as unknown as AnswerRow[];
  }

  answerCounts(puzzleId: string): Record<Exclude<PuzzleVerdict, ''> | 'pending', number> {
    const out = { pending: 0, ok: 0, partial: 0, mixed: 0, wrong: 0 };
    for (const r of this.db.prepare('SELECT verdict, COUNT(*) AS c FROM puzzle_answers WHERE puzzle_id = ? GROUP BY verdict').all(puzzleId) as { verdict: PuzzleVerdict; c: number }[]) {
      out[r.verdict || 'pending'] = r.c;
    }
    return out;
  }

  /** 我交的答案：新批回的在前 */
  listByAccount(uid: string): AnswerRow[] {
    return this.db.prepare(`${ANSWER} WHERE s.account_id = ? ORDER BY (s.verdict <> '' AND s.seen = 0) DESC, s.created_at DESC LIMIT 500`).all(uid) as unknown as AnswerRow[];
  }

  /** judged：系统当场判好的（VCF 题），不算待批改，做题人当场就看到了 */
  addAnswer(puzzleId: string, uid: string, moves: string, now: number, judged?: { verdict: 'ok' | 'wrong'; note: string }): number {
    let id = 0;
    this.tx(() => {
      id = judged
        ? Number(this.db.prepare('INSERT INTO puzzle_answers (puzzle_id, account_id, moves, verdict, judge_note, seen, created_at, reviewed_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').run(puzzleId, uid, moves, judged.verdict, judged.note, now, now).lastInsertRowid)
        : Number(this.db.prepare('INSERT INTO puzzle_answers (puzzle_id, account_id, moves, created_at) VALUES (?, ?, ?, ?)').run(puzzleId, uid, moves, now).lastInsertRowid);
      this.db.prepare(`UPDATE custom_puzzles SET answers = answers + 1, pending = pending + ${judged ? 0 : 1} WHERE id = ?`).run(puzzleId);
    });
    return id;
  }

  /** 做题人在出题人点开之前改答案 */
  editAnswer(id: number, moves: string, now: number): void {
    this.db.prepare('UPDATE puzzle_answers SET moves = ?, created_at = ? WHERE id = ? AND opened_at IS NULL').run(moves, now, id);
  }

  /** 出题人点开了这份答案：之后做题人不能改 */
  markOpened(id: number, now: number): void {
    this.db.prepare('UPDATE puzzle_answers SET opened_at = ? WHERE id = ? AND opened_at IS NULL').run(now, id);
  }

  review(answer: AnswerRow, verdict: Exclude<PuzzleVerdict, ''>, line: string, now: number): void {
    this.tx(() => {
      this.db.prepare('UPDATE puzzle_answers SET verdict = ?, review_line = ?, reviewed_at = ? WHERE id = ?').run(verdict, line, now, answer.id);
      this.db.prepare('UPDATE custom_puzzles SET pending = pending - 1 WHERE id = ?').run(answer.puzzle_id);
    });
  }

  markSeen(id: number): void {
    this.db.prepare('UPDATE puzzle_answers SET seen = 1 WHERE id = ?').run(id);
  }

  badges(uid: string): PuzzleBadges {
    const a = this.db.prepare('SELECT COALESCE(SUM(pending), 0) AS n FROM custom_puzzles WHERE author_id = ?').get(uid) as { n: number };
    const b = this.db.prepare(`SELECT COUNT(*) AS n FROM puzzle_answers WHERE account_id = ? AND verdict <> '' AND seen = 0`).get(uid) as { n: number };
    return { toReview: a.n, newResults: b.n };
  }
}
