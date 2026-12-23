import { movesFromString } from '../record.ts';
import { parseRenLib } from './renlib.ts';
import { looksLikeSgf, parseSgf } from './sgf.ts';
import { kifuFromMoves, type KifuTree } from './tree.ts';

export * from './tree.ts';
export * from './drill.ts';
export { parseRenLib, isRenLib, type RenLibResult } from './renlib.ts';
export { parseSgf, looksLikeSgf } from './sgf.ts';

export type KifuFormat = 'lib' | 'sgf' | 'moves';

export interface ImportedKifu {
  tree: KifuTree;
  format: KifuFormat;
  /** 谱里自带的名字（SGF 的 GN），没有就空 */
  title: string;
  warnings: string[];
}

/** 文字文件：先按 UTF-8，不是再按 GBK（国内软件导出的 SGF 常是 GBK） */
export function decodeKifuText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

/** 导入棋谱：.lib、SGF，或者一串坐标（h8i9j10，局面代码） */
export function importKifu(bytes: Uint8Array, fileName = ''): ImportedKifu {
  const isLib = /\.lib$/i.test(fileName) || (bytes[0] === 0xff && bytes[1] === 0x52 && bytes[2] === 0x65);
  if (isLib) {
    const r = parseRenLib(bytes);
    return { tree: r.tree, format: 'lib', title: '', warnings: r.warnings };
  }
  const text = decodeKifuText(bytes);
  if (looksLikeSgf(text)) {
    const r = parseSgf(text);
    return { tree: r.tree, format: 'sgf', title: r.title, warnings: r.warnings };
  }
  let moves: ReturnType<typeof movesFromString> = [];
  try {
    moves = movesFromString(text);
  } catch {
    moves = [];
  }
  if (!moves.length) throw new Error('认不出这份棋谱：支持 .lib、SGF 和坐标串（如 h8i9j10）');
  return { tree: kifuFromMoves(moves), format: 'moves', title: '', warnings: [] };
}
