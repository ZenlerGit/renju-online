import { BOARD_SIZE, type Point } from '../board.ts';
import { KIFU_ROOT, KifuFlag, KifuTree } from './tree.ts';

/**
 * 读 RenLib 的 .lib 棋谱（五子棋小工具、RenLib 导出的谱）。
 * 读法移植自半步五子棋（MIT）的 importRenLibLegacy，对照 RenLib 官方读取器的行为。
 *
 * 格式：20 字节文件头（FF "RenLib" FF 主版本 次版本 + 10 个 FF），之后按深度优先排着节点，每个节点：
 * - 位置 1 字节：0 = 不在棋盘上；否则 列 = 低 4 位 - 1，行 = 高 4 位（0 = 最上面一行）
 * - 标志 1 字节：0x80 后面还有兄弟（入栈）；0x40 没有子节点（出栈回到最近的分叉）；
 *   0x20 旧格式注释；0x10 标记；0x08 注释；0x04 起始点；0x02 不是着法（棋盘文字）；0x01 后面还有 2 字节扩展
 * - 扩展第二字节最低位 = 后面还有一段棋盘文字
 * - 文字：GBK，以 0 结尾，按 2 字节对齐
 */

export interface RenLibResult {
  tree: KifuTree;
  warnings: string[];
  stats: { nodes: number; moves: number; comments: number; labels: number; virtual: number };
}

const HEADER = [0xff, 0x52, 0x65, 0x6e, 0x4c, 0x69, 0x62, 0xff];

/** 最外一圈的子当成虚手（作者凑轮次摆的），见 KifuFlag.Virtual */
function onEdge(p: Point): boolean {
  return p.x === 0 || p.y === 0 || p.x === BOARD_SIZE - 1 || p.y === BOARD_SIZE - 1;
}

export function isRenLib(bytes: Uint8Array): boolean {
  return HEADER.every((b, i) => bytes[i] === b) || bytes[0] === 0x78;
}

export function parseRenLib(bytes: Uint8Array): RenLibResult {
  const warnings: string[] = [];
  let at = 0;
  if (HEADER.every((b, i) => bytes[i] === b)) {
    const major = bytes[8]!;
    const minor = bytes[9]!;
    if (major * 100 + minor > 304) throw new Error(`暂不支持 RenLib ${major}.${minor}`);
    at = 20;
  } else if (bytes[0] !== 0x78) {
    throw new Error('不是 RenLib 棋谱（文件头不对）');
  }

  const gbk = new TextDecoder('gb18030');
  const readText = (old: boolean): string => {
    const out: number[] = [];
    while (at + 1 < bytes.length) {
      const a = bytes[at]!;
      const b = bytes[at + 1]!;
      at += 2;
      if (old) {
        out.push(a & 0x7f);
        if (a & 0x80) break;
        out.push(b & 0x7f);
        if (b & 0x80) break;
      } else {
        if (a === 0) break;
        out.push(a);
        if (b === 0) break;
        out.push(b);
      }
    }
    if (old) return String.fromCharCode(...out);
    return gbk.decode(Uint8Array.from(out));
  };

  const tree = new KifuTree();
  const stats = { nodes: 1, moves: 0, comments: 0, labels: 0, virtual: 0 };
  const stack: number[] = [];
  let parent = KIFU_ROOT;
  let first = true;
  while (at + 1 < bytes.length) {
    const pos = bytes[at]!;
    const info = bytes[at + 1]!;
    at += 2;
    let ext = 0;
    if (info & 0x01) {
      if (at + 1 >= bytes.length) break;
      ext = bytes[at + 1]!;
      at += 2;
    }
    const x = (pos % 16) - 1;
    const y = Math.floor(pos / 16);
    const p = pos !== 0 && x >= 0 && x < BOARD_SIZE && y < BOARD_SIZE ? { x, y } : null;
    let node = parent;
    // 第一条记录不在棋盘上时就是根本身（带着整份谱的说明）
    if (!(first && !p)) {
      if (pos !== 0 && !p) warnings.push(`跳过坐标不对的节点（${pos}）`);
      else if (p && !(info & 0x02)) {
        const virtual = onEdge(p);
        node = tree.addMove(parent, p, virtual ? KifuFlag.Virtual : 0);
        stats.moves++;
        if (virtual) stats.virtual++;
        stats.nodes++;
      } else {
        node = tree.addLabel(parent, p);
        stats.nodes++;
      }
    }
    first = false;

    // 新旧两种注释都带的老文件以旧注释为准，不然后面的字节全错位
    if (info & 0x20) {
      const text = readText(true);
      if (text) { tree.setComment(node, text); stats.comments++; }
    } else if (info & 0x08) {
      const text = readText(false);
      if (text) { tree.setComment(node, text); stats.comments++; }
    }
    if (ext & 0x01) {
      const text = readText(false);
      if (text) { tree.setBoardText(node, text); stats.labels++; }
    }
    if (info & 0x10) tree.addFlags(node, KifuFlag.Mark);

    // 两个标志互不排斥：一个节点可以既有兄弟又是这条分支的末端
    if (info & 0x80) stack.push(node);
    if (info & 0x40) {
      const back = stack.pop();
      parent = back !== undefined ? tree.parent(back) : KIFU_ROOT;
    } else {
      parent = node;
    }
  }
  if (!stats.moves) throw new Error('谱里没有着法');
  return { tree, warnings, stats };
}
