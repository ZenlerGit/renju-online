import type { Store } from '../db.ts';
import { readJson, router, send } from '../http.ts';

/** 后台：绑定部署通知用的 Telegram 机器人 */

const TG_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/;

function maskTgToken(token: string): string {
  if (!TG_TOKEN.test(token)) return '';
  return `${token.slice(0, token.indexOf(':') + 4)}…${token.slice(-4)}`;
}

async function tgCall(token: string, method: string, body?: Record<string, unknown>): Promise<unknown> {
  const r = await fetch(`${process.env.TG_API || 'https://api.telegram.org'}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(10_000),
  });
  const d = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string; result?: unknown };
  if (!d.ok) throw new Error(d.description ? `Telegram：${d.description}` : `Telegram 返回 ${r.status}`);
  return d.result;
}

export function telegramRoutes(store: Store) {
  const r = router();

  r.get('/api/manage/tg', (c) => {
    const token = (store.getMeta('tg_token') ?? '').trim();
    const chatId = (store.getMeta('tg_chat_id') ?? '').trim();
    const bot = (store.getMeta('tg_bot') ?? '').trim();
    return send(c, 200, {
      hasToken: TG_TOKEN.test(token),
      tokenMask: maskTgToken(token),
      chatId: /^-?\d{3,20}$/.test(chatId) ? chatId : '',
      bot,
    });
  });

  r.post('/api/manage/tg/detect', async (c) => {
    const body = (await readJson(c, 4096)) as { tgToken?: unknown };
    const input = typeof body?.tgToken === 'string' ? body.tgToken.trim() : '';
    const token = input || (store.getMeta('tg_token') ?? '').trim();
    if (!TG_TOKEN.test(token)) {
      return send(c, 400, { error: 'Token 格式不对，应该像 123456789:AAH…，从 @BotFather 复制' });
    }
    try {
      const me = (await tgCall(token, 'getMe')) as { username?: string };
      const ups = (await tgCall(token, 'getUpdates', { limit: 50, allowed_updates: ['message'] })) as {
        message?: { chat?: { id?: number; type?: string; first_name?: string; last_name?: string } };
      }[];
      const msg = ups.map((u) => u.message).filter((x) => x?.chat?.type === 'private' && x.chat.id != null).pop();
      if (!msg?.chat?.id) {
        return send(c, 404, { error: `还没收到消息：在 Telegram 里搜 @${me.username ?? ''}，点「开始」或随便发一句话，再点这个按钮。` });
      }
      const chatId = String(msg.chat.id);
      const bot = String(me.username ?? '');
      store.setMeta('tg_token', token);
      store.setMeta('tg_chat_id', chatId);
      store.setMeta('tg_bot', bot);
      await tgCall(token, 'sendMessage', {
        chat_id: chatId,
        text: '✅ 已绑定 renju-online 后台。以后每次自动部署完成或失败会在这里通知你。',
      });
      return send(c, 200, {
        ok: true,
        chatId,
        bot,
        tokenMask: maskTgToken(token),
        name: [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(' '),
      });
    } catch (e) {
      return send(c, 502, { error: e instanceof Error ? e.message : 'Telegram 调用失败' });
    }
  });

  r.post('/api/manage/tg/test', async (c) => {
    const token = (store.getMeta('tg_token') ?? '').trim();
    const chatId = (store.getMeta('tg_chat_id') ?? '').trim();
    if (!TG_TOKEN.test(token) || !/^-?\d{3,20}$/.test(chatId)) {
      return send(c, 400, { error: '还没绑定 Telegram' });
    }
    try {
      await tgCall(token, 'sendMessage', {
        chat_id: chatId,
        text: '🔔 测试通知\nrenju-online 后台：Telegram 通知设置成功。',
        disable_web_page_preview: true,
      });
      return send(c, 200, { ok: true });
    } catch (e) {
      return send(c, 502, { error: e instanceof Error ? e.message : '发送失败' });
    }
  });

  r.delete('/api/manage/tg', (c) => {
    store.setMeta('tg_token', '');
    store.setMeta('tg_chat_id', '');
    store.setMeta('tg_bot', '');
    return send(c, 200, { ok: true });
  });

  return r;
}
