import type { CustomPuzzleService } from '../customPuzzles.ts';
import type { Store } from '../db.ts';
import { Refuse, router, send } from '../http.ts';
import type { SanshouPool } from '../sanshouPool.ts';
import { currentSite } from '../site.ts';
import type { VcfPool } from '../vcfPool.ts';
import { AdminAuth } from './auth.ts';
import { balancedRoutes, readBalanced } from './balanced.ts';
import { eventRoutes } from './events.ts';
import { puzzleRoutes, readVcfPkCounts } from './puzzles.ts';
import { siteRoutes } from './site.ts';
import { telegramRoutes } from './telegram.ts';

/** 管理后台 /api/manage/*，和公开的站点配置 /api/site */
export function adminRoutes(d: { store: Store; vcf: VcfPool; sanshou: SanshouPool; customPuzzles: CustomPuzzleService; voiceDir: string }) {
  const { store } = d;
  const auth = new AdminAuth(store);
  const r = router();

  r.get('/api/site', (c) => {
    // 平衡开局库是空的就先不让选那条规则（库在后台「开局名称」里生成）
    return send(c, 200, {
      ...currentSite(),
      balancedCounts: { freestyle: readBalanced(store, 'freestyle').length, renju: readBalanced(store, 'renju').length },
      vcfPkCounts: readVcfPkCounts(store),
    });
  });

  r.route('/', auth.routes());
  // 以下都要登录
  r.use('/api/manage/*', async (c, next) => {
    if (!auth.isAuthed(c)) throw new Refuse(401, '请先登录');
    await next();
  });
  r.route('/', siteRoutes(store, d.voiceDir));
  r.route('/', balancedRoutes(store));
  r.route('/', eventRoutes(store));
  r.route('/', telegramRoutes(store));
  r.route('/', puzzleRoutes(d));
  r.all('/api/manage/*', (c) => c.notFound());

  return r;
}
