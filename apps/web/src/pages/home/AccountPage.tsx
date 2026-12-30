import { useEffect, useRef, useState } from 'preact/hooks';
import { accountApi, signOut } from '../../account.ts';
import { BindForm, CodeInput, useAct } from '../../components/BindEmail.tsx';
import { useTip } from '../../custom/Tip.tsx';
import { getLogin, LOGIN_KEY, PROFILE_EVENT } from '../../identity.ts';
import { go, up, useSearch } from '../../nav.ts';

/** 换邮箱：旧的、新的各收一个验证码 */
function ChangeEmail({ email, onDone }: { email: string; onDone: () => void }) {
  const [next, setNext] = useState('');
  const [sent, setSent] = useState(false);
  /** 新邮箱的验证码已经发到哪；旧邮箱那封没发出去时，再点只补旧的 */
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const { busy, tip, act } = useAct();
  const submit = () =>
    act(async () => {
      if (!sent) {
        if (sentTo !== next) {
          await accountApi('code', { email: next });
          setSentTo(next);
        }
        await accountApi('code', { email });
        setSent(true);
        return;
      }
      const d = await accountApi<{ email: string }>('email', { email: next, code, newCode });
      localStorage.setItem(LOGIN_KEY, d.email);
      onDone();
    });
  return (
    <form class="card stack acct-card" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <input class="input" type="email" placeholder="新邮箱" aria-label="新邮箱" value={next} disabled={sent} onInput={(e) => setNext((e.currentTarget as HTMLInputElement).value)} />
      {sent ? (
        <>
          <span class="small muted">{email} 收到的</span>
          <CodeInput label="旧邮箱的验证码" value={code} onInput={setCode} />
          <span class="small muted">{next} 收到的</span>
          <CodeInput label="新邮箱的验证码" value={newCode} onInput={setNewCode} />
        </>
      ) : null}
      <button type="submit" class="btn btn-primary" disabled={busy || !next.includes('@') || (sent && (code.length < 6 || newCode.length < 6))}>{busy ? '稍等…' : sent ? '换好' : '发验证码'}</button>
      {tip}
    </form>
  );
}

interface Device {
  id: string;
  name: string;
  lastUsed: number;
  here: boolean;
}

function Manage({ email }: { email: string }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const { busy, tip, act } = useAct();
  const load = async () => setDevices((await accountApi<{ devices: Device[] }>('devices')).devices);
  const first = useRef(false);
  useEffect(() => {
    if (first.current) return;
    first.current = true;
    void act(load);
  }, []);
  const out = (id?: string) =>
    act(async () => {
      await accountApi('devices/out', id ? { id } : {});
      await load();
    });

  return (
    <>
      <div class="card me-list">
        <button type="button" class="me-list-row" onClick={() => go('/me/account?change=1')}>
          <span class="grow" style={{ textAlign: 'left' }}>邮箱</span>
          <span class="tiny muted acct-email">{email}</span>
          <span class="tiny bold">换绑</span>
          <span class="me-list-arrow" aria-hidden="true">›</span>
        </button>
      </div>
      <span class="tiny muted" style={{ paddingLeft: '6px' }}>登录过的设备</span>
      <div class="card me-list">
        {devices.map((d) => (
          <div key={d.id} class="me-list-row">
            <span class="grow">{d.name}</span>
            <span class="tiny muted">{d.here ? '这台' : new Date(d.lastUsed).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</span>
            {d.here ? null : <button type="button" class="acct-link" disabled={busy} aria-label={`退出 ${d.name}`} onClick={() => out(d.id)}>退出</button>}
          </div>
        ))}
        {devices.length > 2 ? <button type="button" class="me-list-row" disabled={busy} onClick={() => out()}>退出其他设备</button> : null}
      </div>
      <button type="button" class="btn" disabled={busy} onClick={() => act(signOut)}>退出登录</button>
      {tip}
    </>
  );
}

/** 我的 → 账号：绑了邮箱是邮箱、设备、退出，没绑是绑邮箱；?change=1 是换绑 */
export function AccountPage({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState(getLogin);
  const [tip, setTip] = useTip();
  const reload = () => setEmail(getLogin());
  useEffect(() => {
    addEventListener(PROFILE_EVENT, reload);
    return () => removeEventListener(PROFILE_EVENT, reload);
  }, []);
  const changing = !!email && new URLSearchParams(useSearch()).has('change');
  const changed = () => {
    reload();
    setTip({ title: '换好了', text: '以后用新邮箱登录' });
    up('/me/account');
  };
  return (
    <div class="page" style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
      <header class="topbar">
        <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
          ‹ {changing ? '账号' : '我的'}
        </button>
        <span class="bold grow" style={{ fontSize: '16px' }}>{changing ? '换绑邮箱' : email ? '账号' : '绑定邮箱'}</span>
      </header>
      <div class="stack" style={{ padding: '12px 16px', gap: '12px' }}>
        {!email ? <div class="card stack acct-card"><BindForm onDone={reload} /></div> : changing ? <ChangeEmail email={email} onDone={changed} /> : <Manage email={email} />}
      </div>
      {tip}
    </div>
  );
}
