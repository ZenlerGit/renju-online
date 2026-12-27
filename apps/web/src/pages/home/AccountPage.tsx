import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import type { LoginMethod } from '@renju/core';
import { AccountError, accountApi, arrive, becomeMember, loginMethods, signIn, signOut, type Ask, type LoginResult } from '../../account.ts';
import { TakenName } from '../../components/Profile.tsx';
import { ensureAccount, getLogin, getNickname, setNickname } from '../../identity.ts';
import { syncNow } from '../../store/sync.ts';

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

type SetAsk = (a: Ask) => void;
const inputText = (e: Event) => (e.currentTarget as HTMLInputElement).value;

/** 给名字设密码：游客的账号从此能用名字登录；登录了的是改密码 */
function NamePassword({ title, onDone }: { title: string; onDone: (login: string) => void }) {
  const [name, setName] = useState(getNickname);
  const [pw, setPw] = useState('');
  const [taken, setTaken] = useState<string[] | null>(null);
  const { busy, err, act } = useAct();
  const submit = () =>
    act(async () => {
      try {
        await ensureAccount();
        const d = await accountApi<{ nickname: string; login: string }>('name', { name, password: pw });
        setNickname(d.nickname);
        onDone(d.login);
      } catch (e) {
        if (!(e instanceof AccountError) || !e.suggest.length) throw e;
        setTaken(e.suggest);
      }
    });
  return (
    <form class="card stack acct-card" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <h2>{title}</h2>
      <span class="small muted">换设备用名字和密码登录，别人不能再用这个名字</span>
      <input class="input" autoComplete="username" placeholder="名字" aria-label="名字" value={name} onInput={(e) => (setTaken(null), setName(inputText(e)))} />
      {taken ? <TakenName names={taken} onPick={(n) => (setTaken(null), setName(n))} /> : null}
      <input class="input" type="password" autoComplete="new-password" placeholder="密码，至少 8 位" aria-label="密码" value={pw} onInput={(e) => setPw(inputText(e))} />
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || !name.trim() || pw.length < 8}>{busy ? '稍等…' : '保存'}</button>
    </form>
  );
}

/** 名字（或邮箱）加密码登录 */
function PasswordForm({ methods, onAsk, onForgot }: { methods: LoginMethod[]; onAsk: SetAsk; onForgot: (email: string) => Promise<void> }) {
  const [who, setWho] = useState('');
  const [pw, setPw] = useState('');
  const { busy, err, setErr, act } = useAct();
  const label = [methods.includes('name') ? '名字' : '', methods.includes('email') ? '邮箱' : ''].filter(Boolean).join('或');
  const byEmail = methods.includes('email') && (who.includes('@') || !methods.includes('name'));
  return (
    <form
      class="card stack acct-card"
      onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          const ask = await signIn({ ...(byEmail ? { email: who } : { name: who }), password: pw });
          if (ask) onAsk(ask);
        });
      }}
    >
      <h2>登录</h2>
      <input class="input" type={methods.includes('name') ? 'text' : 'email'} autoComplete="username" placeholder={label} aria-label={label} value={who} onInput={(e) => setWho(inputText(e))} />
      <input class="input" type="password" autoComplete="current-password" placeholder="密码" aria-label="密码" value={pw} onInput={(e) => setPw(inputText(e))} />
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || !who.trim() || !pw}>{busy ? '稍等…' : '登录'}</button>
      {methods.includes('email') ? (
        <button type="button" class="acct-link" disabled={busy} onClick={() => (who.includes('@') ? void act(() => onForgot(who)) : setErr('填绑过的邮箱，再点忘记密码'))}>忘记密码</button>
      ) : (
        <span class="tiny muted">忘了密码：到还登录着的设备上，「我的 → 账号」里改</span>
      )}
    </form>
  );
}

/** 填邮箱收验证码 */
function EmailForm({ onSend }: { onSend: (email: string) => Promise<void> }) {
  const [email, setEmail] = useState('');
  const { busy, err, act } = useAct();
  return (
    <form class="card stack acct-card" onSubmit={(e) => (e.preventDefault(), void act(() => onSend(email)))}>
      <h2>邮箱登录</h2>
      <span class="small muted">没有账号会自动建一个</span>
      <input class="input" type="email" autoComplete="email" placeholder="邮箱" aria-label="邮箱" value={email} onInput={(e) => setEmail(inputText(e))} />
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || !email.includes('@')}>{busy ? '稍等…' : '发验证码'}</button>
    </form>
  );
}

const groups = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

/** 新设备这边：二维码和 8 位码，等老设备点同意；过期自动换新的 */
function ScanHere({ onAsk }: { onAsk: SetAsk }) {
  const [t, setT] = useState<{ ticket: string; code: string } | null>(null);
  const [round, setRound] = useState(0);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    let timer = 0;
    const wait = (ticket: string) => {
      timer = window.setTimeout(async () => {
        if (!live) return;
        if (document.hidden) return wait(ticket);
        const r = await accountApi<LoginResult & { state?: 'wait' | 'gone' }>('ticket/take', { ticket }).catch(() => null);
        if (!live) return;
        if (!r || r.state === 'wait') return wait(ticket);
        if (r.state === 'gone') return setRound((n) => n + 1);
        const ask = await arrive(r);
        if (ask) onAsk(ask);
      }, 2000);
    };
    setErr('');
    ensureAccount()
      .then(() => accountApi<{ ticket: string; code: string }>('ticket', {}))
      .then((d) => live && (setT(d), wait(d.ticket)))
      .catch((e) => live && setErr(errorText(e)));
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [round]);
  const svg = useMemo(() => {
    if (!t) return '';
    const q = qrcode(0, 'M');
    q.addData(`${location.origin}/me/account?c=${t.code}`);
    q.make();
    return q.createSvgTag({ cellSize: 5, margin: 10, scalable: true });
  }, [t]);
  return (
    <div class="card stack acct-card">
      <h2>扫码登录</h2>
      <span class="small muted">用已经登录的设备扫，或在它的「我的 → 账号」里填这个码</span>
      <div class="acct-qr" aria-label="登录二维码" dangerouslySetInnerHTML={{ __html: svg }} />
      <span class="acct-ticket num">{t ? groups(t.code) : '…'}</span>
      <ErrorLine text={err} />
      {err ? <button type="button" class="btn" onClick={() => setRound(round + 1)}>再试一次</button> : null}
    </div>
  );
}

/** 老设备这边：填新设备上的码，看清是哪台再点同意 */
function LetIn({ code: given, onDone }: { code?: string; onDone: (login: string) => void }) {
  const [code, setCode] = useState(given ?? '');
  const [device, setDevice] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const { busy, err, act } = useAct();
  const look = () =>
    act(async () => {
      await ensureAccount();
      setDevice((await accountApi<{ device: string }>('ticket/look', { code })).device);
    });
  useEffect(() => {
    if (given) void look();
  }, []);
  if (ok) return <div class="card stack acct-card"><h2>好了</h2><span class="small muted">{device} 已登录</span></div>;
  if (device)
    return (
      <div class="card stack acct-card">
        <h2>让「{device}」登录？</h2>
        <span class="small muted">它会登录成「{getNickname()}」。不是你自己的设备就别点同意。</span>
        <ErrorLine text={err} />
        <button type="button" class="btn btn-primary" disabled={busy} onClick={() => act(async () => { const d = await accountApi<{ login: string }>('ticket/ok', { code }); setOk(true); onDone(d.login); })}>同意</button>
        <button type="button" class="btn" disabled={busy} onClick={() => (setDevice(null), setCode(''))}>不同意</button>
      </div>
    );
  return (
    <form class="card stack acct-card" onSubmit={(e) => (e.preventDefault(), void look())}>
      <h2>让新设备登录</h2>
      <span class="small muted">在新设备打开「我的 → 登录」，用这台扫它的二维码，或填上面的 8 位码</span>
      <input class="input acct-code num" autoComplete="off" autoCapitalize="characters" maxLength={9} placeholder="8 位码" aria-label="新设备上的 8 位码" value={code} onInput={(e) => setCode(inputText(e).toUpperCase())} />
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || code.replace(/[^A-Z0-9]/g, '').length < 8}>{busy ? '稍等…' : '下一步'}</button>
    </form>
  );
}

type View = 'claim' | 'password' | 'scan' | 'letin' | 'email';
/** 每种登录方式有哪几页，和切过去的字 */
const VIEWS: Record<LoginMethod, View[]> = { name: ['claim', 'password'], scan: ['scan', 'letin'], email: ['email', 'password'] };
const VIEW_NAMES: Record<View, string> = { claim: '给名字设密码', password: '用密码登录', scan: '扫码登录', letin: '让新设备登录', email: '用邮箱登录' };

function SignIn({ methods }: { methods: LoginMethod[] }) {
  const views = [...new Set(methods.flatMap((m) => VIEWS[m]))];
  const [view, setView] = useState<View | undefined>(views[0]);
  /** 验证码发到哪；reset 是同时设新密码 */
  const [sent, setSent] = useState<{ email: string; reset: boolean } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const { busy, err, act } = useAct();
  const send = async (email: string, reset: boolean) => {
    await accountApi('code', { email });
    setSent({ email: email.trim(), reset });
  };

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
  if (sent)
    return (
      <div class="card stack acct-card">
        <h2>{sent.reset ? '设新密码' : '填验证码'}</h2>
        <CodeForm email={sent.email} withPassword={sent.reset} onAsk={setAsk} />
        <button type="button" class="acct-link" onClick={() => setSent(null)}>换个邮箱</button>
      </div>
    );
  if (!view) return <div class="card stack acct-card"><span class="small muted">现在还不能登录</span></div>;
  const page: Record<View, () => ComponentChildren> = {
    claim: () => <NamePassword title="保住这个账号" onDone={becomeMember} />,
    password: () => <PasswordForm methods={methods} onAsk={setAsk} onForgot={(e) => send(e, true)} />,
    scan: () => <ScanHere onAsk={setAsk} />,
    letin: () => <LetIn onDone={becomeMember} />,
    email: () => <EmailForm onSend={(e) => send(e, false)} />,
  };
  return (
    <>
      <span class="small muted" style={{ paddingLeft: '6px' }}>登录后，棋谱、收藏、进度换设备也在</span>
      {page[view]()}
      <div class="row" style={{ justifyContent: 'center', gap: '4px 18px', flexWrap: 'wrap' }}>
        {views.filter((v) => v !== view).map((v) => <button key={v} type="button" class="acct-link" onClick={() => setView(v)}>{VIEW_NAMES[v]}</button>)}
      </div>
    </>
  );
}

/** 换邮箱：旧的、新的各收一个验证码；没绑过只要新的 */
function ChangeEmail({ email, onDone }: { email: string | null; onDone: () => void }) {
  const [next, setNext] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const { busy, err, act } = useAct();
  const submit = () =>
    act(async () => {
      if (!sent) {
        await accountApi('code', { email: next });
        if (email) await accountApi('code', { email });
        setSent(true);
        return;
      }
      const d = await accountApi<{ email: string }>('email', { email: next, code, newCode });
      localStorage.setItem('renju.login', d.email);
      onDone();
    });
  return (
    <form class="card stack acct-card" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <h2>{email ? '换邮箱' : '绑邮箱'}</h2>
      <input class="input" type="email" placeholder="新邮箱" aria-label="新邮箱" value={next} disabled={sent} onInput={(e) => setNext((e.currentTarget as HTMLInputElement).value)} />
      {sent ? (
        <>
          {email ? <label class="small muted" for="acct-old">{email} 收到的</label> : null}
          {email ? <CodeInput id="acct-old" label="旧邮箱的验证码" value={code} onInput={setCode} /> : null}
          <label class="small muted" for="acct-new">{next} 收到的</label>
          <CodeInput id="acct-new" label="新邮箱的验证码" value={newCode} onInput={setNewCode} />
        </>
      ) : null}
      <ErrorLine text={err} />
      <button type="submit" class="btn btn-primary" disabled={busy || !next.includes('@') || (sent && ((!!email && code.length < 6) || newCode.length < 6))}>{busy ? '稍等…' : sent ? (email ? '换好' : '绑好') : '发验证码'}</button>
    </form>
  );
}

interface Device {
  id: string;
  name: string;
  lastUsed: number;
  here: boolean;
}

interface Me {
  email: string | null;
  ownsName: boolean;
  hasPassword: boolean;
  methods: LoginMethod[];
}

function Manage({ onChange }: { onChange: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [open, setOpen] = useState<'none' | 'name' | 'password' | 'email' | 'letin'>('none');
  const { busy, err, act } = useAct();
  const load = async () => {
    const [m, d] = await Promise.all([accountApi<Me>('me'), accountApi<{ devices: Device[] }>('devices')]);
    setMe(m);
    setDevices(d.devices);
  };
  const back = (login: string) => (localStorage.setItem('renju.login', login), onChange());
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

  if (open === 'name') return <NamePassword title={me?.ownsName ? '改密码' : '给名字设密码'} onDone={back} />;
  if (open === 'password' && me?.email)
    return (
      <div class="card stack acct-card">
        <h2>{me.hasPassword ? '改密码' : '设置密码'}</h2>
        <CodeForm email={me.email} withPassword onAsk={() => {}} />
      </div>
    );
  if (open === 'email') return <ChangeEmail email={me?.email ?? null} onDone={onChange} />;
  if (open === 'letin') return <LetIn onDone={() => {}} />;
  const byName = me?.methods.includes('name');
  const row = (name: string, value: string, onClick: () => void) => (
    <button type="button" class="me-list-row" disabled={busy} onClick={onClick}>
      <span class="grow" style={{ textAlign: 'left' }}>{name}</span>
      <span class="tiny muted acct-email">{value}</span>
      <span class="me-list-arrow" aria-hidden="true">›</span>
    </button>
  );
  return (
    <>
      <div class="card me-list">
        {me?.methods.includes('scan') ? row('让新设备登录', '', () => setOpen('letin')) : null}
        {byName ? row(me?.ownsName ? '改密码' : '给名字设密码', me?.ownsName ? `用「${getNickname()}」登录` : '', () => setOpen('name')) : null}
        {me?.methods.includes('email') ? row(me.email ? '邮箱' : '绑邮箱', me.email ?? '忘了密码能找回', () => setOpen('email')) : null}
        {me?.email && !byName && me.methods.includes('email') ? row(me.hasPassword ? '改密码' : '设置密码', '', () => act(async () => (await accountApi('code', { email: me.email }), setOpen('password')))) : null}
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

/** 我的 → 账号：没登录是登录，登录了是登录方式和设备；网址带 c 是扫了新设备的码，先问同不同意 */
export function AccountPage({ onBack }: { onBack: () => void }) {
  const [login, setLogin] = useState(getLogin);
  const [round, setRound] = useState(0);
  const [methods, setMethods] = useState<LoginMethod[] | null>(null);
  const [code] = useState(() => new URLSearchParams(location.search).get('c'));
  useEffect(() => void loginMethods().then(setMethods), []);
  const approved = (next: string) => {
    localStorage.setItem('renju.login', next);
    history.replaceState(history.state, '', '/me/account');
    setLogin(next);
    void syncNow();
  };
  return (
    <div class="page" style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
      <header class="topbar">
        <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
          ‹ 我的
        </button>
        <span class="bold grow" style={{ fontSize: '16px' }}>{login ? '账号' : '登录'}</span>
      </header>
      <div class="stack" style={{ padding: '12px 16px', gap: '12px' }}>
        {!methods ? null : code && methods.includes('scan') ? <LetIn code={code} onDone={approved} /> : login ? <Manage key={round} onChange={() => (setLogin(getLogin()), setRound(round + 1))} /> : <SignIn methods={methods} />}
      </div>
    </div>
  );
}
