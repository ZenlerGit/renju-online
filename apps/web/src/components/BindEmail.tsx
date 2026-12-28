import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { accountApi, bindEmail, loginOpen } from '../account.ts';
import { useTip } from '../custom/Tip.tsx';
import { getLogin } from '../identity.ts';
import { loadSite } from '../site.ts';

/** 点一下做一件事：忙的时候不能再点，出错在屏幕正中显示 */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useTip();
  const act = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await run();
    } catch (e) {
      setTip({ title: e instanceof Error ? e.message : '没成功，稍后再试' });
    }
    setBusy(false);
  };
  return { busy, tip, act };
}

export function CodeInput({ value, onInput, label }: { value: string; onInput: (v: string) => void; label: string }) {
  return (
    <input
      class="input acct-code num"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      placeholder="6 位数字"
      aria-label={label}
      value={value}
      onInput={(e) => onInput((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))}
    />
  );
}

/** 填邮箱、收 6 位数字、填满自动绑；merged 是并进了原来的账号 */
export function BindForm({ onDone }: { onDone: (merged: boolean) => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(0);
  const { busy, tip, act } = useAct();
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  const send = () =>
    act(async () => {
      await accountApi('code', { email });
      setSent(true);
      setLeft(60);
    });
  const bind = (c: string) =>
    act(async () => {
      try {
        onDone(await bindEmail(email, c));
      } catch (e) {
        setCode('');
        throw e;
      }
    });
  return (
    <>
      <form class="stack" style={{ gap: '12px' }} onSubmit={(e) => (e.preventDefault(), void (sent ? bind(code) : send()))}>
        {sent ? (
          <>
            <span class="small muted">验证码已发到 {email.trim()}</span>
            <CodeInput
              label="验证码"
              value={code}
              onInput={(v) => {
                setCode(v);
                if (v.length === 6) void bind(v);
              }}
            />
          </>
        ) : (
          <input class="input" type="email" autoComplete="email" placeholder="邮箱" aria-label="邮箱" value={email} onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)} />
        )}
        <button type="submit" class="btn btn-primary" disabled={busy || (sent ? code.length < 6 : !email.includes('@'))}>{busy ? '稍等…' : sent ? '绑定' : '发验证码'}</button>
        {sent ? (
          <div class="row" style={{ justifyContent: 'space-between' }}>
            <button type="button" class="acct-link" onClick={() => (setSent(false), setCode(''))}>换个邮箱</button>
            <button type="button" class="acct-link" disabled={busy || left > 0} onClick={() => void send()}>{left > 0 ? `${left} 秒后重发` : '重发'}</button>
          </div>
        ) : null}
      </form>
      {tip}
    </>
  );
}

const ASK = {
  save: { title: '已保存', text: '绑定邮箱，换手机也能看' },
  records: { title: '保留战绩', text: '绑定邮箱，换手机也能看' },
  device: { title: '换设备登录', text: '每台设备填同一个邮箱，就是同一个账号' },
} as const;

/**
 * 屏幕正中的绑邮箱。存棋谱（save）、看战绩（records）各只弹一次，自己点「换设备登录」（device）每次都弹。
 * 绑过了、后台没开、没配发信邮箱都不弹；弹了返回 true。
 */
export function useBind(onDone?: () => void): [ComponentChildren, (at: keyof typeof ASK) => Promise<boolean>] {
  const [tip, setTip] = useTip();
  const ask = async (at: keyof typeof ASK): Promise<boolean> => {
    const seen = `renju.bindAsked.${at}`;
    if (getLogin() || (at !== 'device' && localStorage.getItem(seen)) || !(await loadSite()).web.features.login || !(await loginOpen())) return false;
    localStorage.setItem(seen, '1');
    setTip({
      ...ASK[at],
      keep: true,
      action: (
        <div class="card stack acct-card acct-bind">
          <BindForm
            onDone={(merged) => {
              setTip({ title: '绑好了', text: merged ? '这台设备的棋谱和战绩已放进你原来的账号' : undefined });
              onDone?.();
            }}
          />
          <button type="button" class="acct-link" style={{ alignSelf: 'center' }} onClick={() => setTip(null)}>以后再说</button>
        </div>
      ),
    });
    return true;
  };
  return [tip, ask];
}
