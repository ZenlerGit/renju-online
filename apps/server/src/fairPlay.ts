import type { DatabaseSync } from 'node:sqlite';
import { judgeFair, type FairConfig, type FairPair, type FairPlayer, type FairReport, type FairVerdict, type GameResult, type TeamId } from '@renju/core';

type Teams = [string[], string[]];
interface Row {
  at: number;
  teams: string;
  winner: TeamId | null;
  verdict: string;
}

/** 最近几天用过的网络和浏览器算这个人的设备 */
const DEVICE_MS = 7 * 86_400_000;
/** 后台最多看几对 */
const PAIRS = 100;

const hasBot = (v: FairVerdict) => Object.values(v.shares).some((s) => s.why.includes('bot'));

/** 防刷：替 judgeFair 查齐资料，判断完存下来，给后台看 */
export class FairPlay {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** 一局排位下完时调用一次；humans 之外的都是机器人，games 是这个人以前算过几局分 */
  judge(game: { id: string; roster: Teams; result: GameResult; moves: number }, humans: readonly string[], games: (id: string) => number, cfg: FairConfig): FairVerdict {
    const at = Date.now();
    const player = (id: string): FairPlayer => {
      if (!humans.includes(id)) return { id, bot: true, games: 0 };
      return { id, games: games(id), email: this.email(id), ...(cfg.sameDevice ? { devices: this.devices(id, at) } : {}) };
    };
    const past = this.rows(at - cfg.repeatHours * 3_600_000)
      .filter((r) => !hasBot(JSON.parse(r.verdict) as FairVerdict))
      .map((r) => ({ at: r.at, teams: JSON.parse(r.teams) as Teams }));
    const verdict = judgeFair({ teams: [game.roster[0].map(player), game.roster[1].map(player)], result: game.result, moves: game.moves, at, past }, cfg);
    this.db
      .prepare('INSERT OR REPLACE INTO fair_games (game_id, at, teams, winner, verdict) VALUES (?, ?, ?, ?, ?)')
      .run(game.id, at, JSON.stringify(game.roster), game.result.kind === 'win' ? game.result.winner : null, JSON.stringify(verdict));
    return verdict;
  }

  /** 删掉 before 之前的记录，返回删了几条 */
  cleanup(before: number): number {
    return Number(this.db.prepare('DELETE FROM fair_games WHERE at < ?').run(before).changes);
  }

  /** 从 from 起的情况；一对人里打过折、提前退过、被标过的才列出来 */
  report(from: number): FairReport {
    const out: FairReport = { games: 0, bot: 0, cut: 0, early: 0, pairs: [] };
    const pairs = new Map<string, FairPair>();
    for (const r of this.rows(from)) {
      const teams = JSON.parse(r.teams) as Teams;
      const v = JSON.parse(r.verdict) as FairVerdict;
      const cut = (ids: string[]) => ids.some((id) => (v.shares[id]?.weight ?? 1) < 1);
      out.games++;
      if (v.early !== null) out.early++;
      if (hasBot(v)) {
        out.bot++;
        continue;
      }
      if (cut(teams.flat())) out.cut++;
      for (const x of teams[0]) {
        for (const y of teams[1]) {
          const flip = x > y;
          const [a, b] = flip ? [y, x] : [x, y];
          const p = pairs.get(`${a} ${b}`) ?? { a, b, names: ['', ''], games: 0, wins: [0, 0], early: [0, 0], cut: 0, marks: [], last: 0 };
          pairs.set(`${a} ${b}`, p);
          const side = (t: TeamId) => (flip ? 1 - t : t) as TeamId;
          p.games++;
          p.last = Math.max(p.last, r.at);
          if (r.winner !== null) p.wins[side(r.winner)]++;
          if (v.early !== null) p.early[side(v.early)]++;
          if (cut([a, b])) p.cut++;
          for (const m of v.marks) if ([m.a, m.b].includes(a) && [m.a, m.b].includes(b) && !p.marks.includes(m.why)) p.marks.push(m.why);
        }
      }
    }
    const name = this.db.prepare('SELECT nickname FROM accounts WHERE id = ?');
    const nameOf = (id: string) => (name.get(id) as { nickname: string } | undefined)?.nickname || id.slice(0, 8);
    out.pairs = [...pairs.values()]
      .filter((p) => p.marks.length || p.cut || p.early[0] || p.early[1])
      .sort((x, y) => y.marks.length - x.marks.length || y.cut - x.cut || y.last - x.last)
      .slice(0, PAIRS)
      .map((p) => ({ ...p, names: [nameOf(p.a), nameOf(p.b)] }));
    return out;
  }

  private rows(from: number): Row[] {
    return this.db.prepare('SELECT at, teams, winner, verdict FROM fair_games WHERE at >= ? ORDER BY at').all(from) as unknown as Row[];
  }

  private email(id: string): string | null {
    return (this.db.prepare(`SELECT value FROM identities WHERE account_id = ? AND kind = 'email'`).get(id) as { value: string } | undefined)?.value ?? null;
  }

  private devices(id: string, now: number): string[] {
    const rows = this.db.prepare('SELECT DISTINCT ip, ua FROM user_events WHERE user_id = ? AND at >= ? AND ip IS NOT NULL AND ua IS NOT NULL').all(id, now - DEVICE_MS) as { ip: string; ua: string }[];
    return rows.map((r) => `${r.ip} ${r.ua}`);
  }
}
