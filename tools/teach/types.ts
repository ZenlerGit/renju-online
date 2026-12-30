import type { Stone } from '@renju/core';

/** 题库里的一道题，只列讲题用到的字段 */
export interface Puzzle {
  id: string;
  set: string;
  no: number;
  goal: string;
  side: Stone;
  black: string[];
  white: string[];
}

export type Color = 'red' | 'green' | 'blue' | 'yellow';

/** 棋盘上的标注。坐标都写成 H8 这种 */
export interface Marks {
  /** 圈出的点，label 是写在圈旁的字 */
  circles?: { at: string; color?: Color; label?: string }[];
  arrows?: { from: string; to: string; color?: Color }[];
  /** 一块形状：把这些点连成一条粗线，比如一个活三 */
  shapes?: { points: string[]; color?: Color }[];
}

/** 一句话，加上说这句话时棋盘上的样子 */
export interface Beat {
  say: string;
  /** 从题目局面接着下的棋，先手方先下，双方轮流。比上一句多出来的子边说边摆；不写就沿用上一句 */
  moves?: string[];
  /** 不写就沿用上一句 */
  marks?: Marks;
}

/** 讲解里的一段。播放时按 look、trap、answer 的顺序讲 */
export interface Note {
  /** look 数材料；trap 看着可以、其实不行的路；answer 正解 */
  kind: 'look' | 'trap' | 'answer';
  /** 讲题的人确认过 */
  confirmed: boolean;
  beats: Beat[];
}

/** 内容目录里 sanshou/lessons/<题号>.json */
export interface Lesson {
  id: string;
  notes: Note[];
}

/** tools/teach/live.json：面板当前的样子，页面和 AI 都能读写 */
export interface Live {
  id: string;
  /** 正在看第几段讲解，null 是没选 */
  note: number | null;
  /** 这一段的第几句 */
  beat: number;
  /** 棋盘上从题目局面接着下的棋 */
  moves: string[];
}

export interface TeachState {
  queue: Puzzle[];
  puzzle: Puzzle;
  lesson: Lesson;
  live: Live;
}
