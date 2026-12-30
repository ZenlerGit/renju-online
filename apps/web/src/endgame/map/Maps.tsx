import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { go, up } from '../../nav.ts';
import { useDoing } from '../../presence.ts';
import { HARD_LEVEL, loadHardPuzzles, loadVcfIds, type VcfIds } from '../puzzles.ts';
import { loadVctIds, loadVctIndex, vctFloors, vctUrl, type VctFloor } from '../vct.ts';
import { Tower, type Floor } from './Tower.tsx';
import { Trail, type HardInfo } from './Trail.tsx';
import { countSolved, floorName, lastFloor, lastPuzzle, nextUp, shortMoves, type PuzzleSet } from './trail.ts';

export const vcfUrl = (level: number, no?: number): string => `/endgame?s=vcf_practice&lv=${level}${no ? `&p=${no}` : ''}`;

/** 还没读好、读不到时的空画面 */
export function Blank({ kind, children }: { kind: string; children?: ComponentChildren }) {
  return (
    <div class={`em-scene ${kind}`}>
      <div class="em-head"><button type="button" class="em-back" onClick={() => up()} aria-label="返回">‹</button></div>
      <div class="em-empty">{children}</div>
    </div>
  );
}

const FAIL = '题库读不到，稍后再试';

/** VCF：level 为 null 是宝塔，否则是那一级的路；困难模式（0 级）在塔顶，有题才有 */
export function VcfMap({ level, levels, solved }: { level: number | null; levels: { level: number; name: string; movesLabel: string }[]; solved: ReadonlySet<string> }) {
  const [ids, setIds] = useState<VcfIds | null | 'fail'>(null);
  const [hard, setHard] = useState<HardInfo | null>(null);
  useDoing(level === null ? null : level === HARD_LEVEL ? '困难模式选题' : `第 ${level} 级选题`);
  useEffect(() => void loadVcfIds().then(setIds, () => setIds('fail')), []);
  useEffect(() => {
    if (level === HARD_LEVEL) void loadHardPuzzles().then((l) => setHard(new Map(l.map((p) => [p.id, { side: p.side, moves: p.line!.length }]))));
  }, [level]);

  const kind = level === null ? 'tower' : level === HARD_LEVEL ? 'night' : 'day';
  if (ids === 'fail') return <Blank kind={kind}>{FAIL}</Blank>;
  if (!ids || (level === HARD_LEVEL && !hard)) return <Blank kind={kind} />;

  if (level === null) {
    const floor = (key: number, f: Pick<Floor, 'seal' | 'name' | 'moves' | 'hard'>, list: string[]): Floor => ({ key: String(key), ...f, total: list.length, solved: countSolved(list, solved) });
    const floors = levels.map((l, i) => floor(l.level, { seal: floorName(i + 1), name: l.name, moves: shortMoves(l.movesLabel) }, ids.levels[l.level] ?? [])).filter((f) => f.total);
    if (ids.hard.length) floors.push(floor(HARD_LEVEL, { seal: '难', name: '困难模式', moves: '', hard: true }, ids.hard));
    if (!floors.length) return <Blank kind={kind}>还没有题</Blank>;
    return <Tower floors={floors} last={lastFloor('vcf')} onOpen={(k) => go(vcfUrl(Number(k)))} />;
  }

  const list = level === HARD_LEVEL ? ids.hard : (ids.levels[level] ?? []);
  if (!list.length) return <Blank kind={kind}>还没有题</Blank>;
  const at = levels.findIndex((l) => l.level === level);
  const isHard = level === HARD_LEVEL;
  return (
    <Trail
      seal={isHard ? '难' : floorName(at + 1)}
      name={isHard ? '困难模式' : levels[at]!.name}
      moves={isHard ? '' : shortMoves(levels[at]!.movesLabel)}
      sets={[{ key: String(level), name: '', ids: list }]}
      solved={solved}
      last={lastPuzzle('vcf', String(level))}
      seed={level}
      hard={isHard ? hard! : undefined}
      onOpen={(_, i) => go(vcfUrl(level, i + 1))}
    />
  );
}

/** VCT：setKey 为 null 是宝塔（一层一个分类），否则是题集所在那一层的路，一个题集接一个题集 */
export function VctMap({ setKey, solved }: { setKey: string | null; solved: ReadonlySet<string> }) {
  const [data, setData] = useState<{ floors: VctFloor[]; ids: Record<string, string[]> } | null | 'fail'>(null);
  useEffect(() => void Promise.all([loadVctIndex(), loadVctIds()]).then(([d, ids]) => setData({ floors: vctFloors(d.sets), ids }), () => setData('fail')), []);
  const floor = data && data !== 'fail' && setKey ? data.floors.find((f) => f.sets.some((s) => s.key === setKey)) : undefined;
  useDoing(floor && `${floor.name} 选题`);

  const kind = setKey ? 'day' : 'tower';
  if (data === 'fail') return <Blank kind={kind}>{FAIL}</Blank>;
  if (!data) return <Blank kind={kind} />;
  const setsOf = (f: VctFloor): PuzzleSet[] => f.sets.map((s) => ({ key: s.key, name: s.name, ids: data.ids[s.key] ?? [] }));

  if (!setKey) {
    if (!data.floors.length) return <Blank kind={kind}>还没有题</Blank>;
    const floors = data.floors.map((f, i): Floor => {
      const all = setsOf(f).flatMap((s) => s.ids);
      return { key: f.name, seal: floorName(i + 1), name: f.name, moves: '', total: all.length, solved: countSolved(all, solved) };
    });
    const open = (name: string) => {
      const sets = setsOf(data.floors.find((f) => f.name === name)!);
      const last = lastPuzzle('vct', name);
      const left = (s: PuzzleSet) => nextUp(s.ids, solved) >= 0;
      go(vctUrl((sets.find((s) => last && s.ids.includes(last) && left(s)) ?? sets.find(left) ?? sets[0]!).key));
    };
    return <Tower floors={floors} last={lastFloor('vct')} onOpen={open} />;
  }

  if (!floor) return <Blank kind={kind}>还没有题</Blank>;
  const at = data.floors.indexOf(floor);
  return <Trail seal={floorName(at + 1)} name={floor.name} moves="" sets={setsOf(floor)} solved={solved} last={lastPuzzle('vct', floor.name)} seed={at + 20} onOpen={(s, i) => go(vctUrl(s.key, i))} />;
}
