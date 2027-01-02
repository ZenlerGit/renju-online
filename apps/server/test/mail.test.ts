import { describe, expect, it } from 'vitest';
import { Mailer } from '../src/account/mail.ts';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';

async function fresh(env = {}) {
  const store = await Store.open(':memory:');
  const sent: { host: string; port: number; user: string; pass: string; login?: string; to: string }[] = [];
  let fail: unknown = null;
  const mailer = new Mailer(store, env, async (box, to) => {
    if (fail) throw fail;
    sent.push({ ...box, to });
  });
  const req = async (method: string, body?: unknown) => {
    const r = await mailer.manageRoutes().fetch(new Request('http://x/api/manage/mail', { method, body: body && JSON.stringify(body) } as RequestInit), {} as never);
    const text = await r.text();
    return { status: r.status, text, d: JSON.parse(text) };
  };
  return { store, sent, mailer, req, failWith: (e: unknown) => (fail = e) };
}
const form = (user: string, more = {}) => ({ user, pass: 'secret-code', host: '', port: null, login: '', testTo: '', ...more });

describe('发件邮箱', () => {
  it('没配不能绑邮箱；后台配好马上能用，先给自己发一封；读出来不带授权码；清掉又不能用', async () => {
    const { store, sent, mailer, req } = await fresh();
    const account = new AccountService(store, mailer);
    const open = async () => ((await (await account.routes().request('/api/account/config')).json()) as { email: boolean }).email;
    expect(await open()).toBe(false);
    const r = await req('POST', form('Me@QQ.com'));
    expect(r.d).toEqual({ user: 'me@qq.com', host: 'smtp.qq.com', port: 465, from: 'admin' });
    expect(sent).toEqual([{ host: 'smtp.qq.com', port: 465, user: 'me@qq.com', pass: 'secret-code', to: 'me@qq.com' }]);
    expect(r.text + (await req('GET')).text).not.toContain('secret-code');
    expect(await open()).toBe(true);
    await mailer.send('a@b.com', '', '');
    expect(sent.at(-1)).toMatchObject({ user: 'me@qq.com', to: 'a@b.com' });
    expect((await req('DELETE')).d.from).toBeNull();
    expect(await open()).toBe(false);
  });

  it('服务器按后缀找，也能自己填', async () => {
    const { req } = await fresh();
    expect((await req('POST', form('a@163.com'))).d).toMatchObject({ host: 'smtp.163.com', port: 465 });
    expect((await req('POST', form('a@foxmail.com'))).d).toMatchObject({ host: 'smtp.qq.com', port: 465 });
    expect((await req('POST', form('a@corp.cn', { host: 'mail.corp.cn', port: 587 }))).d).toMatchObject({ host: 'mail.corp.cn', port: 587 });
  });

  it('登录名和发件地址能不一样，测试邮件能发到别的邮箱', async () => {
    const { req, sent, mailer } = await fresh();
    const resend = { host: 'smtp.resend.com', login: 'resend', testTo: 'Me@qq.com' };
    expect((await req('POST', form('code@mail.example.com', { ...resend, testTo: '不是邮箱' }))).status).toBe(400);
    expect((await req('POST', form('code@mail.example.com', resend))).status).toBe(200);
    expect(sent).toEqual([{ host: 'smtp.resend.com', port: 465, user: 'code@mail.example.com', login: 'resend', pass: 'secret-code', to: 'me@qq.com' }]);
    await mailer.send('a@b.com', '', '');
    expect(sent.at(-1)).toMatchObject({ user: 'code@mail.example.com', login: 'resend', to: 'a@b.com' });
  });

  it('发不出去就不存，说清原因；不填授权码沿用原来的，换了邮箱或服务器要重填', async () => {
    const { req, sent, failWith } = await fresh();
    failWith(Object.assign(new Error('535'), { code: 'EAUTH' }));
    expect((await req('POST', form('a@qq.com'))).d.error).toContain('授权码不对');
    failWith(Object.assign(new Error('x'), { code: 'EDNS' }));
    expect((await req('POST', form('a@qq.com'))).d.error).toContain('连不上 smtp.qq.com:465');
    expect((await req('GET')).d.from).toBeNull();
    failWith(null);
    await req('POST', form('a@qq.com'));
    expect((await req('POST', form('a@qq.com', { pass: '' }))).status).toBe(200);
    expect(sent.at(-1)!.pass).toBe('secret-code');
    expect((await req('POST', form('b@qq.com', { pass: '' }))).status).toBe(400);
    expect((await req('POST', form('a@qq.com', { pass: '', host: 'evil.example' }))).status).toBe(400);
    expect((await req('POST', form('不是邮箱'))).status).toBe(400);
  });

  it('后台没填时用服务器上配的，填了以后台为准', async () => {
    const { req } = await fresh({ MAIL_HOST: 'smtp.x.com', MAIL_USER: 's@x.com', MAIL_PASS: 'p' });
    expect((await req('GET')).d).toEqual({ user: 's@x.com', host: 'smtp.x.com', port: 465, from: 'server' });
    expect((await req('POST', form('a@qq.com'))).d.from).toBe('admin');
    expect((await req('DELETE')).d.from).toBe('server');
  });
});
