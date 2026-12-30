import { Purse } from '../../economy/parts.tsx';
import { ART_W, FLOOR_H, floorTop, floorWidth, towerArt, towerHeight } from './art.ts';
import { Scene, Seal } from './Scene.tsx';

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

/** 外层：一层一级的宝塔，窗户亮几扇就是做了几成；整层楼（连屋顶）都能点；floors 从最底下一层排起 */
export function Tower({ floors, last, onOpen }: { floors: Floor[]; last?: string; onOpen: (key: string) => void }) {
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
      head={<><b class="em-title">残局</b><span class="grow" /><Purse /></>}
    >
      {(height) =>
        floors.map((f, i) => {
          const lit = Math.ceil((f.solved / Math.max(1, f.total)) * WINDOWS);
          return (
            <button type="button" key={f.key} class={`em-floor${f.hard ? ' hard' : ''}`} style={{ top: `${floorTop(i, height)}px`, height: `${FLOOR_H}px`, padding: `43px ${(ART_W - floorWidth(i)) / 2 + 16}px 10px` }} onClick={() => onOpen(f.key)}>
              <span data-fade class="em-plaque">
                <Seal text={f.seal} />
                <span class="em-floor-main">
                  <b>{f.name}</b>
                  <span class="em-windows">{Array.from({ length: WINDOWS }, (_, k) => <i key={k} class={k < lit ? 'on' : ''} />)}</span>
                </span>
                <span class="em-floor-side num">
                  <em>{f.moves}</em>
                  <small>{f.solved} / {f.total}</small>
                </span>
              </span>
            </button>
          );
        })
      }
    </Scene>
  );
}
