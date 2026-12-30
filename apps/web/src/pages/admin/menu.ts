import { AI_TABS } from './AiForm.tsx';

/**
 * 后台菜单：分几组，每组几页，有的页里再分几块（tabs）。当前在哪一页、哪一块记在网址里（/manage?p=ai&t=review）。
 * saves：内容跟着右上角「保存」一起提交；没有的是只读或自己单独存。整页 saves 时，某一块不跟着走的标 own。
 */
export type PageId = 'home' | 'splash' | 'rules' | 'openings' | 'match' | 'full' | 'simple' | 'away' | 'ai' | 'pools' | 'puzzles' | 'learn' | 'unlock' | 'chat' | 'texts' | 'features' | 'online' | 'logs' | 'feedback' | 'deploy' | 'transfer';

export interface AdminPageMeta {
  id: PageId;
  name: string;
  desc: string;
  saves?: boolean;
  tabs?: readonly { id: string; name: string; own?: boolean }[];
}

export const MENU: { name: string; pages: AdminPageMeta[] }[] = [
  {
    name: '玩法',
    pages: [
      { id: 'rules', name: '规则', desc: '建房时能选的规则、分类、顺序和图解', saves: true },
      { id: 'openings', name: '开局', desc: '开局的名称、棋形和介绍，打点的结论，平衡开局库', saves: true, tabs: [{ id: 'names', name: '开局名称' }, { id: 'book', name: '打点和结论' }] },
    ],
  },
  {
    name: '房间',
    pages: [
      { id: 'match', name: '匹配', desc: '开关、规则、时间、分身、段位', saves: true },
      { id: 'full', name: '完整模式', desc: '建房能选什么、默认选什么，设置菜单的默认值', saves: true },
      { id: 'simple', name: '简易模式', desc: '建房能选什么、默认选什么，设置菜单显示哪些', saves: true },
      { id: 'away', name: '掉线与托管', desc: '掉线多久算离开、谁来托管，没人时多久解散', saves: true },
    ],
  },
  { name: 'AI', pages: [{ id: 'ai', name: '机器人与分析', desc: '每个用到 AI 的地方单独调', saves: true, tabs: AI_TABS }] },
  {
    name: '残局',
    pages: [
      { id: 'pools', name: '残局题库', desc: 'VCF 和 VCT 的题：分级、分类、排序、上传', tabs: [{ id: 'vcf', name: 'VCF' }, { id: 'sanshou', name: 'VCT' }] },
      { id: 'puzzles', name: '自己出题', desc: '玩家出题的上限，看和屏蔽玩家出的题', saves: true },
    ],
  },
  {
    name: '学习',
    pages: [
      { id: 'learn', name: '学习内容', desc: '传课程和开局谱，挑哪些分支给玩家看，发布' },
      { id: 'unlock', name: '解锁申请', desc: '玩家点锁提的意见：谁申请解锁哪一块，采纳就解开那一块' },
    ],
  },
  {
    name: '内容',
    pages: [
      { id: 'home', name: '首页', desc: '轮播大图、快捷入口、资讯：排顺序、上下架、点了去哪', saves: true, tabs: [{ id: 'carousel', name: '轮播大图' }, { id: 'quick', name: '快捷入口' }, { id: 'news', name: '资讯' }] },
      { id: 'splash', name: '开屏', desc: 'App 和网页打开时放的动画、视频、图片', saves: true },
      { id: 'chat', name: '聊天与特效', desc: '新玩家选的游玩方式，特效总开关，快捷短语和语音，讲解和房间聊天朗读', saves: true },
      { id: 'texts', name: '文案与海报', desc: '首页标语、水印、公告、邀请海报', saves: true },
      { id: 'features', name: '功能开关', desc: '网页版和小游戏显示哪些入口', saves: true },
    ],
  },
  {
    name: '运行',
    pages: [
      { id: 'online', name: '在线玩家', desc: '现在谁在线，在哪一页、在干什么；每 10 秒更新' },
      { id: 'logs', name: '日志', desc: '玩家行为、调试记录、后台改动', saves: true, tabs: [{ id: 'users', name: '玩家行为', own: true }, { id: 'debug', name: '调试' }, { id: 'changes', name: '后台改动', own: true }] },
      { id: 'feedback', name: '意见反馈', desc: '玩家提交的意见和识谱「识别不准」的上报，最新的在前', tabs: [{ id: 'text', name: '意见' }, { id: 'recognize', name: '识谱上报' }] },
      { id: 'deploy', name: '部署通知', desc: '服务器自动部署成功或失败时，发到你的 Telegram' },
      { id: 'transfer', name: '配置迁移', desc: '按模块导出站点配置，或导入别处导出的文件（先看差异，再选要的）' },
    ],
  },
];

export const PAGES = MENU.flatMap((g) => g.pages);

export interface Place {
  page: AdminPageMeta;
  /** 没有分块的页是空的 */
  tab: string;
  /** 正在编辑哪条规则 */
  rule: string | null;
}

export function readPlace(search: string): Place {
  const q = new URLSearchParams(search);
  const page = PAGES.find((p) => p.id === q.get('p')) ?? PAGES[0]!;
  const tab = page.tabs?.find((t) => t.id === q.get('t'))?.id ?? page.tabs?.[0]?.id ?? '';
  return { page, tab, rule: page.id === 'rules' ? q.get('r') : null };
}

export function placeUrl(page: PageId, opt: { tab?: string; rule?: string } = {}): string {
  const q = new URLSearchParams({ p: page });
  if (opt.tab) q.set('t', opt.tab);
  if (opt.rule) q.set('r', opt.rule);
  return `/manage?${q}`;
}
