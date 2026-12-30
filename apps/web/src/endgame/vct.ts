import type { SanshouPuzzle } from './SanshouView.tsx';

/** VCT 题库的读取和网址。题集按分类分层，见 vctFloors */
export interface VctSet {
  name: string;
  key: string;
  count: number;
  /** 分类：宝塔上一类一层 */
  group: string;
}

export interface VctIndex {
  sets: VctSet[];
  /** 每人每天能看几道题的答案 */
  answersPerDay: number;
  /** 防守方现场算的节点数和最长秒数 */
  defendNodes: number;
  defendSeconds: number;
}

const cache = new Map<string, Promise<unknown>>();
/** 读 /sanshou/ 下的文件，同一个只读一次，失败了下次重读 */
function loadJson<T>(name: string): Promise<T> {
  let p = cache.get(name) as Promise<T> | undefined;
  if (!p) {
    p = fetch(`/sanshou/${name}`, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(name));
    cache.set(name, p);
  }
  return p;
}

export const loadVctIndex = () => loadJson<VctIndex>('index.json');
export const loadVctSet = (key: string) => loadJson<{ puzzles: SanshouPuzzle[] }>(`set-${key}.json`).then((d) => d.puzzles);
/** 每个题集的题号，按做题的顺序 */
export const loadVctIds = () => loadJson<Record<string, string[]>>('ids.json');
/** VCT 题目总数（残局主页横条上显示） */
export const loadVctTotal = () => loadVctIndex().then((d) => d.sets.reduce((n, x) => n + x.count, 0));

/** 宝塔 → 题集 → 做题，记在网址里：?s=sanshou&set=题集&p=第几题（从 0 起） */
export function vctUrl(set?: string | null, p?: number | null): string {
  return `/endgame?s=sanshou${set ? `&set=${set}` : ''}${set && p != null ? `&p=${p}` : ''}`;
}

export interface VctFloor {
  name: string;
  sets: VctSet[];
}

/** 按分类分层：先后按这一类第一个题集在后台排的位置，超难题总在最上面 */
export function vctFloors(sets: VctSet[]): VctFloor[] {
  const floors: VctFloor[] = [];
  for (const x of sets) {
    const f = floors.find((y) => y.name === x.group);
    if (f) f.sets.push(x);
    else floors.push({ name: x.group, sets: [x] });
  }
  return floors.sort((a, b) => Number(a.name === '超难题') - Number(b.name === '超难题'));
}
