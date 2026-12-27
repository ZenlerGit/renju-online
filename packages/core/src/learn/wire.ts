import type { Stone } from '../board.ts';
import type { BranchStates } from './book.ts';
import type { ShelfOpening, ShelfStates } from './shelf.ts';
import type { LearnKind, Lesson, Theory } from './schema.ts';

/** 学习模块的接口数据。玩家读 /learndata/，后台走 /api/manage/learn */

export interface LearnCard {
  id: string;
  title: string;
  cover: string;
  /** 内容文件名（/learndata/<file>），内容变了名字就变 */
  file: string;
  /** 开局只有结论，变化以后再补 */
  soon?: boolean;
  /** 开局里的锁：目录的键 → 谱里的着法串（整个开局锁是空串）。解锁了的人到 /learndata/lock/<id>.json 拿自己那一份（要带身份） */
  locks?: Record<string, string>;
}

/** GET /learndata/index.json */
export interface LearnIndex {
  sections: { id: string; name: string; lessons: LearnCard[] }[];
  /** 对上了目录的开局谱 */
  openings: LearnCard[];
  /** 新手谱，按开局的先后；没有就不写 */
  starters?: LearnCard[];
  /** 棋谱学习的目录（ShelfOpening[]）的文件，几个开局 */
  shelf: { file: string; count: number };
  /** 名词和棋理的文件，没有就空 */
  theory: string;
  /** 服务器自己用：每个开局谱发布时的分支状态，发给玩家前去掉 */
  plan?: Record<string, BranchStates>;
}

export type TheoryCard = Pick<Theory, 'id' | 'type' | 'name' | 'text' | 'when' | 'alias' | 'pos' | 'marks' | 'group'>;

export interface LessonFile extends Pick<Lesson, 'id' | 'title' | 'rule' | 'steps' | 'recap'> {
  /** 这一课的话里出现的名词 */
  terms: TheoryCard[];
  /** 哪些话有语音：voiceKey → 版本号，网址是 /learndata/v/<key>.webm?h=<版本号> */
  voice: Record<string, string>;
}

export interface OpeningFile {
  id: string;
  title: string;
  cover: string;
  side: Stone | null;
  /** 着法串 → 段的文件名；空串是主干 */
  segs: Record<string, string>;
}

/** 学到哪了，一课或一个开局一条 */
export interface LearnProgress {
  id: string;
  updatedAt: number;
  /** 课：放到第几句 */
  at: number;
  done: boolean;
  /** 开局：从哪些局面开始练赢过（着法串） */
  won?: string[];
}

export interface LearnOutline {
  sections: { id: string; name: string; lessons: string[] }[];
  /** 不给玩家看的课和名词 */
  off: string[];
}

/** 引擎自检的结果 */
export interface LearnCheck {
  /** 按哪一版内容查的 */
  hash: string;
  /** bad 是答案有问题，warn 只提醒 */
  issues: { step: number; level: 'bad' | 'warn'; text: string }[];
}

export interface LearnRow {
  kind: LearnKind;
  id: string;
  title: string;
  at: number;
  /** 发布以后又改过（或者还没发布过） */
  changed: boolean;
  /** 不能发布的原因 */
  holds: string[];
  /** 课：一共几句话、几句有语音。开局：几个局面 */
  says: number;
  voiced: number;
  nodes: number;
  /** 新手谱 */
  starter?: true;
  /** 课的自检结果，还没查就空 */
  check: LearnCheck['issues'] | null;
}

/** GET /api/manage/learn */
export interface LearnAdmin {
  items: LearnRow[];
  outline: LearnOutline;
  /** 棋谱学习的目录（隐藏的也在）和后台单独选过的状态 */
  shelf: ShelfOpening[];
  shelfStates: ShelfStates;
  /** 开局的顺序（开局的键） */
  shelfOrder: string[];
  /** 传过骨架的开局（编号） */
  skeleton: string[];
  releases: { id: number; at: number; note: string }[];
  /** 正在自检哪一课，第几题 */
  checking: { title: string; done: number; all: number } | null;
  /** 服务器上的引擎能不能用，不能就不自检 */
  engine: boolean;
  /** 有改动还没发布 */
  dirty: boolean;
}
