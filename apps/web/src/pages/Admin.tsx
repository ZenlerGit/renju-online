import { useEffect, useState } from 'preact/hooks';
import '../admin.css';
import { call } from './admin/shared.tsx';
import { Console } from './admin/Console.tsx';

// ---------- 页面 ----------

export function AdminPage() {
  const [auth, setAuth] = useState<'loading' | 'out' | 'in'>('loading');
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    document.title = '管理后台 · 五子棋多人混战';
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'noindex, nofollow');
    void call<{ authed: boolean; configured: boolean }>('GET', '/api/manage/me').then((r) => {
      setConfigured(r.data.configured !== false);
      setAuth(r.ok && r.data.authed ? 'in' : 'out');
    });
  }, []);

  if (auth === 'loading') return <div class="adm-center adm-muted">加载中…</div>;
  if (auth === 'out') return <Login configured={configured} onIn={() => setAuth('in')} />;
  return <Console onOut={() => setAuth('out')} />;
}

function Login({ configured, onIn }: { configured: boolean; onIn: () => void }) {
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    setErr('');
    const r = await call('POST', '/api/manage/login', { password: pw });
    setBusy(false);
    if (r.ok) onIn();
    else setErr(r.data.error ?? '登录失败');
  };
  return (
    <div class="adm-login">
      <form class="adm-login-card" onSubmit={submit}>
        <div class="adm-login-logo" aria-hidden="true">
          <span class="adm-dot b" />
          <span class="adm-dot w" />
        </div>
        <h1>管理后台</h1>
        <p class="adm-muted">五子棋多人混战</p>
        {!configured ? <p class="adm-warn">服务器还没有设置后台密码（ADMIN_PASSWORD_HASH），暂时不能登录。</p> : null}
        <label class="adm-label" for="adm-pw">
          密码
        </label>
        <div class="adm-pw">
          <input
            id="adm-pw"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            value={pw}
            onInput={(e) => setPw((e.target as HTMLInputElement).value)}
            autoFocus
          />
          <button type="button" class="adm-pw-eye" onClick={() => setShow(!show)} aria-label={show ? '隐藏密码' : '显示密码'}>
            {show ? '隐藏' : '显示'}
          </button>
        </div>
        {err ? (
          <p class="adm-err" role="alert">
            {err}
          </p>
        ) : null}
        <button class="adm-btn adm-btn-primary adm-btn-block" disabled={!pw || busy}>
          {busy ? '正在进入…' : '进入后台'}
        </button>
      </form>
    </div>
  );
}
