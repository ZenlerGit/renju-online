import type { CustomPuzzleService } from '../customPuzzles.ts';
import type { Store } from '../db.ts';
import { readJson, router, send } from '../http.ts';
import type { SanshouPool } from '../sanshouPool.ts';
import type { VcfPool } from '../vcfPool.ts';

/** 后台：VCF 题库、三手胜题库、玩家出的题 */

/** PK 房可选的题数 */
export function readVcfPkCounts(store: Store): number[] {
  try {
    const raw = store.getMeta('vcf_pk_counts');
    if (!raw) return [3, 5, 10];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [3, 5, 10];
    const cleaned = [...new Set(parsed.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 50))].sort((a, b) => a - b);
    return cleaned.length > 0 ? cleaned : [3, 5, 10];
  } catch {
    return [3, 5, 10];
  }
}

export function puzzleRoutes({ store, vcf, sanshou, customPuzzles }: { store: Store; vcf: VcfPool; sanshou: SanshouPool; customPuzzles: CustomPuzzleService }) {
  const r = router();

  r.get('/api/manage/vcf', (c) => {
    return send(c, 200, { ...vcf.stats(), pkCountOptions: readVcfPkCounts(store) });
  });

  r.post('/api/manage/vcf/apply', async (c) => {
    try {
      const body = (await readJson(c, 128 * 1024)) as {
        buckets?: unknown;
        reshuffle?: unknown;
        challengeMaxLevel?: unknown;
        levelDefs?: unknown;
        rematchLevels?: unknown;
      };
      const buckets = body?.buckets && typeof body.buckets === 'object' ? (body.buckets as Record<string, { level?: unknown; challengePct?: unknown }>) : {};
      vcf.apply(buckets, body?.reshuffle === true, body?.challengeMaxLevel, body?.levelDefs, body?.rematchLevels === true);
      return send(c, 200, { ...vcf.stats(), pkCountOptions: readVcfPkCounts(store) });
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '保存失败' });
    }
  });

  // 上传求解结果：浏览器把文件拆成小块发，先 check 预览，再 add 选中的组
  r.post('/api/manage/vcf/upload/:step{check|add}', async (c) => {
    try {
      const body = (await readJson(c, 2 * 1024 * 1024)) as { items?: unknown; fileName?: unknown; levels?: unknown; flush?: unknown };
      const items = Array.isArray(body?.items) ? body.items.slice(0, 2000) : [];
      const fileName = typeof body?.fileName === 'string' && body.fileName.trim() ? body.fileName.trim().slice(0, 60) : '上传';
      if (c.req.param('step') === 'check') {
        return send(c, 200, { results: vcf.check(items, fileName) });
      } else {
        const levels = body?.levels && typeof body.levels === 'object' ? (body.levels as Record<string, unknown>) : {};
        const flush = body?.flush !== false;
        return send(c, 200, await vcf.add(items, fileName, levels, flush));
      }
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '上传处理失败' });
    }
  });

  r.post('/api/manage/vcf/upload/clear', async (c) => {
    try {
      const body = (await readJson(c, 16 * 1024)) as { source?: unknown; bucketKey?: unknown };
      const source = typeof body?.source === 'string' && body.source.trim() ? body.source.trim() : undefined;
      const bucketKey = typeof body?.bucketKey === 'string' && body.bucketKey.trim() ? body.bucketKey.trim() : undefined;
      const result = await vcf.removeUploads({ source, bucketKey });
      return send(c, 200, { ...result, ...vcf.stats(), pkCountOptions: readVcfPkCounts(store) });
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '清理失败' });
    }
  });

  r.post('/api/manage/vcf/pk-counts', async (c) => {
    try {
      const body = (await readJson(c, 4096)) as { options?: unknown };
      const raw = Array.isArray(body?.options) ? body.options : [];
      const cleaned = [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 50))].sort((a, b) => a - b);
      if (cleaned.length === 0 || cleaned.length > 8) {
        return send(c, 400, { error: '请保留 1 到 8 个题数选项（每项 1–50 的整数）' });
      }
      store.setMeta('vcf_pk_counts', JSON.stringify(cleaned));
      return send(c, 200, { pkCountOptions: cleaned });
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '保存题数选项失败' });
    }
  });

  r.get('/api/manage/sanshou', (c) => {
    return send(c, 200, sanshou.stats());
  });

  r.get('/api/manage/sanshou/set', (c) => {
    const set = c.req.query('name') ?? '';
    return send(c, 200, { puzzles: sanshou.setPuzzles(set) });
  });

  r.post('/api/manage/sanshou/apply', async (c) => {
    try {
      const body = (await readJson(c, 64 * 1024)) as { sets?: Record<string, { on?: unknown }>; order?: unknown; answersPerDay?: unknown };
      sanshou.apply({ sets: body?.sets, order: body?.order, answersPerDay: body?.answersPerDay });
      return send(c, 200, sanshou.stats());
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '保存失败' });
    }
  });

  // 上传题集：先 check 识别预览（可改题集属性），再 add
  r.post('/api/manage/sanshou/upload/:step{check|add}', async (c) => {
    try {
      const body = (await readJson(c, 4 * 1024 * 1024)) as { data?: unknown; fileName?: unknown; meta?: unknown };
      const fileName = typeof body?.fileName === 'string' && body.fileName.trim() ? body.fileName.trim().slice(0, 80) : '上传';
      const meta = body?.meta && typeof body.meta === 'object' ? (body.meta as Record<string, string>) : undefined;
      if (c.req.param('step') === 'check') {
        const r = sanshou.check(body?.data, fileName, meta);
        return send(c, 'error' in r ? 400 : 200, r);
      } else {
        return send(c, 200, { ...(await sanshou.add(body?.data, fileName, meta)), ...sanshou.stats() });
      }
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '上传处理失败' });
    }
  });

  r.post('/api/manage/sanshou/remove', async (c) => {
    try {
      const body = (await readJson(c, 4096)) as { set?: unknown };
      const r = await sanshou.removeSet(typeof body?.set === 'string' ? body.set : '');
      return send(c, 200, { ...r, ...sanshou.stats() });
    } catch (e) {
      return send(c, 400, { error: e instanceof Error ? e.message : '删除失败' });
    }
  });

  r.get('/api/manage/puzzles', (c) => {
    return send(c, 200, customPuzzles.adminList(Math.max(0, Number(c.req.query('offset')) || 0)));
  });

  r.post('/api/manage/puzzles/hide', async (c) => {
    const body = (await readJson(c, 1024)) as { id?: unknown; hidden?: unknown } | null;
    const ok = customPuzzles.adminHide(body?.id, !!body?.hidden);
    return send(c, ok ? 200 : 404, ok ? { ok: true } : { error: '没有这道题' });
  });

  return r;
}
