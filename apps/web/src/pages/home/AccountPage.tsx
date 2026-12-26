import { useEffect, useRef, useState } from 'preact/hooks';
import { accountApi, signIn, signOut, type Ask } from '../../account.ts';
import { getLogin } from '../../identity.ts';

const errorText = (e: unknown): string => (e instanceof Error ? e.message : '没成功，稍后再试');

/** 点一下做一件事：忙的时候不能再点，出错显示原因 */
function useAct() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const act = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      await run();
    } catch (e) {
      setErr(errorText(e));
    }
    setBusy(false);
  };
  return { busy, err, setErr, act };
}

function ErrorLine({ text }: { text: string }) {
  return text ? <span class="small" role="alert" style={{ color: '#b42318' }}>{text}</span> : null;
}

/** 发出去后显示的倒数，到 0 能再发 */
function Resend({ email, onError }: { email: string; onError: (t: string) => void }) {
  const [left, setLeft] = useState(60);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  if (left > 0) return <span class="small muted">没收到？看看垃圾箱，{left} 秒后能再发</span>;
  const again = () => {
    onError('');
    setLeft(60);
    accountApi('code', { email }).catch((e) => (onError(errorText(e)), setLeft(0)));
  };
  return <button type="button" class="acct-link" onClick={again}>再发一次</button>;
}

function CodeInput({ id = 'acct-code', value, onInput, label }: { id?: string; value: string; onInput: (v: string) => void; label: string }) {
  return (
    <input
      id={id}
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

/** 填验证码；withPassword 时还要填新密码 */
function CodeForm({ email, withPassword, onAsk }: { email: string; withPassword: boolean; onAsk: (a: Ask) => void }) {
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const { busy, err, setErr, act } = useAct();
  const submit = (c: string) =>
    act(async () => {
      try {
        const ask = await signIn({ email, code: c, ...(withPassword ? { password: pw } : {}) });
        if (ask) onAsk(ask);
      } catch (e) {
        setCode('');
        throw e;
      }
    });
  return (
    <form class="stack" style={{ gap: '14px' }} onSubmit={(e) => (e.preventDefault(), void submit(code))}>
      <span class="small muted">验证码已发到 {email}</span>
      <CodeInput
        label="验证码"
        value={code}
        onInput={(v) => {
          setCode(v);
          if (v.length === 6 && !withPassword) void submit(v);
        }}
      />
      {withPassword ? <input class="input" type="password" autoComplete="new-password" placeholder="新密码，至少 8 位" aria-label="新密码" value={pw} onInput={(e) => setPw((e.currentTarget as HTMLInputElement).value)} /> : null}
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || code.length < 6 || (withPassword && pw.length < 8)}>{busy ? '稍等…' : withPassword ? '保存密码' : '登录'}</button>
      <Resend email={email} onError={setErr} />
    </form>
  );
}

function SignIn() {
  const [step, setStep] = useState<'email' | 'code' | 'password' | 'reset'>('email');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const { busy, err, setErr, act } = useAct();
  const go = (s: typeof step) => (setErr(''), setStep(s));
  const send = (next: 'code' | 'reset') =>
    act(async () => {
      await accountApi('code', { email });
      go(next);
    });

  if (ask)
    return (
      <div class="card stack acct-card">
        <h2>把这台设备上的也放进账号？</h2>
        <span class="small muted">有{ask.has}</span>
        <ErrorLine text={err} />
        <button type="button" class="btn btn-primary" disabled={busy} onClick={() => act(() => ask.answer(true))}>放进去</button>
        <button type="button" class="btn" disabled={busy} onClick={() => act(() => ask.answer(false))}>不用</button>
      </div>
    );

  if (step === 'code' || step === 'reset')
    return (
      <div class="card stack acct-card">
        <h2>{step === 'code' ? '填验证码' : '设新密码'}</h2>
        <CodeForm email={email.trim()} withPassword={step === 'reset'} onAsk={setAsk} />
        <button type="button" class="acct-link" onClick={() => go('email')}>换个邮箱</button>
      </div>
    );

  const usePw = step === 'password';
  return (
    <form
      class="card stack acct-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (usePw) void act(async () => void (setAsk(await signIn({ email, password: pw }))));
        else void send('code');
      }}
    >
      <h2>登录</h2>
      <span class="small muted">棋谱、收藏、进度换设备也在。{usePw ? '' : '没有账号会自动建一个。'}</span>
      <input class="input" type="email" autoComplete="email" placeholder="邮箱" aria-label="邮箱" value={email} onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)} />
      {usePw ? <input class="input" type="password" autoComplete="current-password" placeholder="密码" aria-label="密码" value={pw} onInput={(e) => setPw((e.currentTarget as HTMLInputElement).value)} /> : null}
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || !email.includes('@') || (usePw && !pw)}>{busy ? '稍等…' : usePw ? '登录' : '发验证码'}</button>
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <button type="button" class="acct-link" onClick={() => go(usePw ? 'email' : 'password')}>{usePw ? '用验证码登录' : '用密码登录'}</button>
        {usePw ? <button type="button" class="acct-link" disabled={busy} onClick={() => (email.includes('@') ? void send('reset') : setErr('先填邮箱'))}>忘记密码</button> : null}
      </div>
    </form>
  );
}

/** 换邮箱：旧的、新的各收一个验证码 */
function ChangeEmail({ email, onDone }: { email: string; onDone: () => void }) {
  const [next, setNext] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const { busy, err, act } = useAct();
  const submit = () =>
    act(async () => {
      if (!sent) {
        await accountApi('code', { email: next });
        await accountApi('code', { email });
        setSent(true);
        return;
      }
      const d = await accountApi<{ email: string }>('email', { email: next, code, newCode });
      localStorage.setItem('renju.login', d.email);
      onDone();
    });
  return (
    <form class="card stack acct-card" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <h2>换邮箱</h2>
      <input class="input" type="email" placeholder="新邮箱" aria-label="新邮箱" value={next} disabled={sent} onInput={(e) => setNext((e.currentTarget as HTMLInputElement).value)} />
      {sent ? (
        <>
          <label class="small muted" for="acct-old">{email} 收到的</label>
          <CodeInput id="acct-old" label="旧邮箱的验证码" value={code} onInput={setCode} />
          <label class="small muted" for="acct-new">{next} 收到的</label>
          <CodeInput id="acct-new" label="新邮箱的验证码" value={newCode} onInput={setNewCode} />
        </>
      ) : null}
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || !next.includes('@') || (sent && (code.length < 6 || newCode.length < 6))}>{busy ? '稍等…' : sent ? '换好' : '发验证码'}</button>
    </form>
  );
}

interface Device {
  id: string;
  name: string;
  lastUsed: number;
  here: boolean;
}

function Manage({ email, onEmail }: { email: string; onEmail: () => void }) {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [open, setOpen] = useState<'none' | 'password' | 'email'>('none');
  const { busy, err, act } = useAct();
  const load = async () => {
    const [me, d] = await Promise.all([accountApi<{ hasPassword: boolean }>('me'), accountApi<{ devices: Device[] }>('devices')]);
    setHasPassword(me.hasPassword);
    setDevices(d.devices);
  };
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

  if (open === 'password')
    return (
      <div class="card stack acct-card">
        <h2>{hasPassword ? '改密码' : '设置密码'}</h2>
        <CodeForm email={email} withPassword onAsk={() => {}} />
      </div>
    );
  if (open === 'email') return <ChangeEmail email={email} onDone={onEmail} />;
  return (
    <>
      <div class="card me-list">
        <button type="button" class="me-list-row" onClick={() => setOpen('email')}>
          <span class="grow" style={{ textAlign: 'left' }}>邮箱</span>
          <span class="tiny muted acct-email">{email}</span>
          <span class="me-list-arrow" aria-hidden="true">›</span>
        </button>
        <button type="button" class="me-list-row" disabled={busy || hasPassword === null} onClick={() => act(async () => (await accountApi('code', { email }), setOpen('password')))}>
          <span class="grow" style={{ textAlign: 'left' }}>{hasPassword ? '改密码' : '设置密码'}</span>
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
      <ErrorLine text={err} />
      <button type="button" class="btn" disabled={busy} onClick={() => act(signOut)}>退出登录</button>
    </>
  );
}

/** 我的 → 账号：没登录是登录，登录了是邮箱、密码、设备 */
export function AccountPage({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState(getLogin);
  return (
    <div class="page" style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
      <header class="topbar">
        <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
          ‹ 我的
        </button>
        <span class="bold grow" style={{ fontSize: '16px' }}>{email ? '账号' : '登录'}</span>
      </header>
      <div class="stack" style={{ padding: '12px 16px', gap: '12px' }}>{email ? <Manage key={email} email={email} onEmail={() => setEmail(getLogin())} /> : <SignIn />}</div>
    </div>
  );
}
