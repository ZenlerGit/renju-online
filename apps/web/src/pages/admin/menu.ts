import { AI_TABS } from './AiForm.tsx';

/**
 * 后台菜单：分几组，每组几页，每页里再分几栏（tabs，只有一栏的不显示栏目条）。当前在哪一页、哪一栏记在网址里（/manage?p=ai&t=review）。
 * saves：内容跟着右上角「保存」一起提交；没有的是只读或自己单独存。整页 saves 时，某一栏不跟着走的标 own。
 */
export type PageId = 'rules' | 'room' | 'ai' | 'endgame' | 'learn' | 'home' | 'show' | 'economy' | 'players' | 'feedback' | 'config' | 'logs';

export interface AdminPageMeta {
  id: PageId;
  name: string;
  desc: string;
  saves?: boolean;
  tabs: readonly { id: string; name: string; desc?: string; own?: boolean }[];
}

export const MENU: { name: string; pages: AdminPageMeta[] }[] = [
  {
    name: '玩法',
    pages: [
      {
        id: 'rules', name: '规则与开局', desc: '规则、开局名称、打点', saves: true,
        tabs: [
          { id: 'list', name: '规则', desc: '建房时能选的规则、分类、顺序和图解' },
          { id: 'names', name: '开局名称', desc: '开局的名称、棋形和介绍，平衡开局库' },
          { id: 'book', name: '打点和结论', desc: '开局库里每个打点的结论' },
        ],
      },
      {
        id: 'room', name: '房间与匹配', desc: '建房、匹配、掉线', saves: true,
        tabs: [
          { id: 'full', name: '完整模式', desc: '建房能选什么、默认选什么，设置菜单的默认值' },
          { id: 'simple', name: '简易模式', desc: '建房能选什么、默认选什么，设置菜单显示哪些' },
          { id: 'match', name: '匹配', desc: '开关、规则、时间、分身、段位' },
          { id: 'away', name: '掉线与托管', desc: '掉线多久算离开、谁来托管，没人时多久解散' },
        ],
      },
      { id: 'ai', name: '机器人与分析', desc: '每个用到 AI 的地方单独调', saves: true, tabs: AI_TABS },
    ],
  },
  {
    name: '内容',
    pages: [
      {
        id: 'endgame', name: '残局', desc: '题库和玩家出的题', saves: true,
        tabs: [
          { id: 'vcf', name: 'VCF', desc: 'VCF 的题：分级、分类、排序、上传', own: true },
          { id: 'sanshou', name: 'VCT', desc: 'VCT 的题：分级、分类、排序、上传', own: true },
          { id: 'puzzles', name: '自己出题', desc: '玩家出题的上限，看和屏蔽玩家出的题' },
        ],
      },
      { id: 'learn', name: '学习', desc: '传课程和开局谱，挑哪些分支给玩家看，发布', tabs: [{ id: '', name: '' }] },
      {
        id: 'home', name: '首页与开屏', desc: '首页三块和打开时的动画', saves: true,
        tabs: [
          { id: 'carousel', name: '轮播大图', desc: '排顺序、上下架、点了去哪' },
          { id: 'quick', name: '快捷入口', desc: '排顺序、上下架、点了去哪' },
          { id: 'news', name: '资讯', desc: '写资讯、上下架' },
          { id: 'splash', name: '开屏', desc: 'App 和网页打开时放的动画、视频、图片' },
        ],
      },
      {
        id: 'show', name: '聊天与文案', desc: '聊天、文案、功能开关', saves: true,
        tabs: [
          { id: 'chat', name: '聊天与特效', desc: '新玩家选的游玩方式，特效总开关，快捷短语和语音，讲解和房间聊天朗读' },
          { id: 'texts', name: '文案与海报', desc: '首页标语、水印、公告、邀请海报' },
          { id: 'features', name: '功能开关', desc: '网页版和小游戏显示哪些入口' },
        ],
      },
    ],
  },
  {
    name: '商业',
    pages: [
      {
        id: 'economy', name: '商城与货币', desc: '钻石、积分、充值、商品、通行证',
        tabs: [
          { id: 'money', name: '货币与兑换', desc: '总开关、哪些端能充值、兑换比例、对局给多少积分、防沉迷' },
          { id: 'packs', name: '充值档位', desc: '多少钱买多少钻石、首充加送、顺序' },
          { id: 'items', name: '商品', desc: '商店卖什么、用哪种币、多少钱、顺序' },
          { id: 'pass', name: '通行证', desc: '赛季日期、每级经验、经验怎么涨、每级奖励' },
          { id: 'users', name: '玩家与流水', desc: '查余额、手动加减、退款、全部流水、对账' },
        ],
      },
    ],
  },
  {
    name: '运行',
    pages: [
      {
        id: 'players', name: '玩家行为', desc: '玩家在做什么、做过什么',
        tabs: [
          { id: 'online', name: '在线玩家', desc: '现在谁在线，在哪一页、在干什么；每 10 秒更新' },
          { id: 'events', name: '行为日志', desc: '玩家做过什么：进站、建房、开局、做题，和每天的统计' },
        ],
      },
      {
        id: 'feedback', name: '玩家反馈', desc: '玩家提的意见',
        tabs: [
          { id: 'text', name: '意见', desc: '玩家提交的意见，最新的在前' },
          { id: 'unlock', name: '解锁申请', desc: '玩家点锁提的意见：谁申请解锁哪一块，采纳就解开那一块' },
          { id: 'recognize', name: '识谱上报', desc: '玩家点「识别不准」传上来的图' },
        ],
      },
      {
        id: 'config', name: '配置', desc: '通知、邮箱、搬配置',
        tabs: [
          { id: 'tg', name: '部署通知', desc: '服务器自动部署成功或失败时，发到你的 Telegram' },
          { id: 'mail', name: '发件邮箱', desc: '玩家绑邮箱时，用它发验证码' },
          { id: 'transfer', name: '配置迁移', desc: '按模块导出站点配置，或导入别处导出的文件（先看差异，再选要的）' },
        ],
      },
      { id: 'logs', name: '系统日志', desc: '后台改动和调试记录', saves: true, tabs: [{ id: 'changes', name: '后台改动', desc: '谁什么时候改了哪些设置，能退回', own: true }, { id: 'debug', name: '调试', desc: '调试模式和设备发来的调试记录' }] },
    ],
  },
];

export const PAGES = MENU.flatMap((g) => g.pages);

export interface Place {
  page: AdminPageMeta;
  tab: string;
  /** 正在编辑哪条规则 */
  rule: string | null;
}

export function readPlace(search: string): Place {
  const q = new URLSearchParams(search);
  const page = PAGES.find((p) => p.id === q.get('p')) ?? PAGES[0]!;
  const tab = (page.tabs.find((t) => t.id === q.get('t')) ?? page.tabs[0]!).id;
  return { page, tab, rule: page.id === 'rules' && tab === 'list' ? q.get('r') : null };
}

export function placeUrl(page: PageId, opt: { tab?: string; rule?: string } = {}): string {
  const q = new URLSearchParams({ p: page });
  if (opt.tab) q.set('t', opt.tab);
  if (opt.rule) q.set('r', opt.rule);
  return `/manage?${q}`;
}
