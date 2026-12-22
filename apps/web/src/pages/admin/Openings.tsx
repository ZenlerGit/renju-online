import { useEffect, useState } from 'preact/hooks';
import { loadOpeningBook } from '../../openingBook.ts';
import type { OpeningBook } from '@renju/core';
import { type SiteConfig, type OpeningLabel } from '@renju/core';
import { call, Toggle, Field } from './shared.tsx';

/** 开局名称和棋形 */

// ---------- 默认设置 ----------

export function OpeningLabelsForm({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const [poolInfo, setPoolInfo] = useState<{ counts: { freestyle: number; renju: number }; legacyCounts?: { freestyle: number; renju: number }; engineReady: boolean } | null>(null);
  const [generating, setGenerating] = useState<'' | 'freestyle' | 'renju'>('');
  const [poolMessage, setPoolMessage] = useState('');
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [expandedId, setExpandedId] = useState<string>('');
  const refreshPools = () => void call<{ counts: { freestyle: number; renju: number }; legacyCounts?: { freestyle: number; renju: number }; engineReady: boolean }>('GET', '/api/manage/balanced').then((r) => r.ok && setPoolInfo(r.data));
  useEffect(() => { refreshPools(); void loadOpeningBook().then(setBook); }, []);
  const generate = async (rule: 'freestyle' | 'renju') => {
    if (generating) return;
    setGenerating(rule); setPoolMessage('正在用 Rapfi 生成并评分 5 手开局（最多 25 秒）…');
    const r = await call<{ accepted: number; attempts?: number; timedOut?: boolean; count: number; error?: string }>('POST', '/api/manage/balanced/generate', { rule, count: 5 });
    setGenerating('');
    if (r.ok) {
      const tip = r.data.timedOut ? '（已达单次超时上限，可再点一次继续生成）' : '';
      const extra = r.data.attempts ? `（尝试 ${r.data.attempts} 次）` : '';
      const err = r.data.error ? ` · ${r.data.error}` : '';
      setPoolMessage(`本次收录 ${r.data.accepted} 条${extra}，库中共 ${r.data.count} 条${tip}${err}`);
    } else {
      setPoolMessage(r.data.error ?? '生成失败');
    }
    refreshPools();
  };
  const clearPool = async (rule: 'freestyle' | 'renju', mode: 'lt5' | 'all') => {
    if (generating) return;
    const label = rule === 'freestyle' ? '无禁手' : '有禁手';
    const msg = mode === 'lt5' ? `确认清理${label}库中少于 5 手的旧开局？` : `确认清空全部${label}平衡开局库？`;
    if (!window.confirm(msg)) return;
    const r = await call<{ removed: number; count: number; error?: string }>('POST', '/api/manage/balanced/clear', { rule, mode });
    setPoolMessage(r.ok ? `已清理 ${r.data.removed} 条，${label}库剩余 ${r.data.count} 条。` : r.data.error ?? '清理失败');
    refreshPools();
  };
  const standards = c.openingLabels.filter((x) => x.kind === 'standard');
  const customs = c.openingLabels.filter((x) => x.kind === 'custom');
  const standardsAnywhere = standards.length > 0 && standards.every((x) => x.anywhere);
  // 新开局放在自定义开局最上面，不用翻到底找
  const add = () => set((site) => {
    const first = site.openingLabels.findIndex((x) => x.kind === 'custom');
    site.openingLabels.splice(first < 0 ? site.openingLabels.length : first, 0, { id: `custom-${Date.now()}`, kind: 'custom', name: '新开局', intro: '', enabled: true, anywhere: true, pattern: [[0, 0, 'black'], [0, -1, 'white'], [1, -1, 'black']] });
  });
  const update = (id: string, f: (label: OpeningLabel) => void) => set((site) => {
    const label = site.openingLabels.find((x) => x.id === id);
    if (label) f(label);
  });
  const remove = (id: string) => set((site) => (site.openingLabels = site.openingLabels.filter((x) => x.id !== id)));
  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <div class="adm-row-between"><h2 class="adm-h2">标准开局（{standards.length}）</h2><span class="adm-hint">按前三手的形状识别，旋转、镜像都认</span></div>
        <div class="adm-form"><Field label="黑 1 不在天元也识别" hint={standardsAnywhere ? '打开：黑 1 下在棋盘任何位置都认（平移也认）' : '关着：黑 1 必须下在天元才认'}><Toggle on={standardsAnywhere} label="黑 1 不在天元也识别" onChange={(v) => set((site) => site.openingLabels.forEach((x) => { if (x.kind !== 'standard') return; if (v) x.anywhere = true; else delete x.anywhere; }))} /></Field></div>
        <p class="adm-hint">对局第 3 手落下时，棋盘中间浮出开局名，之后停在棋盘左下角，点开能看介绍。复盘、复盘推演、历史对局、分享页也显示。</p>
        <p class="adm-hint">「显示知识库」：有禁手对局里，点开角标时在介绍下面显示《漱星阁开局指南》的胜负统计；下到第 4 手显示白 4 变例和它的打点，第 5 手显示是第几打、黑胜还是黑败，角标上也跟着写。知识库不能在后台改，机器人开局（交换、打点、选点）也按它走。</p>
        {([['direct-', '直指开局', '白 2 贴在黑 1 正上方'], ['indirect-', '斜指开局', '白 2 斜贴在黑 1 右上']] as const).map(([prefix, title, sub]) => (
          <div key={prefix} class="op-group">
            <div class="op-group-head"><b>{title}</b><span class="adm-hint">{sub} · 13 种</span></div>
            {standards.filter((x) => x.id.startsWith(prefix)).map((label) => {
              const bookEntry = book?.openings?.find((o) => o.code === label.id.replace('direct-', 'd').replace('indirect-', 'i') || o.name === label.name);
              const isExp = expandedId === label.id;
              return (
                <div key={label.id} class={`op-row${label.enabled ? '' : ' off'}`}>
                  <OpeningShape pattern={label.pattern} />
                  <div class="op-main">
                    <div class="op-line">
                      <span class="op-code">{label.id.replace('indirect-', 'I').replace('direct-', 'D')}</span>
                      <input class="adm-input op-name" aria-label={`${label.name}名称`} value={label.name} maxLength={30} onInput={(e) => update(label.id, (x) => (x.name = (e.target as HTMLInputElement).value))} />
                      <span class="grow" />
                      {bookEntry?.variants?.length ? (
                        <button type="button" class="adm-btn adm-btn-sm" onClick={() => setExpandedId(isExp ? '' : label.id)}>
                          {isExp ? '收起第4手' : `展开第4手 (${bookEntry.variants.length})`}
                        </button>
                      ) : null}
                      <span class="adm-hint">显示知识库</span>
                      <Toggle on={!!label.book} label={`${label.name}显示知识库`} onChange={(v) => update(label.id, (x) => (v ? (x.book = true) : delete x.book))} />
                      <span class="adm-hint">启用</span>
                      <Toggle on={label.enabled} label={`启用${label.name}`} onChange={(v) => update(label.id, (x) => (x.enabled = v))} />
                    </div>
                    <textarea class="adm-input adm-textarea op-intro" rows={3} aria-label={`${label.name}介绍`} maxLength={500} placeholder="开局介绍（点开角标时显示）" value={label.intro} onInput={(e) => update(label.id, (x) => (x.intro = (e.target as HTMLTextAreaElement).value))} />
                    {isExp && bookEntry?.variants?.length ? (
                      <div class="adm-card adm-pad" style={{ marginTop: '8px', display: 'grid', gap: '8px', background: 'rgba(0,0,0,0.02)' }}>
                        <span class="adm-hint">展开自定义每个第 4 手变例的显示名（留空则用原书名称）</span>
                        {bookEntry.variants.map((v) => (
                          <div key={v.name} class="row" style={{ gap: '8px', alignItems: 'center' }}>
                            <b style={{ minWidth: '58px', fontSize: '13px' }}>{v.name}</b>
                            <span class="adm-hint" style={{ minWidth: '72px' }}>{v.points.length} 个打点</span>
                            <input
                              class="adm-input"
                              style={{ flex: 1, minWidth: '120px' }}
                              placeholder={`显示名称（默认：${v.name}）`}
                              value={label.variantNames?.[v.name] ?? ''}
                              maxLength={24}
                              onInput={(e) => {
                                const val = (e.target as HTMLInputElement).value;
                                update(label.id, (x) => {
                                  const next = { ...(x.variantNames ?? {}) };
                                  if (val) next[v.name] = val;
                                  else delete next[v.name];
                                  if (Object.keys(next).length) x.variantNames = next;
                                  else delete x.variantNames;
                                });
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </section>
      <section class="adm-card adm-pad">
        <div class="adm-row-between"><h2 class="adm-h2">自定义开局（{customs.length}）</h2><button class="adm-btn adm-btn-sm" onClick={add}>＋ 新增开局</button></div>
        <p class="adm-hint">中间那颗是黑 1。在小棋盘上按顺序点出白 2、黑 3……最多 8 手，点已有的子可以拿掉。旋转、镜像后的同一形状都会认出来，你只要摆其中一种。</p>
        {customs.length === 0 ? <p class="adm-muted">还没有自定义开局。</p> : null}
        {customs.map((label) => (
          <div key={label.id} class="adm-card adm-pad" style={{ display: 'grid', gridTemplateColumns: '140px minmax(0, 1fr) auto', gap: '16px', alignItems: 'start', marginTop: '12px' }}>
            <PatternEditor pattern={label.pattern} onChange={(pattern) => update(label.id, (x) => (x.pattern = pattern))} />
            <div class="adm-form">
              <Field label="开局名称"><input class="adm-input" value={label.name} maxLength={30} onInput={(e) => update(label.id, (x) => (x.name = (e.target as HTMLInputElement).value))} /></Field>
              <Field label="开局介绍" wide><textarea class="adm-input adm-textarea" rows={6} maxLength={500} value={label.intro} onInput={(e) => update(label.id, (x) => (x.intro = (e.target as HTMLTextAreaElement).value))} /></Field>
              <Field label="启用标注"><Toggle on={label.enabled} label={`启用${label.name}`} onChange={(v) => update(label.id, (x) => (x.enabled = v))} /></Field>
              <Field label="棋盘任意位置都算" hint="关着时黑 1 必须下在天元"><Toggle on={!!label.anywhere} label="任意位置都算" onChange={(v) => update(label.id, (x) => (v ? (x.anywhere = true) : delete x.anywhere))} /></Field>
            </div>
            <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => remove(label.id)}>删除</button>
          </div>
        ))}
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">平衡开局库</h2>
        <p class="adm-hint">使用服务器 Rapfi 由 AI 试下前 5 手（全盘 15×15 不限落子范围）并按胜率范围筛选平衡局面。每次生成 5 条（单次最长 25 秒，避免网关超时），可多次点击叠加。建房时会从对应规则的库中随机抽取，执黑方随机。先保存胜率范围，再手动点击生成。</p>
        <div class="adm-form">
          <Field label="黑方估算胜率下限" hint="0–100%，例如 46"><input class="adm-input" type="number" min="0" max="100" step="1" value={Math.round(c.balancedWinrate.min * 100)} onInput={(e) => set((site) => (site.balancedWinrate.min = Number((e.target as HTMLInputElement).value) / 100))} /></Field>
          <Field label="黑方估算胜率上限" hint="需高于下限"><input class="adm-input" type="number" min="1" max="100" step="1" value={Math.round(c.balancedWinrate.max * 100)} onInput={(e) => set((site) => (site.balancedWinrate.max = Number((e.target as HTMLInputElement).value) / 100))} /></Field>
        </div>
        <div class="adm-row-between" style={{ marginTop: '16px', flexWrap: 'wrap', gap: '10px' }}>
          <span class="small">
            无禁手库：{poolInfo?.counts.freestyle ?? '…'} 条{poolInfo?.legacyCounts?.freestyle ? `（旧<5手 ${poolInfo.legacyCounts.freestyle}）` : ''}
            　·　有禁手库：{poolInfo?.counts.renju ?? '…'} 条{poolInfo?.legacyCounts?.renju ? `（旧<5手 ${poolInfo.legacyCounts.renju}）` : ''}
            　·　Rapfi：{poolInfo ? (poolInfo.engineReady ? '可用' : '不可用') : '检查中'}
          </span>
          <span class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <button class="adm-btn adm-btn-sm" disabled={!!generating || !poolInfo?.engineReady} onClick={() => void generate('freestyle')}>{generating === 'freestyle' ? '生成中…' : '生成无禁平衡'}</button>
            <button class="adm-btn adm-btn-sm" disabled={!!generating || !poolInfo?.engineReady} onClick={() => void generate('renju')}>{generating === 'renju' ? '生成中…' : '生成有禁平衡'}</button>
            {poolInfo?.legacyCounts?.freestyle ? <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={!!generating} onClick={() => void clearPool('freestyle', 'lt5')}>清理无禁旧&lt;5手</button> : null}
            {poolInfo?.legacyCounts?.renju ? <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={!!generating} onClick={() => void clearPool('renju', 'lt5')}>清理有禁旧&lt;5手</button> : null}
            <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={!!generating || !poolInfo?.counts.freestyle} onClick={() => void clearPool('freestyle', 'all')}>清空无禁库</button>
            <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={!!generating || !poolInfo?.counts.renju} onClick={() => void clearPool('renju', 'all')}>清空有禁库</button>
          </span>
        </div>
        {poolMessage ? <p class="adm-hint" role="status">{poolMessage}</p> : null}
      </section>
    </div>
  );
}

/** 小棋盘上画出开局棋形（按顺序标号），至少 5×5，大的棋形自动放大范围 */
export function OpeningShape({ pattern, size = 72 }: { pattern: OpeningLabel['pattern']; size?: number }) {
  const r = Math.max(2, ...pattern.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
  // 边上留半格多一点，边线上的子不会被裁掉
  const n = r * 2 + 1, cell = size / (n - 1 + 1.2), pad = cell * 0.6, at = (v: number) => pad + (v + r) * cell;
  return (
    <svg class="op-shape" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`棋形：${pattern.length} 手`}>
      <rect width={size} height={size} rx="6" fill="#e6c08a" />
      {Array.from({ length: n }, (_, i) => <path key={i} d={`M${pad} ${pad + i * cell}H${size - pad}M${pad + i * cell} ${pad}V${size - pad}`} stroke="#9a7444" stroke-width=".7" />)}
      {pattern.map(([x, y, stone], i) => (
        <g key={i}>
          <circle cx={at(x)} cy={at(y)} r={cell * 0.44} fill={stone === 'black' ? '#1c1b19' : '#fff'} stroke="#1c1b19" stroke-width={stone === 'black' ? 0 : 0.8} />
          <text x={at(x)} y={at(y) + cell * 0.17} text-anchor="middle" font-size={cell * 0.48} font-weight="700" fill={stone === 'black' ? '#fff' : '#1c1b19'}>{i + 1}</text>
        </g>
      ))}
    </svg>
  );
}

export function PatternEditor({ pattern, onChange }: { pattern: OpeningLabel['pattern']; onChange: (pattern: OpeningLabel['pattern']) => void }) {
  const stones = pattern.slice(1);
  const at = (i: number) => 12 + i * 12;
  const pick = (x: number, y: number) => {
    const dx = x - 4, dy = y - 4;
    if (dx === 0 && dy === 0) return;
    const exists = stones.findIndex((p) => p[0] === dx && p[1] === dy);
    let next = stones.map((p) => [...p] as OpeningLabel['pattern'][number]);
    if (exists >= 0) next.splice(exists, 1);
    else if (next.length < 7) next.push([dx, dy, 'white']);
    // 第一手黑棋在原点，之后按摆放顺序白、黑交替
    next = next.map((p, i) => [p[0], p[1], i % 2 === 0 ? 'white' : 'black']);
    onChange([[0, 0, 'black'], ...next]);
  };
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label="自定义开局棋形" style={{ width: '140px', maxWidth: '100%', background: '#e6c08a', borderRadius: '8px', touchAction: 'manipulation' }} onClick={(e) => {
      const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
      const x = Math.max(0, Math.min(8, Math.round(((e.clientX - box.left) / box.width * 120 - 12) / 12)));
      const y = Math.max(0, Math.min(8, Math.round(((e.clientY - box.top) / box.height * 120 - 12) / 12)));
      pick(x, y);
    }}>
      {Array.from({ length: 9 }, (_, i) => <g key={i}><path d={`M12 ${at(i)}H108 M${at(i)} 12V108`} stroke="#7a5428" stroke-width=".7" /></g>)}
      {pattern.map(([x, y, stone], i) => <g key={`${x}-${y}`}><circle cx={at(x + 4)} cy={at(y + 4)} r="5" fill={stone === 'black' ? '#171614' : '#fff'} stroke="#5b4a35" /><text x={at(x + 4)} y={at(y + 4) + 2.5} text-anchor="middle" font-size="6" fill={stone === 'black' ? '#fff' : '#222'}>{i + 1}</text></g>)}
    </svg>
  );
}
