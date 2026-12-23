import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { ChatMode, SiteConfig } from '@renju/core';

/** 后台各页共用的小部件和请求 */

/** 改草稿：在副本上改，改完点「保存」才提交 */
export type SetConfig = (f: (c: SiteConfig) => void) => void;
export type FormProps = { c: SiteConfig; set: SetConfig };
/** 自己存自己的页面用：成功、失败的提示，以及登录过期 */
export type Notices = { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void };

export async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  try {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = {} as T & { error?: string };
    try {
      data = text ? JSON.parse(text) : data;
    } catch {
      /* 非 JSON */
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: '网络出错了，稍后再试' } as T & { error?: string } };
  }
}

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const range = (lo: number, hi: number) => Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);

/** 时长选项（当前值不在档位里也列出来） */
export function secOpts(cur: number): [number, string][] {
  const list = [...new Set([15, 30, 45, 60, 90, 120, 180, 300, 600, cur])].sort((a, b) => a - b);
  return list.map((n) => [n, n % 60 === 0 ? `${n / 60} 分钟` : `${n} 秒`]);
}

export const CHAT_MODES: [ChatMode, string][] = [
  ['single', '一个公共频道'],
  ['split', '玩家观众分开'],
  ['team', '队内私聊'],
];

export function Card({ title, note, right, children }: { title: string; note?: ComponentChildren; right?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="adm-card adm-pad">
      <div class="adm-card-head">
        <h2 class="adm-h2">{title}</h2>
        {right}
      </div>
      {note ? <p class="adm-note">{note}</p> : null}
      {children}
    </section>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} class={`adm-switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** 一个表单项。默认是 <label>（点文字聚焦输入框）；里面是一组按钮时用 group */
export function Field({ label, hint, children, wide, group }: { label: string; hint?: string; children: ComponentChildren; wide?: boolean; group?: boolean }) {
  const cls = `adm-field${wide ? ' wide' : ''}`;
  const inner = (
    <>
      <span class="adm-label">{label}</span>
      {children}
      {hint ? <span class="adm-hint">{hint}</span> : null}
    </>
  );
  return group ? (
    <div class={cls} role="group" aria-label={label}>
      {inner}
    </div>
  ) : (
    <label class={cls}>{inner}</label>
  );
}

/** 开关类的表单项 */
export function Switch({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field label={label} hint={hint}>
      <Toggle on={on} label={label} onChange={onChange} />
    </Field>
  );
}

export function Select<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <select
      class="adm-input"
      aria-label={label}
      value={String(value)}
      onChange={(e) => {
        const raw = (e.target as HTMLSelectElement).value;
        const hit = options.find(([v]) => String(v) === raw);
        if (hit) onChange(hit[0]);
      }}
    >
      {options.map(([v, name]) => (
        <option key={String(v)} value={String(v)}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** 数字框。正在输入时不改玩家打的字，数在范围里就算数；离开时超出范围的收进范围 */
export function Num({ value, onChange, lo, hi, step = 1, label, unit }: { value: number; onChange: (v: number) => void; lo: number; hi: number; step?: number; label: string; unit?: string }) {
  const [text, setText] = useState<string | null>(null);
  const fix = (n: number) => Number((Math.round(Math.min(hi, Math.max(lo, n)) / step) * step).toFixed(3));
  return (
    <span class="adm-num-in">
      <input
        class="adm-input"
        type="number"
        min={lo}
        max={hi}
        step={step}
        aria-label={label}
        value={text ?? String(value)}
        onInput={(e) => {
          const raw = (e.currentTarget as HTMLInputElement).value;
          setText(raw);
          const n = Number(raw);
          if (raw !== '' && n >= lo && n <= hi) onChange(fix(n));
        }}
        onBlur={() => {
          if (text !== null && text !== '') onChange(fix(Number(text)));
          setText(null);
        }}
      />
      {unit ? <span class="adm-hint">{unit}</span> : null}
    </span>
  );
}

/** 页内切换：一页里的几块，只显示一块 */
export function Tabs<T extends string>({ tabs, value, onPick }: { tabs: readonly { id: T; name: string }[]; value: T; onPick: (id: T) => void }) {
  return (
    <div class="adm-seg" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} class={value === t.id ? 'on' : ''} onClick={() => onPick(t.id)}>
          {t.name}
        </button>
      ))}
    </div>
  );
}
