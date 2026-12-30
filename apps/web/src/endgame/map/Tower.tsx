import { go } from '../../nav.ts';
import { floorTop, floorWidth, towerArt, towerHeight } from './art.ts';
import { Scene, Seal } from './Scene.tsx';
import type { MapKind } from './trail.ts';

export interface Floor {
  key: string;
  seal: string;
  name: string;
  /** 几手 */
  moves: string;
  total: number;
  solved: number;
  hard?: boolean;
}

const WINDOWS = 10;

/** 外层：一层一级的宝塔，窗户亮几扇就是做了几成；floors 从最底下一层排起 */
export function Tower({ kind, floors, last, onOpen }: { kind: MapKind; floors: Floor[]; last?: string; onOpen: (key: string) => void }) {
  const n = floors.length;
  const at = Math.max(0, floors.findIndex((f) => f.key === last));
  return (
    <Scene
      kind="tower"
      deps={[n, floors[n - 1]?.hard, at]}
      layout={(screenH) => {
        const height = towerHeight(n, screenH);
        return { height, svg: towerArt(n, height, !!floors[n - 1]?.hard), focusY: floorTop(at, height) };
      }}
      head={
        <>
          <b class="em-title">残局</b>
          <span class="em-tabs">
            <button type="button" class={kind === 'vcf' ? 'on' : ''} onClick={() => kind !== 'vcf' && go('/endgame?s=vcf_practice', true)}>VCF</button>
            <button type="button" class={kind === 'vct' ? 'on' : ''} onClick={() => kind !== 'vct' && go('/endgame?s=sanshou', true)}>VCT</button>
          </span>
        </>
      }
    >
      {(height) =>
        floors.map((f, i) => {
          const lit = Math.ceil((f.solved / Math.max(1, f.total)) * WINDOWS);
          return (
            <button type="button" key={f.key} data-fade class={`em-floor${f.hard ? ' hard' : ''}`} style={{ width: `${floorWidth(i) - 32}px`, top: `${floorTop(i, height)}px` }} onClick={() => onOpen(f.key)}>
              <Seal text={f.seal} />
              <span class="em-floor-main">
                <b>{f.name}</b>
                <span class="em-windows">{Array.from({ length: WINDOWS }, (_, k) => <i key={k} class={k < lit ? 'on' : ''} />)}</span>
              </span>
              <span class="em-floor-side num">
                <em>{f.moves}</em>
                <small>{f.solved} / {f.total}</small>
              </span>
            </button>
          );
        })
      }
    </Scene>
  );
}
