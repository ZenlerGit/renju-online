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

/** 讲解里的一条：一段话，加上说这段话时棋盘上的样子。坐标都写成 H8 这种 */
export interface Note {
  /** look 先看哪里；why 为什么这么下；beware 警惕什么 */
  kind: 'look' | 'why' | 'beware';
  text: string;
  /** 讲题的人确认过 */
  confirmed: boolean;
  /** 从题目局面接着下的棋，先手方先下，双方轮流 */
  moves?: string[];
  /** 圈出的点，label 是写在圈旁的字 */
  circles?: { at: string; color?: Color; label?: string }[];
  arrows?: { from: string; to: string; color?: Color }[];
  /** 一块形状：把这些点连成一条粗线，比如一个活三 */
  shapes?: { points: string[]; color?: Color }[];
}

/** data/sanshou/lessons/<题号>.json */
export interface Lesson {
  id: string;
  notes: Note[];
}

/** tools/teach/live.json：面板当前的样子，页面和 AI 都能读写 */
export interface Live {
  id: string;
  /** 正在看第几条讲解，null 是没选 */
  note: number | null;
  /** 棋盘上从题目局面接着下的棋 */
  moves: string[];
}

export interface TeachState {
  queue: Puzzle[];
  puzzle: Puzzle;
  lesson: Lesson;
  live: Live;
}
