export type HomeTab = 'home' | 'battle' | 'practice' | 'learn' | 'me';
export type MeSubPage = 'records' | 'games' | 'favorites' | 'puzzles' | 'account' | 'shop';

export type HomeRoute =
  | { kind: 'tab'; tab: HomeTab }
  | { kind: 'sub'; page: MeSubPage; tab: 'me' };

const SUB_PATHS: Record<MeSubPage, string> = {
  records: '/me/records',
  games: '/me/games',
  favorites: '/me/favorites',
  puzzles: '/me/puzzles',
  account: '/me/account',
  shop: '/me/shop',
};

const TAB_PATHS: Record<HomeTab, string> = {
  home: '/',
  battle: '/battle',
  practice: '/practice',
  learn: '/learn',
  me: '/me',
};

export function tabPath(tab: HomeTab): string {
  return TAB_PATHS[tab];
}

export function subPath(page: MeSubPage): string {
  return SUB_PATHS[page];
}

/** 将网址路径解析为首页 tab 或「我的」二级页 */
export function parseHomePath(pathname: string): HomeRoute {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/battle') return { kind: 'tab', tab: 'battle' };
  if (clean === '/practice') return { kind: 'tab', tab: 'practice' };
  if (clean === '/learn') return { kind: 'tab', tab: 'learn' };
  if (clean === '/me') return { kind: 'tab', tab: 'me' };
  if (clean === '/me/records') return { kind: 'sub', page: 'records', tab: 'me' };
  if (clean === '/me/games') return { kind: 'sub', page: 'games', tab: 'me' };
  if (clean === '/me/favorites') return { kind: 'sub', page: 'favorites', tab: 'me' };
  if (clean === '/me/puzzles') return { kind: 'sub', page: 'puzzles', tab: 'me' };
  if (clean === '/me/account') return { kind: 'sub', page: 'account', tab: 'me' };
  if (clean === '/me/shop') return { kind: 'sub', page: 'shop', tab: 'me' };
  return { kind: 'tab', tab: 'home' };
}

/** 当前路径是否显示底部 tab 栏（供悬浮岛避让使用） */
export function isHomeTabPath(pathname: string): boolean {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return clean === '/' || clean === '/battle' || clean === '/practice' || clean === '/learn' || clean === '/me';
}
