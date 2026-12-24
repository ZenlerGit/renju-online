import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NewsItem, NewsSummary } from '@renju/core';

/** 首页资讯（news 表）。正文长，所以不放站点配置；后台增删改、拖动排序，前端只读已发布的 */

type NewsData = Omit<NewsItem, 'id' | 'enabled' | 'publishAt' | 'sort'>;

function rowToItem(r: Record<string, unknown>): NewsItem {
  const data = JSON.parse(String(r.data)) as NewsData;
  return { ...data, id: String(r.id), enabled: Number(r.enabled) === 1, publishAt: Number(r.publish_at), sort: Number(r.sort) };
}

function summary(x: NewsItem): NewsSummary {
  const { body: _body, ...rest } = x;
  return rest;
}

export class NewsStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS news (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        publish_at INTEGER NOT NULL,
        sort REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS news_list ON news (enabled, publish_at, sort);
    `);
  }

  /** 玩家看的：已上架、到了发布时间；按后台顺序；不带正文 */
  listPublished(opts: { now: number; limit: number; offset: number; category?: string }): NewsSummary[] {
    const rows = (
      opts.category
        ? this.db.prepare('SELECT * FROM news WHERE enabled = 1 AND publish_at <= ? AND json_extract(data, \'$.category\') = ? ORDER BY sort, publish_at DESC LIMIT ? OFFSET ?').all(opts.now, opts.category, opts.limit, opts.offset)
        : this.db.prepare('SELECT * FROM news WHERE enabled = 1 AND publish_at <= ? ORDER BY sort, publish_at DESC LIMIT ? OFFSET ?').all(opts.now, opts.limit, opts.offset)
    ) as Record<string, unknown>[];
    return rows.map((r) => summary(rowToItem(r)));
  }

  /** 玩家看的一条：没发布返回 null */
  getPublished(id: string, now: number): NewsItem | null {
    const r = this.db.prepare('SELECT * FROM news WHERE id = ? AND enabled = 1 AND publish_at <= ?').get(id, now) as Record<string, unknown> | undefined;
    return r ? rowToItem(r) : null;
  }

  /** 后台：全部，含草稿和没到时间的，带正文 */
  listAll(): NewsItem[] {
    return (this.db.prepare('SELECT * FROM news ORDER BY sort, publish_at DESC').all() as Record<string, unknown>[]).map(rowToItem);
  }

  get(id: string): NewsItem | null {
    const r = this.db.prepare('SELECT * FROM news WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? rowToItem(r) : null;
  }

  /** 新加的排最前 */
  create(input: Omit<NewsItem, 'id' | 'sort' | 'createdAt' | 'updatedAt'>, now: number): NewsItem {
    const min = (this.db.prepare('SELECT MIN(sort) AS m FROM news').get() as { m: number | null }).m;
    const item: NewsItem = { ...input, id: `n-${randomBytes(6).toString('hex')}`, sort: (min ?? 1) - 1, createdAt: now, updatedAt: now };
    this.write(item, true);
    return item;
  }

  update(id: string, input: Omit<NewsItem, 'id' | 'sort' | 'createdAt' | 'updatedAt'>, now: number): NewsItem | null {
    const old = this.get(id);
    if (!old) return null;
    const item: NewsItem = { ...input, id, sort: old.sort, createdAt: old.createdAt, updatedAt: now };
    this.write(item, false);
    return item;
  }

  remove(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM news WHERE id = ?').run(id).changes) > 0;
  }

  /** 按给的顺序重排成 0、1、2……；没列到的排在后面，原来的先后不变 */
  reorder(ids: readonly string[]): void {
    const all = this.listAll().map((x) => x.id);
    const order = [...ids.filter((id) => all.includes(id)), ...all.filter((id) => !ids.includes(id))];
    const set = this.db.prepare('UPDATE news SET sort = ? WHERE id = ?');
    order.forEach((id, i) => set.run(i, id));
  }

  private write(item: NewsItem, insert: boolean): void {
    const { id, enabled, publishAt, sort, ...data } = item;
    const json = JSON.stringify(data);
    if (insert) this.db.prepare('INSERT INTO news (id, data, enabled, publish_at, sort) VALUES (?, ?, ?, ?, ?)').run(id, json, enabled ? 1 : 0, publishAt, sort);
    else this.db.prepare('UPDATE news SET data = ?, enabled = ?, publish_at = ? WHERE id = ?').run(json, enabled ? 1 : 0, publishAt, id);
  }
}
