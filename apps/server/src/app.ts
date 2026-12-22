import { adminRoutes } from './admin/index.ts';
import type { AccountService } from './account/routes.ts';
import type { CustomPuzzleService } from './customPuzzles.ts';
import type { Store } from './db.ts';
import { onError, router, send } from './http.ts';
import type { RoomManager } from './rooms.ts';
import { engineRoutes } from './routes/engine.ts';
import { fileRoutes } from './routes/files.ts';
import { gameRoutes } from './routes/games.ts';
import { roomRoutes } from './routes/rooms.ts';
import type { SanshouPool } from './sanshouPool.ts';
import type { VcfPool } from './vcfPool.ts';

export interface AppDeps {
  store: Store;
  rooms: RoomManager;
  vcf: VcfPool;
  sanshou: SanshouPool;
  account: AccountService;
  customPuzzles: CustomPuzzleService;
  avatarDir: string;
  voiceDir: string;
  webDist: string;
}

/** 全部 HTTP 接口。按顺序匹配，files 最后：别的都没匹配上的 GET 返回网页文件 */
export function createApp(d: AppDeps) {
  const app = router();
  app.onError(onError);
  app.notFound((c) => send(c, 404, { error: 'not found' }));
  app.route('/', adminRoutes(d));
  app.route('/', d.account.routes());
  app.route('/', d.customPuzzles.routes());
  app.route('/', roomRoutes(d));
  app.route('/', gameRoutes(d.store));
  app.route('/', engineRoutes());
  app.route('/', fileRoutes(d));
  return app;
}
