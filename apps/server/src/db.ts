import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ChatMessage, GameConfig, GameRecord } from '@renju/core';
import { PuzzleStore } from './puzzleStore.ts';
import { LearnStore } from './learn/store.ts';
import { Perms } from './perms.ts';
import { LoginStore } from './account/loginStore.ts';
import { NewsStore } from './newsStore.ts';
import { MatchStore } from './match/store.ts';
import { PersonaStore } from './match/personaStore.ts';

/**
 * 持久化：房间永不删除，每局单独保存（第 1 阶段起就存，供复盘与棋谱使用）。
 * 使用 Node 内置的 SQLite，无需安装数据库或原生依赖。
 */

export interface RoomRow {
  id: string;
  hostId: string;
  config: GameConfig;
  gamesPlayed: number;
  createdAt: number;
}

export interface FeedbackRow {
  id: number;
  at: number;
  userId: string | null;
  nickname: string;
  text: string;
  hidden: boolean;
  adopted: boolean;
  /** 为了解锁学习里哪一把锁提的（目录的键） */
  unlock?: string;
}

const ADOPTED = "EXISTS (SELECT 1 FROM grants g WHERE g.source = 'feedback' AND g.ref = CAST(f.id AS TEXT) AND g.revoked IS NULL)";

export class Store {
  private db: DatabaseSync;
  /** 玩家自己出的题和答案 */
  readonly puzzles: PuzzleStore;
  readonly learn: LearnStore;
  readonly perms: Perms;
  /** 绑邮箱、设备、棋谱同步 */
  readonly login: LoginStore;
  /** 首页资讯 */
  readonly news: NewsStore;
  /** 匹配记录和段位分 */
  readonly match: MatchStore;
  readonly personas: PersonaStore;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        host_id TEXT NOT NULL,
        config TEXT NOT NULL,
        games_played INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_active INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        config TEXT NOT NULL,
        roster TEXT NOT NULL,
        nicknames TEXT NOT NULL,
        actions TEXT NOT NULL,
        result TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS games_room ON games(room_id, number);
      CREATE TABLE IF NOT EXISTS chat (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL,
        game_id TEXT,
        channel TEXT NOT NULL,
        user_id TEXT,
        nickname TEXT NOT NULL,
        text TEXT NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_room ON chat(room_id, id);
      CREATE TABLE IF NOT EXISTS site_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        version INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS site_config_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        by TEXT NOT NULL,
        summary TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT,
        nickname TEXT NOT NULL,
        text TEXT NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event TEXT NOT NULL,
        user_id TEXT,
        nickname TEXT,
        room_id TEXT,
        mode TEXT,
        detail TEXT,
        ip TEXT,
        ua TEXT,
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS user_events_at ON user_events(at DESC);
      CREATE INDEX IF NOT EXISTS user_events_user ON user_events(user_id, at DESC);
      CREATE TABLE IF NOT EXISTS user_events_daily (
        day TEXT NOT NULL,
        event TEXT NOT NULL,
        ui_mode TEXT NOT NULL DEFAULT '',
        n INTEGER NOT NULL,
        users INTEGER NOT NULL,
        PRIMARY KEY (day, event, ui_mode)
      );
      CREATE TABLE IF NOT EXISTS analysis (
        key TEXT PRIMARY KEY,
        points TEXT NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS game_analysis (
        game_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        nickname TEXT NOT NULL,
        avatar TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        merged_into TEXT,
        password_hash TEXT
      );
      CREATE TABLE IF NOT EXISTS identities (
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        account_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used INTEGER NOT NULL,
        PRIMARY KEY (kind, value)
      );
      CREATE INDEX IF NOT EXISTS identities_account ON identities(account_id);
      CREATE TABLE IF NOT EXISTS game_players (
        game_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        team INTEGER NOT NULL,
        PRIMARY KEY (game_id, account_id)
      );
      CREATE INDEX IF NOT EXISTS game_players_account ON game_players(account_id, game_id);
    `);
    this.puzzles = new PuzzleStore(this.db);
    this.learn = new LearnStore(this.db);
    this.perms = new Perms(this.db);
    this.login = new LoginStore(this.db);
    this.news = new NewsStore(this.db);
    this.match = new MatchStore(this.db);
    this.personas = new PersonaStore(this.db);
    this.backfillGamePlayers();
    const cols = this.db.prepare('PRAGMA table_info(user_events)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'ui_mode')) this.db.exec('ALTER TABLE user_events ADD COLUMN ui_mode TEXT');
    const fcols = this.db.prepare('PRAGMA table_info(feedback)').all() as { name: string }[];
    if (!fcols.some((c) => c.name === 'hidden')) this.db.exec('ALTER TABLE feedback ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
    if (!fcols.some((c) => c.name === 'unlock')) this.db.exec('ALTER TABLE feedback ADD COLUMN unlock TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS feedback_user ON feedback (user_id)');
  }

  /** 启动时把历史 games.roster 里非机器人玩家补进 game_players（只新增，不改 games） */
  private backfillGamePlayers(): void {
    const count = (this.db.prepare('SELECT COUNT(*) AS c FROM game_players').get() as { c: number }).c;
    if (count > 0) return;
    const rows = this.db.prepare('SELECT id, roster FROM games').all() as { id: string; roster: string }[];
    if (rows.length === 0) return;
    const insert = this.db.prepare('INSERT OR IGNORE INTO game_players (game_id, account_id, team) VALUES (?, ?, ?)');
    for (const r of rows) {
      try {
        const roster = JSON.parse(r.roster) as [string[], string[]];
        for (const team of [0, 1] as const) {
          for (const id of roster[team] ?? []) {
            if (id && !id.startsWith('bot:')) insert.run(r.id, id, team);
          }
        }
      } catch {
        /* 跳过异常记录 */
      }
    }
  }

  hasAccount(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id);
  }

  getAccount(id: string): { id: string; nickname: string; avatar: string } | null {
    const r = this.db.prepare('SELECT id, nickname, avatar FROM accounts WHERE id = ?').get(id) as
      | { id: string; nickname: string; avatar: string }
      | undefined;
    return r ? { id: String(r.id), nickname: String(r.nickname), avatar: String(r.avatar) } : null;
  }

  createAccount(row: { id: string; nickname: string; avatar: string; createdAt: number; lastSeen: number }): void {
    this.db
      .prepare('INSERT OR IGNORE INTO accounts (id, nickname, avatar, created_at, last_seen) VALUES (?, ?, ?, ?, ?)')
      .run(row.id, row.nickname, row.avatar, row.createdAt, row.lastSeen);
  }

  updateAccountProfile(id: string, nickname: string, avatar: string, lastSeen: number): void {
    this.db
      .prepare('UPDATE accounts SET nickname = ?, avatar = ?, last_seen = ? WHERE id = ?')
      .run(nickname, avatar, lastSeen, id);
  }

  addIdentity(row: { kind: string; value: string; accountId: string; createdAt: number; lastUsed: number }): void {
    this.db
      .prepare('INSERT INTO identities (kind, value, account_id, created_at, last_used) VALUES (?, ?, ?, ?, ?)')
      .run(row.kind, row.value, row.accountId, row.createdAt, row.lastUsed);
  }

  findAccountByIdentity(kind: string, value: string): string | null {
    const r = this.db.prepare('SELECT account_id FROM identities WHERE kind = ? AND value = ?').get(kind, value) as
      | { account_id: string }
      | undefined;
    return r ? String(r.account_id) : null;
  }

  accountHasIdentityKind(accountId: string, kind: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM identities WHERE account_id = ? AND kind = ? LIMIT 1').get(accountId, kind);
  }

  lastUsedOf(kind: string, value: string): number {
    const r = this.db.prepare('SELECT last_used FROM identities WHERE kind = ? AND value = ?').get(kind, value) as { last_used: number } | undefined;
    return r?.last_used ?? 0;
  }

  touchIdentity(kind: string, value: string, lastUsed: number): void {
    this.db.prepare('UPDATE identities SET last_used = ? WHERE kind = ? AND value = ?').run(lastUsed, kind, value);
  }

  /** 我的对局统计（只算自己在座位上、已结束的对局） */
  getPlayerStats(accountId: string): { total: number; wins: number; losses: number; draws: number } {
    const rows = this.db
      .prepare(
        `SELECT g.result, gp.team
         FROM game_players gp
         JOIN games g ON g.id = gp.game_id
         WHERE gp.account_id = ? AND g.result IS NOT NULL`,
      )
      .all(accountId) as { result: string; team: number }[];
    let wins = 0;
    let losses = 0;
    let draws = 0;
    for (const r of rows) {
      try {
        const res = JSON.parse(r.result) as { kind: string; winner?: number };
        if (res.kind === 'draw') draws++;
        else if (res.kind === 'win') {
          if (res.winner === r.team) wins++;
          else losses++;
        }
      } catch {
        /* 跳过异常记录 */
      }
    }
    return { total: wins + losses + draws, wins, losses, draws };
  }

  /** 我的对局记录（分页，按 started_at 倒序） */
  listPlayerGames(accountId: string, opts: { before?: number; limit?: number } = {}) {
    const limit = opts.limit ?? 20;
    const rows = (opts.before != null
      ? this.db
          .prepare(
            `SELECT g.*, gp.team AS my_team
             FROM game_players gp
             JOIN games g ON g.id = gp.game_id
             WHERE gp.account_id = ? AND g.started_at < ?
             ORDER BY g.started_at DESC
             LIMIT ?`,
          )
          .all(accountId, opts.before, limit)
      : this.db
          .prepare(
            `SELECT g.*, gp.team AS my_team
             FROM game_players gp
             JOIN games g ON g.id = gp.game_id
             WHERE gp.account_id = ?
             ORDER BY g.started_at DESC
             LIMIT ?`,
          )
          .all(accountId, limit)) as (Record<string, unknown> & { my_team: number })[];
    const analyzed = this.analyzedGames(rows.map((r) => String(r.id)));
    return rows.map((r) => {
      const rec = this.toRecord(r);
      const myTeam = Number(r.my_team) as 0 | 1;
      const oppTeam = myTeam === 0 ? 1 : 0;
      const mates = (rec.roster[myTeam] ?? []).filter((id) => id && id !== accountId).map((id) => rec.nicknames[id] ?? (id.startsWith('bot:') ? '机器人' : '棋手'));
      const opps = (rec.roster[oppTeam] ?? []).filter(Boolean).map((id) => rec.nicknames[id] ?? (id.startsWith('bot:') ? '机器人' : '棋手'));
      return {
        id: rec.id,
        roomId: rec.roomId,
        number: rec.number,
        rule: rec.config.rule,
        teamSizes: rec.config.teamSizes,
        myTeam,
        moves: rec.actions.length,
        result: rec.result,
        startedAt: rec.startedAt,
        endedAt: rec.endedAt,
        teammates: mates,
        opponents: opps,
        analyzed: analyzed.has(rec.id),
      };
    });
  }

  /** 复盘局面分析的结果（见 analysis.ts） */
  getAnalysis(key: string): string | null {
    const r = this.db.prepare('SELECT points FROM analysis WHERE key = ?').get(key) as { points: string } | undefined;
    return r ? r.points : null;
  }

  putAnalysis(key: string, points: string): void {
    this.db
      .prepare('INSERT INTO analysis (key, points, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET points = excluded.points, at = excluded.at')
      .run(key, points, Date.now());
  }

  /** 历史对局的整盘分析（紧凑格式，见 packages/core 的 gameAnalysis.ts），只存有人分析过的盘 */
  getGameAnalysis(gameId: string): string | null {
    const r = this.db.prepare('SELECT data FROM game_analysis WHERE game_id = ?').get(gameId) as { data: string } | undefined;
    return r ? r.data : null;
  }

  putGameAnalysis(gameId: string, data: string): void {
    this.db
      .prepare('INSERT INTO game_analysis (game_id, data, at) VALUES (?, ?, ?) ON CONFLICT(game_id) DO UPDATE SET data = excluded.data, at = excluded.at')
      .run(gameId, data, Date.now());
  }

  /** 这些对局里哪些分析过 */
  analyzedGames(ids: readonly string[]): Set<string> {
    if (ids.length === 0) return new Set();
    const rows = this.db.prepare(`SELECT game_id FROM game_analysis WHERE game_id IN (${ids.map(() => '?').join(',')})`).all(...ids) as { game_id: string }[];
    return new Set(rows.map((r) => r.game_id));
  }

  roomExists(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(id);
  }

  insertRoom(row: RoomRow): void {
    this.db
      .prepare('INSERT INTO rooms (id, host_id, config, games_played, created_at, last_active) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, row.hostId, JSON.stringify(row.config), row.gamesPlayed, row.createdAt, row.createdAt);
  }

  getRoom(id: string): RoomRow | null {
    const r = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      hostId: String(r.host_id),
      config: JSON.parse(String(r.config)) as GameConfig,
      gamesPlayed: Number(r.games_played),
      createdAt: Number(r.created_at),
    };
  }

  updateRoom(id: string, fields: { hostId: string; config: GameConfig; gamesPlayed: number }): void {
    this.db
      .prepare('UPDATE rooms SET host_id = ?, config = ?, games_played = ?, last_active = ? WHERE id = ?')
      .run(fields.hostId, JSON.stringify(fields.config), fields.gamesPlayed, Date.now(), id);
  }

  saveGame(g: GameRecord): void {
    const prev = this.db.prepare('SELECT result FROM games WHERE id = ?').get(g.id) as { result: string | null } | undefined;
    this.db
      .prepare(
        `INSERT INTO games (id, room_id, number, config, roster, nicknames, actions, result, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET nicknames = excluded.nicknames, actions = excluded.actions, result = excluded.result, ended_at = excluded.ended_at`,
      )
      .run(
        g.id,
        g.roomId,
        g.number,
        JSON.stringify(g.config),
        JSON.stringify(g.roster),
        JSON.stringify(g.nicknames),
        JSON.stringify(g.actions),
        g.result ? JSON.stringify(g.result) : null,
        g.startedAt,
        g.endedAt,
      );
    const players = [...g.roster[0], ...g.roster[1]].filter((id): id is string => !!id && !id.startsWith('bot:'));
    const insertGp = this.db.prepare('INSERT OR IGNORE INTO game_players (game_id, account_id, team) VALUES (?, ?, ?)');
    for (const team of [0, 1] as const) {
      for (const id of g.roster[team] ?? []) {
        if (id && !id.startsWith('bot:')) insertGp.run(g.id, id, team);
      }
    }
    this.login.settleGame(players);
    const mode = g.config.rule;
    if (!prev) {
      this.addUserEvent({
        event: 'game_start',
        userId: players[0] ?? null,
        nickname: players[0] ? (g.nicknames[players[0]] ?? null) : null,
        roomId: g.roomId,
        mode,
        detail: JSON.stringify({
          gameNumber: g.number,
          humanCount: players.length,
          teamSizes: g.config.teamSizes,
          opening: g.config.opening,
          mainTimeSec: g.config.clock.gameSeconds,
          moveTimeSec: g.config.clock.moveSeconds,
        }),
        ip: null,
        ua: null,
        at: g.startedAt,
      });
    }
    if (g.result && (!prev || prev.result == null)) {
      const durationSec = g.endedAt ? Math.max(0, Math.round((g.endedAt - g.startedAt) / 1000)) : null;
      this.addUserEvent({
        event: 'game_end',
        userId: players[0] ?? null,
        nickname: players[0] ? (g.nicknames[players[0]] ?? null) : null,
        roomId: g.roomId,
        mode,
        detail: JSON.stringify({
          gameNumber: g.number,
          winner: g.result.kind === 'win' ? g.result.winner : null,
          reason: g.result.reason,
          moves: g.actions.length,
          durationSec,
          humanCount: players.length,
        }),
        ip: null,
        ua: null,
        at: g.endedAt ?? Date.now(),
      });
    }
  }

  private toRecord(r: Record<string, unknown>): GameRecord {
    return {
      id: String(r.id),
      roomId: String(r.room_id),
      number: Number(r.number),
      config: JSON.parse(String(r.config)),
      roster: JSON.parse(String(r.roster)),
      nicknames: JSON.parse(String(r.nicknames)),
      actions: JSON.parse(String(r.actions)),
      result: r.result ? JSON.parse(String(r.result)) : null,
      startedAt: Number(r.started_at),
      endedAt: r.ended_at == null ? null : Number(r.ended_at),
    };
  }

  /** 房间里最近的一局（进行中或已结束）。 */
  latestGame(roomId: string): GameRecord | null {
    const r = this.db.prepare('SELECT * FROM games WHERE room_id = ? ORDER BY number DESC LIMIT 1').get(roomId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.toRecord(r) : null;
  }

  /** 按 id 取一局（分享链接用，不限房间、不限最近多少局） */
  getGame(id: string): GameRecord | null {
    const r = this.db.prepare('SELECT * FROM games WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? this.toRecord(r) : null;
  }

  listGames(roomId: string, limit = 50): GameRecord[] {
    const rows = this.db.prepare('SELECT * FROM games WHERE room_id = ? ORDER BY number DESC LIMIT ?').all(roomId, limit) as Record<
      string,
      unknown
    >[];
    return rows.map((r) => this.toRecord(r));
  }

  /** 保存一条聊天，返回带 id 的消息。聊天记录跟对局一起保存（game_id）。 */
  addChat(roomId: string, m: Omit<ChatMessage, 'id'>): ChatMessage {
    const r = this.db
      .prepare('INSERT INTO chat (room_id, game_id, channel, user_id, nickname, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(roomId, m.gameId, m.channel, m.userId, m.nickname, m.text, m.at);
    return { ...m, id: Number(r.lastInsertRowid) };
  }

  recentChat(roomId: string, limit: number): ChatMessage[] {
    const rows = this.db.prepare('SELECT * FROM chat WHERE room_id = ? ORDER BY id DESC LIMIT ?').all(roomId, limit) as Record<string, unknown>[];
    return rows.reverse().map((r) => ({
      id: Number(r.id),
      channel: String(r.channel) as ChatMessage['channel'],
      userId: r.user_id == null ? null : String(r.user_id),
      nickname: String(r.nickname),
      text: String(r.text),
      at: Number(r.at),
      gameId: r.game_id == null ? null : String(r.game_id),
    }));
  }

  // ---------- 站点配置（管理后台） ----------

  /** 当前站点配置（原始 JSON，未补齐）；从没保存过返回 null */
  getSiteConfig(): { json: unknown; version: number; updatedAt: number } | null {
    const r = this.db.prepare('SELECT * FROM site_config WHERE id = 1').get() as Record<string, unknown> | undefined;
    if (!r) return null;
    try {
      return { json: JSON.parse(String(r.json)), version: Number(r.version), updatedAt: Number(r.updated_at) };
    } catch {
      return null;
    }
  }

  /** 保存整份配置并写一条修改记录 */
  saveSiteConfig(config: unknown, by: string, summary: string): { version: number; logId: number } {
    const json = JSON.stringify(config);
    const now = Date.now();
    const version = (this.getSiteConfig()?.version ?? 0) + 1;
    this.db
      .prepare(
        'INSERT INTO site_config (id, json, version, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, version = excluded.version, updated_at = excluded.updated_at',
      )
      .run(json, version, now);
    const r = this.db.prepare('INSERT INTO site_config_log (at, by, summary, json) VALUES (?, ?, ?, ?)').run(now, by, summary, json);
    return { version, logId: Number(r.lastInsertRowid) };
  }

  listSiteLog(limit = 50): { id: number; at: number; by: string; summary: string }[] {
    const rows = this.db.prepare('SELECT id, at, by, summary FROM site_config_log ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), by: String(r.by), summary: String(r.summary) }));
  }

  getSiteLog(id: number): { id: number; at: number; by: string; summary: string; json: unknown } | null {
    const r = this.db.prepare('SELECT * FROM site_config_log WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return { id: Number(r.id), at: Number(r.at), by: String(r.by), summary: String(r.summary), json: JSON.parse(String(r.json)) };
  }

  /** 玩家意见反馈（只追加，后台只读）；unlock 是为了解锁学习里哪一把锁提的（目录的键） */
  addFeedback(row: { userId: string | null; nickname: string; text: string; at: number; unlock?: string | null }): void {
    this.db.prepare('INSERT INTO feedback (user_id, nickname, text, at, unlock) VALUES (?, ?, ?, ?, ?)').run(row.userId, row.nickname, row.text, row.at, row.unlock ?? null);
  }

  /** 后台看全部反馈（含已隐藏的）；adoptedOnly 只看采纳了的。采纳就是凭这条反馈发过权限，没有收回 */
  listFeedback(adoptedOnly = false, limit = 200): FeedbackRow[] {
    const rows = this.db.prepare(`SELECT * FROM (SELECT f.id, f.at, f.user_id, f.nickname, f.text, f.hidden, f.unlock, ${ADOPTED} AS adopted FROM feedback f) ${adoptedOnly ? 'WHERE adopted' : ''} ORDER BY id DESC LIMIT ?`).all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), userId: r.user_id == null ? null : String(r.user_id), nickname: String(r.nickname), text: String(r.text), hidden: Number(r.hidden) === 1, adopted: Number(r.adopted) === 1, ...(r.unlock ? { unlock: String(r.unlock) } : {}) }));
  }

  /** 这条意见是谁写的、为了解哪把锁 */
  feedbackUser(id: number): { user: string; unlock: string | null } | null {
    const r = this.db.prepare('SELECT user_id, unlock FROM feedback WHERE id = ?').get(id) as { user_id: string | null; unlock: string | null } | undefined;
    return r?.user_id ? { user: r.user_id, unlock: r.unlock } : null;
  }

  /** 所有人看的反馈列表：没隐藏的，最新的在前；不带用户 ID。被采纳了只有本人看得到 */
  listPublicFeedback(me: string | null, limit = 100): { id: number; at: number; nickname: string; text: string; adopted?: true }[] {
    const rows = this.db.prepare(`SELECT f.id, f.at, f.nickname, f.text, f.user_id = ? AND ${ADOPTED} AS adopted FROM feedback f WHERE f.hidden = 0 ORDER BY f.id DESC LIMIT ?`).all(me, limit) as Record<string, unknown>[];
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), nickname: String(r.nickname), text: String(r.text), ...(Number(r.adopted) === 1 ? { adopted: true as const } : {}) }));
  }

  setFeedbackHidden(id: number, hidden: boolean): boolean {
    return this.db.prepare('UPDATE feedback SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id).changes > 0;
  }

  /** 用户行为日志（进站、建房、进房、开局等），只追加，后台只读 */
  addUserEvent(row: {
    event: string;
    userId: string | null;
    nickname: string | null;
    roomId: string | null;
    mode: string | null;
    uiMode?: string | null;
    detail: string | null;
    ip: string | null;
    ua: string | null;
    at: number;
  }): void {
    this.db
      .prepare('INSERT INTO user_events (event, user_id, nickname, room_id, mode, ui_mode, detail, ip, ua, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.event, row.userId, row.nickname, row.roomId, row.mode, row.uiMode ?? null, row.detail, row.ip, row.ua, row.at);
  }

  /** 把 before 之前的明细按天、事件、界面模式汇总进 user_events_daily，再删掉明细。返回删掉的条数。 */
  compactUserEvents(before: number): number {
    const rows = this.db
      .prepare(
        `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch', 'localtime') AS day, event, COALESCE(ui_mode, '') AS ui_mode,
                COUNT(*) AS n, COUNT(DISTINCT user_id) AS users
         FROM user_events WHERE at < ? GROUP BY day, event, ui_mode`,
      )
      .all(before) as { day: string; event: string; ui_mode: string; n: number; users: number }[];
    this.db.exec('BEGIN');
    try {
      const upsert = this.db.prepare(
        'INSERT INTO user_events_daily (day, event, ui_mode, n, users) VALUES (?, ?, ?, ?, ?) ON CONFLICT (day, event, ui_mode) DO UPDATE SET n = n + excluded.n, users = users + excluded.users',
      );
      for (const r of rows) upsert.run(r.day, r.event, r.ui_mode, Number(r.n), Number(r.users));
      const removed = this.db.prepare('DELETE FROM user_events WHERE at < ?').run(before);
      this.db.exec('COMMIT');
      return Number(removed.changes);
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  getEventSettings(): { autoCompact: boolean; retainDays: number } {
    const raw = this.getMeta('events.settings');
    const v = raw ? (JSON.parse(raw) as Partial<{ autoCompact: boolean; retainDays: number }>) : {};
    return { autoCompact: v.autoCompact === true, retainDays: Number.isInteger(v.retainDays) && v.retainDays! > 0 ? v.retainDays! : 30 };
  }

  setEventSettings(s: { autoCompact: boolean; retainDays: number }): void {
    this.setMeta('events.settings', JSON.stringify(s));
  }

  listUserEvents(opts: { limit?: number; event?: string; from?: number; to?: number } = {}): {
    id: number;
    event: string;
    userId: string | null;
    nickname: string | null;
    roomId: string | null;
    mode: string | null;
    uiMode: string | null;
    detail: string | null;
    ip: string | null;
    ua: string | null;
    at: number;
  }[] {
    const limit = opts.limit ?? 200;
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (opts.event) {
      where.push('event = ?');
      args.push(opts.event);
    }
    if (opts.from != null) {
      where.push('at >= ?');
      args.push(opts.from);
    }
    if (opts.to != null) {
      where.push('at <= ?');
      args.push(opts.to);
    }
    const sql = `SELECT * FROM user_events${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
    const rows = this.db.prepare(sql).all(...args, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      event: String(r.event),
      userId: r.user_id == null ? null : String(r.user_id),
      nickname: r.nickname == null ? null : String(r.nickname),
      roomId: r.room_id == null ? null : String(r.room_id),
      mode: r.mode == null ? null : String(r.mode),
      uiMode: r.ui_mode == null ? null : String(r.ui_mode),
      detail: r.detail == null ? null : String(r.detail),
      ip: r.ip == null ? null : String(r.ip),
      ua: r.ua == null ? null : String(r.ua),
      at: Number(r.at),
    }));
  }

  userEventStats(opts: { from?: number; to?: number } = {}): {
    visits: number;
    users: number;
    roomsCreated: number;
    gamesStarted: number;
    gamesEnded: number;
    endgamePlays: number;
    byMode: { mode: string; count: number }[];
    byUiMode: { uiMode: string; users: number; rooms: number; games: number }[];
    switches: { from: string; to: string; where: string; count: number }[];
    features: { event: string; count: number }[];
    byDay: { day: string; visits: number; rooms: number; games: number }[];
  } {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (opts.from != null) {
      where.push('at >= ?');
      args.push(opts.from);
    }
    if (opts.to != null) {
      where.push('at <= ?');
      args.push(opts.to);
    }
    const clause = (extra?: string) => {
      const parts = extra ? [...where, extra] : where;
      return parts.length ? ' WHERE ' + parts.join(' AND ') : '';
    };
    const num = (extra?: string) => Number((this.db.prepare(`SELECT COUNT(*) AS n FROM user_events${clause(extra)}`).get(...args) as { n: number } | undefined)?.n ?? 0);
    const distinctUsers = Number(
      (this.db.prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM user_events${clause('user_id IS NOT NULL')}`).get(...args) as { n: number } | undefined)?.n ?? 0,
    );
    const byModeRows = this.db
      .prepare(`SELECT COALESCE(mode, 'unknown') AS mode, COUNT(*) AS n FROM user_events${clause("event IN ('room_create', 'game_start')")} GROUP BY mode ORDER BY n DESC LIMIT 20`)
      .all(...args) as { mode: string; n: number }[];
    const dayRows = this.db
      .prepare(
        `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch', 'localtime') AS day,
                SUM(CASE WHEN event = 'visit' THEN 1 ELSE 0 END) AS visits,
                SUM(CASE WHEN event = 'room_create' THEN 1 ELSE 0 END) AS rooms,
                SUM(CASE WHEN event = 'game_start' THEN 1 ELSE 0 END) AS games
         FROM user_events${clause()}
         GROUP BY day
         ORDER BY day DESC
         LIMIT 31`,
      )
      .all(...args) as { day: string; visits: number; rooms: number; games: number }[];
    return {
      visits: num("event = 'visit'"),
      users: distinctUsers,
      roomsCreated: num("event = 'room_create'"),
      gamesStarted: num("event = 'game_start'"),
      gamesEnded: num("event = 'game_end'"),
      endgamePlays: num("event LIKE 'endgame_%'"),
      byMode: byModeRows.map((r) => ({ mode: String(r.mode), count: Number(r.n) })),
      byUiMode: this.uiModeStats(opts),
      switches: this.switchStats(opts),
      features: this.featureStats(opts),
      byDay: dayRows.map((r) => ({ day: String(r.day), visits: Number(r.visits), rooms: Number(r.rooms), games: Number(r.games) })),
    };
  }

  private rangeSql(opts: { from?: number; to?: number }, daily: boolean): { sql: string; args: (string | number)[] } {
    const parts: string[] = [];
    const args: (string | number)[] = [];
    const day = (ms: number) => `strftime('%Y-%m-%d', ? / 1000, 'unixepoch', 'localtime')`;
    if (opts.from != null) {
      parts.push(daily ? `day >= ${day(opts.from)}` : 'at >= ?');
      args.push(opts.from);
    }
    if (opts.to != null) {
      parts.push(daily ? `day <= ${day(opts.to)}` : 'at <= ?');
      args.push(opts.to);
    }
    return { sql: parts.length ? ' AND ' + parts.join(' AND ') : '', args };
  }

  private uiModeStats(opts: { from?: number; to?: number }): { uiMode: string; users: number; rooms: number; games: number }[] {
    const d = this.rangeSql(opts, false);
    const y = this.rangeSql(opts, true);
    const merged = new Map<string, { uiMode: string; users: number; rooms: number; games: number }>();
    const add = (m: string, users: number, rooms: number, games: number) => {
      const cur = merged.get(m) ?? { uiMode: m, users: 0, rooms: 0, games: 0 };
      cur.users += users;
      cur.rooms += rooms;
      cur.games += games;
      merged.set(m, cur);
    };
    const detail = this.db
      .prepare(
        `SELECT COALESCE(ui_mode, '') AS m, COUNT(DISTINCT user_id) AS users,
                SUM(CASE WHEN event = 'room_create' THEN 1 ELSE 0 END) AS rooms,
                SUM(CASE WHEN event = 'game_start' THEN 1 ELSE 0 END) AS games
         FROM user_events WHERE 1 = 1${d.sql} GROUP BY m`,
      )
      .all(...d.args) as { m: string; users: number; rooms: number; games: number }[];
    for (const r of detail) add(String(r.m), Number(r.users), Number(r.rooms), Number(r.games));
    const daily = this.db
      .prepare(
        `SELECT ui_mode AS m, SUM(users) AS users,
                SUM(CASE WHEN event = 'room_create' THEN n ELSE 0 END) AS rooms,
                SUM(CASE WHEN event = 'game_start' THEN n ELSE 0 END) AS games
         FROM user_events_daily WHERE 1 = 1${y.sql} GROUP BY m`,
      )
      .all(...y.args) as { m: string; users: number; rooms: number; games: number }[];
    for (const r of daily) add(String(r.m), Number(r.users), Number(r.rooms), Number(r.games));
    return [...merged.values()];
  }

  private switchStats(opts: { from?: number; to?: number }): { from: string; to: string; where: string; count: number }[] {
    const d = this.rangeSql(opts, false);
    const rows = this.db
      .prepare(
        `SELECT COALESCE(json_extract(detail, '$.from'), '') AS f, COALESCE(json_extract(detail, '$.to'), '') AS t,
                COALESCE(json_extract(detail, '$.where'), '') AS w, COUNT(*) AS n
         FROM user_events WHERE event = 'mode_switch'${d.sql} GROUP BY f, t, w ORDER BY n DESC LIMIT 30`,
      )
      .all(...d.args) as { f: string; t: string; w: string; n: number }[];
    return rows.map((r) => ({ from: String(r.f), to: String(r.t), where: String(r.w), count: Number(r.n) }));
  }

  private featureStats(opts: { from?: number; to?: number }): { event: string; count: number }[] {
    const skip = "('visit', 'room_create', 'room_join', 'game_start', 'game_end', 'mode_switch')";
    const d = this.rangeSql(opts, false);
    const y = this.rangeSql(opts, true);
    const counts = new Map<string, number>();
    const detail = this.db
      .prepare(`SELECT event, COUNT(*) AS n FROM user_events WHERE event NOT IN ${skip}${d.sql} GROUP BY event`)
      .all(...d.args) as { event: string; n: number }[];
    for (const r of detail) counts.set(String(r.event), (counts.get(String(r.event)) ?? 0) + Number(r.n));
    const daily = this.db
      .prepare(`SELECT event, SUM(n) AS n FROM user_events_daily WHERE event NOT IN ${skip}${y.sql} GROUP BY event`)
      .all(...y.args) as { event: string; n: number }[];
    for (const r of daily) counts.set(String(r.event), (counts.get(String(r.event)) ?? 0) + Number(r.n));
    return [...counts.entries()].map(([event, count]) => ({ event, count })).sort((a, b) => b.count - a.count);
  }

  getMeta(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? String(r.value) : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  close(): void {
    this.db.close();
  }
}
