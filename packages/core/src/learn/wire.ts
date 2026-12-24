import type { Stone } from '../board.ts';
import type { BranchStates } from './book.ts';
import type { LearnKind, Lesson, Theory } from './schema.ts';

/** 学习模块的接口数据。玩家读 /learndata/，后台走 /api/manage/learn */

export interface LearnCard {
  id: string;
  title: string;
  cover: string;
  /** 内容文件名（/learndata/<file>），内容变了名字就变 */
  file: string;
}

/** GET /learndata/index.json */
export interface LearnIndex {
  sections: { id: string; name: string; lessons: LearnCard[] }[];
  openings: LearnCard[];
  /** 名词和棋理的文件，没有就空 */
  theory: string;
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
  openings: string[];
  /** 不给玩家看的内容 */
  off: string[];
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
}

/** GET /api/manage/learn */
export interface LearnAdmin {
  items: LearnRow[];
  outline: LearnOutline;
  states: Record<string, BranchStates>;
  releases: { id: number; at: number; note: string }[];
  /** 有改动还没发布 */
  dirty: boolean;
}
