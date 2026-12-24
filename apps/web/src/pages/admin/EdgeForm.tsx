import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { COLUMN_LETTERS, DEFAULT_EDGE_POINTS, symmetricPoints, toCoord, type Point, type SiteConfig } from '@renju/core';
import { Toggle } from './kit.tsx';

type Lib = 'freestyle' | 'renju';

/**
 * 边角开局的点位：无禁、有禁各一张 15×15 棋盘，点一下标上或取消（绿点是黑第一手能下的点）。
 * 对称标点开着时，点一个就把 8 个对称位置一起改。跟着右上角「保存」提交。
 */
export function EdgePointsCard({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const [lib, setLib] = useState<Lib>('freestyle');
  const [sym, setSym] = useState(true);
  const points = c.edgePoints[lib];
  const has = (p: Point) => points.some((q) => q.x === p.x && q.y === p.y);
  const toggle = (p: Point) =>
    set((site) => {
      const on = has(p);
      const list = site.edgePoints[lib].filter((q) => !(sym ? symmetricPoints(p) : [p]).some((r) => r.x === q.x && r.y === q.y));
      site.edgePoints[lib] = on ? list : [...list, ...(sym ? symmetricPoints(p) : [p])];
    });
  return (
    <section class="adm-card adm-pad">
      <h2 class="adm-h2">边角开局点位</h2>
      <p class="adm-hint">点棋盘标出黑第一手能下的点，绿色是能下。只限第一手，后面不管。一个点都没有时，建房里不出现这种边角开局。</p>
      <div class="row" style={{ gap: '8px', margin: '10px 0' }}>
        {(['freestyle', 'renju'] as const).map((k) => (
          <button key={k} class={`adm-btn adm-btn-sm${lib === k ? ' adm-btn-primary' : ''}`} aria-pressed={lib === k} onClick={() => setLib(k)}>
            {k === 'freestyle' ? '无禁手' : '有禁手'}
          </button>
        ))}
      </div>
      <div class="edge-edit">
        <div class="edge-grid" role="group" aria-label={`${lib === 'freestyle' ? '无禁' : '有禁'}边角点位`}>
          <span />
          {[...COLUMN_LETTERS].map((l) => <span key={l} class="edge-axis">{l}</span>)}
          {Array.from({ length: 15 }, (_, y) => (
            <Fragment key={y}>
              <span class="edge-axis">{15 - y}</span>
              {Array.from({ length: 15 }, (_, x) => {
                const p = { x, y };
                const on = has(p);
                return (
                  <button key={`${x},${y}`} class={`edge-cell${on ? ' on' : ''}${x === 7 && y === 7 ? ' star' : ''}`} aria-label={toCoord(p)} aria-pressed={on} onClick={() => toggle(p)} />
                );
              })}
            </Fragment>
          ))}
        </div>
        <div class="adm-stack" style={{ gap: '10px' }}>
          <span class="bold">已标 {points.length} 个点</span>
          <div class="row" style={{ gap: '8px' }}><Toggle label="对称标点" on={sym} onChange={setSym} /><span>对称标点（点一个，8 个对称位置一起改）</span></div>
          <div class="row" style={{ gap: '8px' }}>
            <button class="adm-btn adm-btn-sm" onClick={() => set((site) => (site.edgePoints[lib] = []))}>清空</button>
            <button class="adm-btn adm-btn-sm" onClick={() => set((site) => (site.edgePoints[lib] = DEFAULT_EDGE_POINTS[lib].map((p) => ({ ...p }))))}>恢复默认</button>
          </div>
          <p class="adm-hint">默认点是 Rapfi 和《五子棋边角开局定式》里黑胜率在 50% 上下的点：无禁 H2、G2、F2 三种共 20 点；有禁 H3、G3、F3、D4 四种共 24 点。无禁想要靠角的点可以加 D3 这一组（黑稍好）。</p>
        </div>
      </div>
    </section>
  );
}
