import { START_SFX_SETS, type StartSfxSet } from '@renju/core';
import { playStartCue } from '../../sound.ts';
import { Card, Select, Switch, type FormProps } from './kit.tsx';

/** 开局音效：选一套，也能关掉；每一套都能点着试听（试听不受后台开关影响，但受静音设置） */
export function StartSfxForm({ c, set }: FormProps) {
  const cfg = c.startSfx;
  const options = (Object.keys(START_SFX_SETS) as StartSfxSet[]).map((k) => [k, START_SFX_SETS[k]] as [StartSfxSet, string]);
  return (
    <Card title="开局音效" note="准备后的倒计时每秒一声，开始那一刻一声。音色在网页里现场合成，没有音频文件。">
      <Switch
        label="开局音效"
        hint="关掉后倒计时和开始都没有声音"
        on={cfg.on}
        onChange={(v) => set((x) => (x.startSfx.on = v))}
      />
      <Select
        label="用哪一套"
        value={cfg.set}
        options={options}
        onChange={(v) => set((x) => (x.startSfx.set = v))}
      />
      <div class="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {options.map(([k, label]) => (
          <button key={k} type="button" class="btn" onClick={() => { playStartCue('tick', k); setTimeout(() => playStartCue('go', k), 700); }}>
            试听 {label}
          </button>
        ))}
      </div>
    </Card>
  );
}
