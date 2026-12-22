import { useState } from 'preact/hooks';
import { VcfPoolManager } from './VcfPool.tsx';
import { SanshouManager } from './Sanshou.tsx';

/** 残局题库：VCF 和三手胜切换 */

/** 残局题库：VCF 和三手胜分开管，上面切换，各自有上传 */
export function PuzzlePools({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [tab, setTab] = useState<'vcf' | 'sanshou'>(() => (localStorage.getItem('renju.admin.pool') === 'sanshou' ? 'sanshou' : 'vcf'));
  const pick = (t: 'vcf' | 'sanshou') => {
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
      </div>
      {tab === 'vcf' ? <VcfPoolManager onOk={onOk} onError={onError} onOut={onOut} /> : <SanshouManager onOk={onOk} onError={onError} onOut={onOut} />}
    </div>
  );
}
