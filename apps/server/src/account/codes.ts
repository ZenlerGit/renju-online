import { randomInt, timingSafeEqual } from 'node:crypto';
import { RateLimiter } from '../ratelimit.ts';
import type { SendMail } from './mail.ts';

const TTL_MS = 5 * 60_000;
const RESEND_MS = 60_000;
const MAX_TRIES = 3;

/** 邮箱统一成小写；不像邮箱返回 null */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return s.length <= 100 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

/** 邮箱验证码：6 位数字，5 分钟有效，错 3 次作废，60 秒后才能再发；只放在内存里 */
export class EmailCodes {
  private codes = new Map<string, { code: string; sentAt: number; tries: number }>();
  private readonly perIp = new RateLimiter(10, 60 * 60_000);
  private readonly perEmail = new RateLimiter(10, 60 * 60_000);
  private readonly mail: SendMail;

  constructor(mail: SendMail) {
    this.mail = mail;
  }

  /** 发验证码；返回给用户看的出错原因，发出去了返回 null */
  async send(email: string, ip: string, now = Date.now()): Promise<string | null> {
    for (const [k, c] of this.codes) if (now - c.sentAt > TTL_MS) this.codes.delete(k);
    const last = this.codes.get(email);
    if (last && now - last.sentAt < RESEND_MS) return '刚发过，一分钟后再试';
    if (!this.perIp.hit(ip) || !this.perEmail.hit(email)) return '发得太多了，一小时后再试';
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    this.codes.set(email, { code, sentAt: now, tries: 0 });
    try {
      await this.mail(email, `${code} 是你的登录验证码`, `你的群弈五子棋验证码是 ${code}，5 分钟内有效。\n\n不是你本人操作的话，不用管这封邮件，也不要把数字告诉别人。`);
      return null;
    } catch (e) {
      console.error('[account] 验证码没发出去：', e instanceof Error ? e.message : e);
      this.codes.delete(email);
      return '邮件没发出去，检查一下邮箱地址，或稍后再试';
    }
  }

  /** 对上了就用掉；keep 是只看对不对，先留着 */
  check(email: string, code: unknown, keep = false, now = Date.now()): boolean {
    const c = this.codes.get(email);
    if (!c || typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
    if (now - c.sentAt > TTL_MS || c.tries >= MAX_TRIES) return false;
    if (!timingSafeEqual(Buffer.from(c.code), Buffer.from(code))) {
      c.tries += 1;
      return false;
    }
    if (!keep) this.codes.delete(email);
    return true;
  }
}
