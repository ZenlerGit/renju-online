import { randomBytes, randomInt } from 'node:crypto';

/** 去掉容易看错的 0 O 1 I L */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TICKET_MS = 5 * 60_000;
const MAX_OPEN = 5000;

interface Ticket {
  code: string;
  device: string;
  at: number;
  /** 老设备点了同意后，是哪个账号 */
  accountId: string | null;
}

/** 别人念的、手打的都认：不分大小写，中间的空格和横线不算 */
export const cleanTicketCode = (v: unknown): string => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '');

/**
 * 扫码登录（做法照 OAuth 设备授权 RFC 8628）：新设备要一张票，显示票上的 8 位码；
 * 登录着的设备看到「哪台设备要登录」点同意；新设备凭只有自己知道的票号来取。5 分钟有效，取一次作废，只放在内存里。
 */
export class LoginTickets {
  private readonly open = new Map<string, Ticket>();

  create(device: string, now = Date.now()): { ticket: string; code: string; seconds: number } | null {
    for (const [k, t] of this.open) if (now - t.at > TICKET_MS) this.open.delete(k);
    if (this.open.size >= MAX_OPEN) return null;
    const ticket = randomBytes(24).toString('base64url');
    const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    this.open.set(ticket, { code, device, at: now, accountId: null });
    return { ticket, code, seconds: TICKET_MS / 1000 };
  }

  private byCode(code: unknown, now: number): Ticket | null {
    const c = cleanTicketCode(code);
    for (const t of this.open.values()) if (t.code === c && !t.accountId && now - t.at <= TICKET_MS) return t;
    return null;
  }

  /** 这个码是哪台设备要登录 */
  deviceOf(code: unknown, now = Date.now()): string | null {
    return this.byCode(code, now)?.device ?? null;
  }

  approve(code: unknown, accountId: string, now = Date.now()): boolean {
    const t = this.byCode(code, now);
    if (t) t.accountId = accountId;
    return !!t;
  }

  /** 还没同意是 wait，过期或用过是 gone，同意了给账号编号（只给一次） */
  take(ticket: unknown, now = Date.now()): 'wait' | 'gone' | { accountId: string } {
    const t = typeof ticket === 'string' ? this.open.get(ticket) : undefined;
    if (!t || now - t.at > TICKET_MS) return 'gone';
    if (!t.accountId) return 'wait';
    this.open.delete(ticket as string);
    return { accountId: t.accountId };
  }
}
