import { BOARD_SIZE, type Point } from '../board.ts';
import { KIFU_ROOT, KifuTree } from './tree.ts';

/**
 * 读 SGF 棋谱（renju.net、五子棋小工具、半步等导出的）。
 * 语法解析移植自半步五子棋（MIT）formats.ts 的 parseSgfCollection：同名属性合并、大写坐标也收、
 * 用显式栈处理很深的变化。
 *
 * 读进打谱树：B / W 是着法，C 是注释，N 当棋盘文字；LB / CR / TR / SQ / MA 是停在这个节点时
 * 棋盘上的字和符号，变成挂在这个节点下的棋盘文字。只读第一盘；AB / AW 摆子局面不支持。
 */

interface SgfNode {
  props: Record<string, string[]>;
  children: SgfNode[];
}

function parseSgfCollection(text: string): SgfNode[] {
  let index = 0;
  const skipSpace = () => {
    while (/\s|\0/.test(text[index] ?? '')) index += 1;
  };
  const value = () => {
    index += 1;
    let result = '';
    let closed = false;
    while (index < text.length) {
      const char = text[index++]!;
      if (char === ']') {
        closed = true;
        break;
      }
      if (char === '\\' && index < text.length) {
        const escaped = text[index++]!;
        if (escaped === '\r' && text[index] === '\n') index += 1;
        else if (escaped !== '\n') result += escaped;
      } else result += char;
    }
    if (!closed) throw new Error('SGF 属性值缺少 ]');
    return result;
  };
  const node = (): SgfNode => {
    index += 1;
    const props: Record<string, string[]> = {};
    skipSpace();
    while (/[A-Za-z0-9]/.test(text[index] ?? '')) {
      let key = '';
      while (/[A-Za-z0-9]/.test(text[index] ?? '')) key += text[index++]!.toUpperCase();
      skipSpace();
      if (text[index] !== '[') throw new Error(`SGF 属性 ${key} 缺少值`);
      const list = props[key] || (props[key] = []);
      while (text[index] === '[') {
        list.push(value());
        skipSpace();
      }
    }
    return { props, children: [] };
  };
  const beginTree = (): { root: SgfNode | null; tail: SgfNode | null } => {
    skipSpace();
    if (text[index] !== '(') throw new Error('SGF 缺少 (');
    index += 1;
    skipSpace();
    let root: SgfNode | null = null;
    let tail: SgfNode | null = null;
    while (text[index] === ';') {
      const current = node();
      if (!root) root = current;
      if (tail) tail.children.push(current);
      tail = current;
      skipSpace();
    }
    return { root, tail };
  };
  const tree = (): SgfNode => {
    const frames = [beginTree()];
    while (frames.length) {
      if (text[index] === '(') {
        frames.push(beginTree());
        continue;
      }
      if (text[index] !== ')') throw new Error(`SGF 没有闭合（第 ${index + 1} 个字符）`);
      index += 1;
      const current = frames.pop()!;
      if (!current.root) throw new Error('SGF 里没有节点');
      if (!frames.length) return current.root;
      frames[frames.length - 1]!.tail?.children.push(current.root);
      skipSpace();
    }
    throw new Error('SGF 里没有节点');
  };
  skipSpace();
  const trees: SgfNode[] = [];
  while (index < text.length) {
    if (text[index] !== '(') break;
    trees.push(tree());
    skipSpace();
  }
  if (!trees.length) throw new Error('SGF 里没有棋谱');
  return trees;
}

function sgfPoint(v: string | undefined): Point | null {
  if (!v || v.length < 2) return null;
  const s = v.toLowerCase();
  const x = s.charCodeAt(0) - 97;
  const y = s.charCodeAt(1) - 97;
  return x >= 0 && y >= 0 && x < BOARD_SIZE && y < BOARD_SIZE ? { x, y } : null;
}

const SHAPES: [string, string][] = [['CR', '○'], ['TR', '△'], ['SQ', '■'], ['MA', '×']];

export function looksLikeSgf(text: string): boolean {
  return /^\s*\(\s*;/.test(text);
}

export function parseSgf(text: string): { tree: KifuTree; title: string; warnings: string[] } {
  const first = parseSgfCollection(text)[0]!;
  const size = Number(first.props.SZ?.[0] ?? BOARD_SIZE);
  if (size !== BOARD_SIZE) throw new Error(`只支持 15 路棋盘（这份是 ${size} 路）`);
  const warnings: string[] = [];
  const tree = new KifuTree();

  const annotate = (at: number, props: Record<string, string[]>) => {
    if (props.C?.[0]) tree.setComment(at, props.C[0]);
    if (props.N?.[0] && at !== KIFU_ROOT) tree.setBoardText(at, props.N[0]);
    for (const [key, glyph] of SHAPES) {
      for (const v of props[key] ?? []) {
        const p = sgfPoint(v);
        if (p) tree.addLabel(at, p, glyph);
      }
    }
    for (const v of props.LB ?? []) {
      const sep = v.indexOf(':');
      const p = sgfPoint(sep >= 0 ? v.slice(0, sep) : v);
      const label = (sep >= 0 ? v.slice(sep + 1) : '').trim();
      if (p && label) tree.addLabel(at, p, label);
    }
  };

  let skipped = 0;
  const pending: { parent: number; node: SgfNode }[] = [];
  const hasMove = (n: SgfNode) => 'B' in n.props || 'W' in n.props;
  if (hasMove(first)) pending.push({ parent: KIFU_ROOT, node: first });
  else {
    if (first.props.AB || first.props.AW) warnings.push('这份 SGF 是摆子局面，摆的子没有读进来');
    annotate(KIFU_ROOT, first.props);
    for (let i = first.children.length - 1; i >= 0; i--) pending.push({ parent: KIFU_ROOT, node: first.children[i]! });
  }
  while (pending.length) {
    const { parent, node } = pending.pop()!;
    const p = sgfPoint(node.props.B?.[0] ?? node.props.W?.[0]);
    let at = parent;
    if (p) {
      const hit = tree.moveAt(parent, p);
      at = hit >= 0 ? hit : tree.addMove(parent, p);
    } else if (hasMove(node)) skipped++;
    annotate(at, node.props);
    for (let i = node.children.length - 1; i >= 0; i--) pending.push({ parent: at, node: node.children[i]! });
  }
  if (skipped) warnings.push(`有 ${skipped} 手停一手或坐标不对，跳过了`);
  return { tree, title: first.props.GN?.[0] ?? first.props.EV?.[0] ?? '', warnings };
}
