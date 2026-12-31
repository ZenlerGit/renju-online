import nodemailer from 'nodemailer';
import wellKnown from 'nodemailer/lib/well-known';
import { z } from 'zod';
import type { Store } from '../db.ts';
import { readJson, router, send } from '../http.ts';
import { normalizeEmail } from './codes.ts';

export type SendMail = (to: string, subject: string, text: string) => Promise<void>;

/** 能不能发信、怎么发；配好发件邮箱之前 ready 是 false，网页上不出现绑邮箱 */
export interface Mail {
  ready(): boolean;
  send: SendMail;
}
export const NO_MAIL: Mail = { ready: () => false, send: () => Promise.reject(new Error('没配发件邮箱')) };

interface MailBox {
  host: string;
  port: number;
  /** 邮箱地址，也是发件人 */
  user: string;
  /** 登录名；没有就用邮箱地址登录 */
  login?: string;
  /** 授权码；空的是不用登录的发信服务器 */
  pass: string;
}

const META = 'mail_box';

const Input = z.object({
  user: z.string().max(100),
  /** 空的是沿用存着的 */
  pass: z.string().trim().max(200),
  /** 空的按邮箱后缀找 */
  host: z.string().trim().max(100).regex(/^[a-z0-9.-]*$/i),
  port: z.number().int().min(1).max(65535).nullable(),
  /** 空的用邮箱地址登录 */
  login: z.string().trim().max(200),
  /** 测试邮件发给谁；空的发给这个邮箱自己 */
  testTo: z.string().max(100),
});

async function sendBy(box: MailBox, to: string, subject: string, text: string): Promise<void> {
  const secure = box.port === 465;
  const transport = nodemailer.createTransport({
    host: box.host,
    port: box.port,
    secure,
    // 授权码只走加密的连接
    ...(box.pass ? { auth: { user: box.login || box.user, pass: box.pass }, requireTLS: !secure } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transport.sendMail({ from: { name: '群弈五子棋', address: box.user }, to, subject, text });
}

function whyFailed(e: unknown, box: MailBox): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 'EAUTH') return '邮箱或授权码不对。授权码要在邮箱网页版的设置里开启 SMTP 后拿，不是登录密码';
  if (['EDNS', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ETLS'].includes(String(code))) return `连不上 ${box.host}:${box.port}，检查服务器地址和端口`;
  return `没发出去：${e instanceof Error ? e.message : '不知道原因'}`;
}

/**
 * 发件邮箱：后台「配置 → 发件邮箱」填的存在数据库 meta 表里，马上生效；
 * 后台没填就用环境变量 MAIL_HOST、MAIL_PORT（默认 465）、MAIL_USER、MAIL_PASS，
 * 登录名和邮箱地址不一样时再加 MAIL_LOGIN。
 */
export class Mailer implements Mail {
  private readonly store: Store;
  private readonly env: NodeJS.ProcessEnv;
  private readonly deliver: typeof sendBy;

  constructor(store: Store, env: NodeJS.ProcessEnv = process.env, deliver = sendBy) {
    this.store = store;
    this.env = env;
    this.deliver = deliver;
  }

  private saved(): MailBox | null {
    const raw = this.store.getMeta(META);
    return raw ? (JSON.parse(raw) as MailBox) : null;
  }

  private box(): MailBox | null {
    const { MAIL_HOST: host, MAIL_USER: user, MAIL_PORT: port, MAIL_PASS: pass, MAIL_LOGIN: login } = this.env;
    return this.saved() ?? (host && user ? { host, user, port: Number(port ?? 465), pass: pass ?? '', ...(login ? { login } : {}) } : null);
  }

  ready(): boolean {
    return !!this.box();
  }

  send: SendMail = async (to, subject, text) => {
    const box = this.box();
    if (!box) return NO_MAIL.send(to, subject, text);
    await this.deliver(box, to, subject, text);
  };

  /** 给后台看的，不带授权码 */
  private view() {
    const box = this.box();
    return { user: box?.user ?? '', host: box?.host ?? '', port: box?.port ?? null, from: this.saved() ? 'admin' : box ? 'server' : null };
  }

  /** 先发一封测试邮件，发成了才存；返回出错原因 */
  private async save(raw: unknown): Promise<string | null> {
    const input = Input.safeParse(raw);
    const user = input.success ? normalizeEmail(input.data.user) : null;
    if (!input.success || !user) return input.success ? '邮箱地址不对' : '填的内容不对，检查服务器地址和端口';
    const testTo = input.data.testTo.trim() ? normalizeEmail(input.data.testTo) : user;
    if (!testTo) return '收测试邮件的邮箱不对';
    // 名单里没有的（163、126 等）按 smtp.后缀 猜，foxmail 归 QQ 邮箱
    const domain = user.split('@')[1]!.replace(/^foxmail\.com$/, 'qq.com');
    const known = wellKnown(domain) || {};
    const host = input.data.host || known.host || `smtp.${domain}`;
    const port = input.data.port ?? Number((!input.data.host && known.port) || 465);
    const old = this.saved();
    // 换了邮箱或服务器要重新填，存着的授权码不发给别处
    const pass = input.data.pass || (old?.user === user && old.host === host ? old.pass : '');
    if (!pass) return '填授权码';
    const box: MailBox = { host, port, user, pass, ...(input.data.login ? { login: input.data.login } : {}) };
    try {
      await this.deliver(box, testTo, '群弈五子棋：发件邮箱配好了', '收到这封信，说明验证码能从这个邮箱发出去了。');
    } catch (e) {
      return whyFailed(e, box);
    }
    this.store.setMeta(META, JSON.stringify(box));
    return null;
  }

  /** 后台读、存、清掉，登录由 Admin 检查 */
  manageRoutes() {
    const r = router();
    r.get('/api/manage/mail', (c) => send(c, 200, this.view()));
    r.post('/api/manage/mail', async (c) => {
      const error = await this.save(await readJson(c));
      return error ? send(c, 400, { error }) : send(c, 200, this.view());
    });
    r.delete('/api/manage/mail', (c) => {
      this.store.setMeta(META, '');
      return send(c, 200, this.view());
    });
    return r;
  }
}
