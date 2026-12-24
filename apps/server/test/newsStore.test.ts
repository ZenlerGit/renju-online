import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { normalizeNewsInput } from '@renju/core';
import { NewsStore } from '../src/newsStore.ts';

describe('首页资讯表', () => {
  it('新加的排最前，玩家只看到已上架且到了时间的，列表不带正文', () => {
    const s = new NewsStore(new DatabaseSync(':memory:'));
    const a = s.create(normalizeNewsInput({ title: 'A', publishAt: 1, body: '正文' })!, 1);
    s.create(normalizeNewsInput({ title: 'B', publishAt: Date.now() + 1e9 })!, 2);
    const c = s.create(normalizeNewsInput({ title: 'C', enabled: false })!, 3);
    expect(s.listAll().map((x) => x.title)).toEqual(['C', 'B', 'A']);
    const pub = s.listPublished({ now: Date.now(), limit: 10, offset: 0 });
    expect(pub.map((x) => x.title)).toEqual(['A']);
    expect('body' in pub[0]!).toBe(false);
    expect(s.getPublished(a.id, Date.now())?.body).toBe('正文');
    expect(s.getPublished(c.id, Date.now())).toBeNull();
  });

  it('拖动排序、改、删', () => {
    const s = new NewsStore(new DatabaseSync(':memory:'));
    const a = s.create(normalizeNewsInput({ title: 'A' })!, 1);
    const b = s.create(normalizeNewsInput({ title: 'B' })!, 2);
    s.reorder([a.id]);
    expect(s.listAll().map((x) => x.title)).toEqual(['A', 'B']);
    expect(s.update(b.id, normalizeNewsInput({ title: 'B2' })!, 3)?.createdAt).toBe(2);
    expect(s.remove(a.id)).toBe(true);
    expect(s.listAll().map((x) => x.title)).toEqual(['B2']);
  });
});
