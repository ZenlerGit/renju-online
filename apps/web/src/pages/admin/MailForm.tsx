import { useEffect, useState } from 'preact/hooks';
import { call, Card, Field, type Notices } from './kit.tsx';

interface MailState {
  user: string;
  host: string;
  port: number | null;
  /** 在后台填的，还是服务器环境变量里的；没配是 null */
  from: 'admin' | 'server' | null;
}

/** 后台「配置 → 发件邮箱」：填邮箱和授权码，保存时先发一封测试邮件，发成了才存。授权码存了以后不再显示 */
export function MailForm({ onOk, onError, onOut }: Notices) {
  const [state, setState] = useState<MailState | null>(null);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [login, setLogin] = useState('');
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState(false);

  const show = (s: MailState) => {
    setState(s);
    setUser(s.user);
    setPass('');
    setHost('');
    setPort('');
    setLogin('');
    setTestTo('');
  };
  const run = async (method: string, body?: unknown, ok?: (s: MailState) => string) => {
    setBusy(true);
    const r = await call<MailState>(method, '/api/manage/mail', body);
    setBusy(false);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '操作失败');
    show(r.data);
    if (ok) onOk(ok(r.data));
  };
  useEffect(() => void run('GET'), []);

  if (!state) return <p class="adm-hint">正在读取…</p>;
  const save = (e: Event) => {
    e.preventDefault();
    void run('POST', { user, pass, host, port: port ? Number(port) : null, login, testTo }, (s) => `配好了，给 ${testTo.trim() || s.user} 发了一封测试邮件`);
  };
  const own = state.from === 'admin';
  return (
    <form onSubmit={save} style={{ maxWidth: 560 }}>
      <Card title="发件邮箱" note={state.from ? `正在用 ${state.user}（${state.host}:${state.port}）发验证码${own ? '' : '，是在服务器上配的；这里填了就用这里的'}。` : '还没配，玩家绑不了邮箱。QQ、163、Gmail 都行。'}>
        <div class="adm-stack">
          <Field label="邮箱地址">
            <input class="adm-input" type="email" required autoComplete="off" placeholder="比如 123456@qq.com" value={user} onInput={(e) => setUser(e.currentTarget.value)} />
          </Field>
          <Field label="授权码" hint="在邮箱网页版的设置里开启 SMTP 后拿到，不是登录密码">
            <input class="adm-input" type="password" autoComplete="new-password" placeholder={own ? '已保存，不改可留空' : ''} value={pass} onInput={(e) => setPass(e.currentTarget.value)} />
          </Field>
          <details>
            <summary class="adm-hint">自己填服务器（公司邮箱、Resend 这类才要）</summary>
            <div class="adm-form" style={{ marginTop: 12 }}>
              <Field label="SMTP 服务器"><input class="adm-input" placeholder="smtp.example.com" value={host} onInput={(e) => setHost(e.currentTarget.value)} /></Field>
              <Field label="端口"><input class="adm-input" type="number" min={1} max={65535} placeholder="465" value={port} onInput={(e) => setPort(e.currentTarget.value)} /></Field>
              <Field label="登录名"><input class="adm-input" autoComplete="off" placeholder="同邮箱地址" value={login} onInput={(e) => setLogin(e.currentTarget.value)} /></Field>
              <Field label="测试邮件发到"><input class="adm-input" type="email" autoComplete="off" placeholder="同邮箱地址" value={testTo} onInput={(e) => setTestTo(e.currentTarget.value)} /></Field>
            </div>
          </details>
          <div class="adm-inline">
            <button class="adm-btn adm-btn-primary" disabled={busy || !user}>{busy ? '正在发…' : '保存并发测试邮件'}</button>
            {own ? <button type="button" class="adm-btn" disabled={busy} onClick={() => void run('DELETE', undefined, () => '已清掉')}>清掉</button> : null}
          </div>
          <span class="adm-hint">配好后，还要到「聊天与文案 → 功能开关」打开「绑定邮箱、换设备登录」，玩家才看得到。</span>
        </div>
      </Card>
    </form>
  );
}
