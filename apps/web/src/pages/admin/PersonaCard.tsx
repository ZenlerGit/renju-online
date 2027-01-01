import { useEffect, useRef, useState } from 'preact/hooks';
import { AVATARS, PERSONA_GROW_GAMES, PERSONA_LIMITS, PERSONA_OPENINGS_MAX, STANDARD_OPENING_LABELS, personaLevel, rankLabel, ratingMode, type Persona, type PlayerCard, type RatingConfig } from '@renju/core';
import { call, Card, Num, Select, Toggle } from './kit.tsx';

type Row = Persona & { card?: PlayerCard };
const PATH = '/api/manage/personas';
const FRESH: Row = { id: '', nickname: '', avatar: '', level: 3, peak: 6, tricky: 1, pace: 5, attack: 0, four: 1, openings: [], soft: 1, quit: 2, from: 0, to: 24, daily: 0, cap: 0, on: true };

/** 后台「分身」：名单、强弱、战绩，和它们用的模型文件；改一个存一个，不跟页面底下的「保存」走 */
export function PersonaCard({ rating, onOut }: { rating: RatingConfig; onOut: () => void }) {
  const [data, setData] = useState<{ model: boolean; list: Row[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const load = () => void call<{ model: boolean; list: Row[] }>('GET', PATH).then((r) => (r.status === 401 ? onOut() : r.ok && setData(r.data)));
  useEffect(load, []);
  const send = async (path: string, body: unknown) => {
    const r = await call('POST', path, body);
    setError(r.ok ? '' : (r.data.error ?? '没存上，再试一次'));
    if (r.ok) load();
    return r.ok;
  };
  const upload = async (f: File) => {
    const raw = await f.text().then(JSON.parse).catch(() => null);
    await send(`${PATH}/model`, raw);
  };
  return (
    <Card title="分身" note={data?.model === false ? '还没有模型文件，分身上不了场。先上传「分身模型.json」。' : `强弱 1 最弱、9 最强；骗招 0 不走、3 很爱走；进攻性负数慢慢下、正数爱冲四活三；冲四习惯 0 只在有用时冲、越大越爱白冲；爱下的开局最多 ${PERSONA_OPENINGS_MAX} 个。每下 ${PERSONA_GROW_GAMES} 盘长一级，长到「最高」为止，开局吃过亏的走法会少下。好说话：越大越肯同意悔棋；爱认输：0 下到底，越大输定了越早认。出没是北京时间，可以跨夜，每天上下线会错开几分钟；盘数和最高分填 0 是不限。改完点那一行的「存」。`}>
      {error ? <p class="adm-note" role="alert">{error}</p> : null}
      {data?.list.map((p) => <PersonaRow key={p.id} row={p} rating={rating} onSave={(v) => send(PATH, v)} />)}
      {adding ? <PersonaRow row={FRESH} rating={rating} onSave={async (v) => ((await send(PATH, v)) ? (setAdding(false), true) : false)} /> : null}
      <div class="adm-match-rules">
        {adding ? null : <button type="button" class="adm-btn" onClick={() => setAdding(true)}>+ 加一个</button>}
        <button type="button" class="adm-btn" onClick={() => file.current!.click()}>{data?.model ? '换模型文件' : '上传模型文件'}</button>
        <input ref={file} type="file" hidden accept=".json" onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void upload(f);
        }} />
      </div>
    </Card>
  );
}

function PersonaRow({ row, rating, onSave }: { row: Row; rating: RatingConfig; onSave: (p: Persona) => Promise<boolean> }) {
  const [p, setP] = useState<Persona>(row);
  const [dirty, setDirty] = useState(!row.id);
  const edit = (more: Partial<Persona>) => (setP({ ...p, ...more }), setDirty(true));
  const num = (k: keyof typeof PERSONA_LIMITS, name: string, unit?: string) => (
    <label>{name} <Num label={`${p.nickname}${name}`} value={p[k]} lo={PERSONA_LIMITS[k][0]} hi={PERSONA_LIMITS[k][1]} unit={unit} onChange={(v) => edit({ [k]: v })} /></label>
  );
  const c = row.card;
  const r = c?.ratings[ratingMode(1)];
  return (
    <div class="adm-persona">
      <Toggle label={`${p.nickname}上场`} on={p.on} onChange={(on) => edit({ on })} />
      <input class="adm-input" aria-label="名字" placeholder="名字" maxLength={12} value={p.nickname} onInput={(e) => edit({ nickname: e.currentTarget.value })} />
      <Select label="头像" value={p.avatar} options={[['', '名字首字'], ...AVATARS.map((a): [string, string] => [a, a]), ...(p.avatar.length > 4 ? [[p.avatar, '上传的'] as [string, string]] : [])]} onChange={(avatar) => edit({ avatar })} />
      {num('level', '强弱')}
      {num('peak', '最高')}
      {num('tricky', '骗招')}
      {num('pace', '想', '秒')}
      {num('attack', '进攻性')}
      {num('four', '冲四习惯')}
      {num('soft', '好说话')}
      {num('quit', '爱认输')}
      {num('from', '出没', '点起')}
      {num('to', '到', '点')}
      {num('daily', '每天最多', '盘')}
      {num('cap', '最高分', '分')}
      <div class="adm-chips" role="group" aria-label={`${p.nickname}爱下的开局`}>
        <span>爱下的开局</span>
        {p.openings.map((name) => (
          <span key={name} class="adm-chip static">
            {name}
            <button type="button" class="adm-chip-x" aria-label={`去掉${name}`} onClick={() => edit({ openings: p.openings.filter((x) => x !== name) })}>×</button>
          </span>
        ))}
        {p.openings.length < PERSONA_OPENINGS_MAX ? (
          <Select label={`${p.nickname}加开局`} value="" options={[['', '+ 加开局'], ...STANDARD_OPENING_LABELS.filter((o) => !p.openings.includes(o.name)).map((o): [string, string] => [o.name, o.name])]} onChange={(name) => name && edit({ openings: [...p.openings, name] })} />
        ) : null}
      </div>
      <small>{c?.total ? `${r ? `${rankLabel(r, rating)} · ` : ''}${c.wins} 胜 ${c.losses} 负${p.peak > p.level ? ` · 现在 ${personaLevel(p, c.total).toFixed(1)} 级` : ''}` : '还没下过'}</small>
      {dirty ? <button type="button" class="adm-btn" onClick={() => void onSave(p).then((ok) => ok && setDirty(false))}>存</button> : null}
    </div>
  );
}
