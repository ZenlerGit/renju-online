import { useState } from 'preact/hooks';
import { VcfPoolManager, CustomPuzzleList, type PoolTab } from './VcfPool.tsx';
import { SanshouManager } from './Sanshou.tsx';

/** 残局题库：VCF 和三手胜切换 */

export function PuzzlePools({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [tab, setTab] = useState<PoolTab>(() => {
    const v = localStorage.getItem('renju.admin.pool');
    return v === 'sanshou' || v === 'custom' ? v : 'vcf';
  });
  const pick = (t: PoolTab) => {
    setTab(t);
    try {
      localStorage.setItem('renju.admin.pool', t);
    } catch {
      /* 隐私模式忽略 */
    }
  };
  return (
    <div class="adm-stack">
      <div class="adm-seg" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'vcf'} class={tab === 'vcf' ? 'on' : ''} onClick={() => pick('vcf')}>VCF</button>
        <button type="button" role="tab" aria-selected={tab === 'sanshou'} class={tab === 'sanshou' ? 'on' : ''} onClick={() => pick('sanshou')}>三手胜</button>
        <button type="button" role="tab" aria-selected={tab === 'custom'} class={tab === 'custom' ? 'on' : ''} onClick={() => pick('custom')}>玩家出的题</button>
      </div>
      {tab === 'vcf' ? <VcfPoolManager onOk={onOk} onError={onError} onOut={onOut} /> : tab === 'sanshou' ? <SanshouManager onOk={onOk} onError={onError} onOut={onOut} /> : <CustomPuzzleList onError={onError} onOut={onOut} />}
    </div>
  );
}
