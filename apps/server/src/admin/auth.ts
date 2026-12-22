import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Store } from '../db.ts';
import { clientIp, readJson, router, send, type Ctx } from '../http.ts';

/**
 * 后台登录：密码换登录凭证，凭证放在 cookie 里。
 *
 * 环境变量：
 * - ADMIN_PASSWORD_HASH：`scrypt$<saltHex>$<hashHex>`（用 scripts/hash-password.ts 生成）；没有它后台登录一律拒绝。
 * - ADMIN_SECRET：签登录凭证用的密钥；没有就随机生成一个存进数据库（重启后仍有效）。
 */

const COOKIE = 'renju_admin';
const TOKEN_TTL_MS = 7 * 24 * 3600_000;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60_000;

/** 校验密码：hash 形如 scrypt$<saltHex>$<hashHex> */
export function verifyPassword(password: string, hash: string | undefined): boolean {
  if (!hash) return false;
  const m = /^scrypt\$([0-9a-f]+)\$([0-9a-f]+)$/i.exec(hash.trim());
  if (!m) return false;
  const salt = Buffer.from(m[1]!, 'hex');
  const want = Buffer.from(m[2]!, 'hex');
  if (!want.length) return false;
  const got = scryptSync(password.normalize('NFC'), salt, want.length);
  return timingSafeEqual(got, want);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFC'), salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function parseCookies(c: Ctx): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (c.req.header('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export class AdminAuth {
  private readonly secret: Buffer;
  private readonly fails = new Map<string, { count: number; lockedUntil: number }>();

  constructor(store: Store) {
    let s = process.env.ADMIN_SECRET;
    if (!s) {
      s = store.getMeta('admin_secret') ?? undefined;
      if (!s) {
        s = randomBytes(32).toString('hex');
        store.setMeta('admin_secret', s);
      }
    }
    this.secret = Buffer.from(s, 'utf8');
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('base64url');
  }

  /** 凭证：`<过期时间>.<签名>` */
  private makeToken(): string {
    const exp = String(Date.now() + TOKEN_TTL_MS);
    return `${exp}.${this.sign(`admin:${exp}`)}`;
  }

  private checkToken(token: string | undefined): boolean {
    if (!token) return false;
    const [exp, sig] = token.split('.');
    if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
    const want = Buffer.from(this.sign(`admin:${exp}`));
    const got = Buffer.from(sig);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  isAuthed(c: Ctx): boolean {
    return this.checkToken(parseCookies(c)[COOKIE]);
  }

  private cookie(c: Ctx, value: string, maxAgeSec: number): string {
    const secure = c.req.header('x-forwarded-proto') === 'https' ? '; Secure' : '';
    return `${COOKIE}=${encodeURIComponent(value)}; Path=/api/manage; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
  }

  /** 登录、退出、看登录没有 */
  routes() {
    const r = router();

    r.post('/api/manage/login', async (c) => {
      const ip = clientIp(c);
      const now = Date.now();
      const f = this.fails.get(ip);
      if (f && f.lockedUntil > now) {
        return send(c, 429, { error: `密码错误次数太多，请 ${Math.ceil((f.lockedUntil - now) / 60_000)} 分钟后再试` });
      }
      const hash = process.env.ADMIN_PASSWORD_HASH;
      if (!hash) {
        return send(c, 403, { error: '后台没有设置密码，暂时不能登录' });
      }
      const body = (await readJson(c, 4096)) as { password?: unknown };
      const pw = typeof body.password === 'string' ? body.password : '';
      if (pw && pw.length <= 200 && verifyPassword(pw, hash)) {
        this.fails.delete(ip);
        return send(c, 200, { ok: true }, { 'set-cookie': this.cookie(c, this.makeToken(), TOKEN_TTL_MS / 1000) });
      }
      const count = (f?.count ?? 0) + 1; // 锁定结束时 count 已经清零
      const locked = count >= MAX_FAILS;
      this.fails.set(ip, { count: locked ? 0 : count, lockedUntil: locked ? now + LOCK_MS : 0 });
      if (this.fails.size > 10_000) for (const [k, v] of this.fails) if (v.lockedUntil < now && v.count === 0) this.fails.delete(k);
      return send(c, locked ? 429 : 401, { error: locked ? '密码错误次数太多，请 10 分钟后再试' : `密码不对（还能再试 ${MAX_FAILS - count} 次）` });
    });

    r.post('/api/manage/logout', (c) => {
      return send(c, 200, { ok: true }, { 'set-cookie': this.cookie(c, '', 0) });
    });

    r.get('/api/manage/me', (c) => {
      return send(c, 200, { authed: this.isAuthed(c), configured: !!process.env.ADMIN_PASSWORD_HASH });
    });

    return r;
  }
}
