import type { Stone } from '../board.ts';
import type { DuoMode } from './index.ts';

/**
 * 双人成棋的提示文案。这里是出厂文字；后台改过的只存改了的那几条（DuoConfig.texts）。
 * 文字里的占位：{棋} 这一手下的是哪种棋（黑棋 / 白棋），{对手棋} 另一种，{回合} 禁几个回合，{次数} 连对几次得 🛡️，{秒} 还剩几秒，
 * {对面} 教程里的对手（对面两人 / 机器人）。**两边加星号** 是加粗，只在大段说明里有效。
 */
export const DUO_CHESS: Record<Stone, string> = { black: '黑棋', white: '白棋' };

interface TextDef {
  /** 后台显示：什么时候出现 */
  when: string;
  text: string;
  /** 可以留空，留空就不显示 */
  blank?: true;
}
const def = (when: string, text: string): TextDef => ({ when, text });
const opt = (when: string, text: string): TextDef => ({ when, text, blank: true });

const TEXTS = {
  descStir: def('对战的一句话说明', '和队友想到一块才能落子，对面来制造障碍'),
  descPick3: def('闯关的一句话说明', '两人打机器人，和队友想到一块才能落子'),

  star: def('我选好点', '给{棋}选一个好点'),
  starSub: opt('我选好点 · 小字', '考验队友能不能默契选中'),
  fake: def('我放干扰点', '给{棋}制造障碍'),
  fakeSub: opt('我放干扰点 · 小字', '放一个干扰点，引{棋}点错'),
  guess: def('我来猜', '队友给{棋}选了哪个？'),
  guessSub: opt('我来猜 · 小字', '点错不落子，超时判负'),
  done: def('我选完了', '选好了'),
  doneSub: opt('我选完了 · 小字', '等其他人'),
  pass: def('我放弃了，或到时间没点', '这回合没放'),
  mateStar: def('等队友选好点', '队友在给{棋}选好点'),
  mateStarSub: opt('等队友选好点 · 小字', '马上轮到你来猜'),
  mateGuess: def('等队友猜', '队友在猜你选的点'),
  watchPick: def('别人在选点（对战）', '{棋}在选好点，{对手棋}在制造障碍'),
  watchPickBot: def('别人在选点（闯关）', '{棋}在选好点'),
  watchGuess: def('别人在猜', '{棋}在猜队友选的点'),
  hit: def('猜中了', '想到一块了！'),
  plain: opt('猜中了，但太明显不加 ♥ · 小字', '太明显了，不加 ♥'),
  miss: def('点错了', '点错了，{棋}这手没下成'),
  none: def('没人选好点', '没选好点，{棋}这手没下成'),
  unban: def('正在用 🛡️ 消除禁点', '点一个禁点，把它消除'),
  unbanSub: opt('正在用 🛡️ 消除禁点 · 小字', '下回合才能下'),
  opening: def('有禁点被 🛡️ 消除了，弹一下', '{棋}用 🛡️ 消除了一个禁点，下回合能下'),
  hint: def('有人用 🛡️ 去掉了一个错的 ?，弹一下', '{棋}用 🛡️ 去掉了一个错的 ?'),
  powerBan: def('🛡️ 按钮 · 选点时', '消除禁点'),
  powerFake: def('🛡️ 按钮 · 猜的时候', '去掉一个错的'),

  coverStarYes: def('选好点 · 开始的按钮', '开始选点'),
  coverStarNo: opt('选好点 · 放弃的按钮', ''),
  coverStarLeft: opt('选好点 · 倒计时', '{秒} 秒不点，就当没选'),
  coverFakeYes: def('放干扰点 · 开始的按钮', '放置障碍'),
  coverFakeNo: opt('放干扰点 · 放弃的按钮', '不放置'),
  coverFakeLeft: opt('放干扰点 · 倒计时', '{秒} 秒不点，就当不放置'),

  banBoth: def('双方禁整局', '这里谁都不能下'),
  banBothN: def('双方禁几回合', '这里 {回合} 回合谁都不能下'),
  banOne: def('一方禁整局', '{棋}再也不能下这里'),
  banOneN: def('一方禁几回合', '{棋} {回合} 回合不能下这里'),

  tipStar: def('第一次选好点', '选一个你们该下的地方，点一下棋盘，**再点一次**确定。队友要猜中它才能落子。'),
  tipFake: def('第一次放干扰点', '在对面想下的地方放一个干扰点，**再点一次**确定。他们点中了，这手就下不成。'),
  tipGuess: def('第一次猜', '几个 **?** 里只有一个是队友选的。点对了落子，点错了不落子，那里变成禁点。'),

  whoStar: def('谁在干什么 · 选好点', '选好点'),
  whoFake: def('谁在干什么 · 放干扰点', '放干扰点'),
  whoGuess: def('谁在干什么 · 猜', '猜'),
  whoPower: def('谁在干什么 · 用 🛡️', '用 🛡️'),
  whoWait: def('谁在干什么 · 没事做', '等'),
  coachStar: def('选好点', '开局已经摆好 5 手，你和队友执白。选一个{棋}该下的地方，想想队友会不会也这么想。'),
  coachWait: def('队友在猜', '「✓」是你选的，两个「?」是{对面}放的干扰点。队友看到的三个都是「?」。'),
  coachHit: def('猜中了', '队友选中了你的点，{棋}才落得下去，再加一颗 ♥。'),
  coachFake: def('放干扰点（只有对战有）', '轮到{棋}了。把干扰点放在{棋}也想下的地方，引他们点错。'),
  coachMiss: def('点错了（对战）', '他们点中了你的干扰点：不落子，直接轮到对方，那里变成禁点。'),
  coachMissBot: def('点错了（闯关）', '点中机器人的干扰点：不落子，直接轮到对方，那里变成禁点。'),
  coachGuess: def('轮到你猜', '每手轮换，这次你来猜。点错不落子，到时间没点直接判负。'),
  coachShieldTitle: def('用 🛡️ · 标题', '选点前，可以用 🛡️'),
  coachShield: def('用 🛡️', '连着 {次数} 次想到一块，得一个 🛡️。轮到你们选点时，能消除棋盘上一个禁点，下回合起能下。'),
  coachHintTitle: def('用 🛡️ 去掉错的 · 标题', '猜的时候，可以用 🛡️'),
  coachHint: def('用 🛡️ 去掉错的', '连着 {次数} 次想到一块，得一个 🛡️。拿不准时用它，去掉一个错的「?」。'),
  coachEndTitle: def('最后一步 · 标题', '都会了'),
  coachEnd: def('最后一步', '横幅会写明现在在帮哪种棋：金色是选好点，红色是制造障碍，蓝色是猜。先连成五颗的赢，下棋时不能聊天。'),
} satisfies Record<string, TextDef>;

export type DuoTextKey = keyof typeof TEXTS;
/** 后台改过的文案；没改的不在里面 */
export type DuoTexts = Partial<Record<DuoTextKey, string>>;
export const DUO_TEXTS: Record<DuoTextKey, TextDef> = TEXTS;
const KEYS = Object.keys(TEXTS) as DuoTextKey[];
export const MAX_DUO_TEXT = 200;

/** 后台分几组显示；教程里横幅的标题用「横幅」那一组的字 */
export const DUO_TEXT_GROUPS: { name: string; hint: string; keys: DuoTextKey[] }[] = [
  { name: '行棋提示', hint: '下棋时棋盘上方的横幅', keys: KEYS.slice(KEYS.indexOf('star'), KEYS.indexOf('coverStarYes')) },
  { name: '棋盘上的遮罩', hint: '轮到选点、放干扰点时先盖住棋盘；标题和小字用「行棋提示」里的。放弃的按钮清空就不显示', keys: KEYS.slice(KEYS.indexOf('coverStarYes'), KEYS.indexOf('banBoth')) },
  { name: '禁点说明', hint: '点错后横幅里的小字，跟着禁点方案换', keys: KEYS.slice(KEYS.indexOf('banBoth'), KEYS.indexOf('tipStar')) },
  { name: '第一次轮到时的提示', hint: '每人每种只出现一次，在棋盘下面', keys: KEYS.slice(KEYS.indexOf('tipStar'), KEYS.indexOf('whoStar')) },
  { name: '新手教程', hint: '「怎么玩」每一步棋盘下面的说明；上面的横幅用「行棋提示」里的字', keys: KEYS.slice(KEYS.indexOf('whoStar')) },
  { name: '玩法说明', hint: '建房和规则卡上', keys: KEYS.slice(0, KEYS.indexOf('star')) },
];

/** 只留认识的、和出厂不一样的；不能留空的留空了就是用出厂的 */
export function fixDuoTexts(raw: unknown): DuoTexts {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: DuoTexts = {};
  for (const k of KEYS) {
    const v = Object.hasOwn(r, k) ? r[k] : undefined;
    if (typeof v !== 'string') continue;
    const t = v.trim().slice(0, MAX_DUO_TEXT);
    if (t !== DUO_TEXTS[k].text && (t || DUO_TEXTS[k].blank)) out[k] = t;
  }
  return out;
}

/** 取一条文案并换掉占位；stone 是这一手下的棋 */
export function duoText(texts: DuoTexts, key: DuoTextKey, stone?: Stone, more: Record<string, string | number> = {}): string {
  const vars: Record<string, string | number> = { ...(stone ? { 棋: DUO_CHESS[stone], 对手棋: DUO_CHESS[stone === 'black' ? 'white' : 'black'] } : {}), ...more };
  return (texts[key] ?? DUO_TEXTS[key].text).replace(/\{([^{}]+)\}/g, (all, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : all));
}

/** 一句话说明，建房和规则卡上显示 */
export const duoDesc = (texts: DuoTexts, mode: DuoMode): string => duoText(texts, mode === 'stir' ? 'descStir' : 'descPick3');
