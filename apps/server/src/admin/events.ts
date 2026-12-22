import type { Store } from '../db.ts';
import { readJson, router, send } from '../http.ts';

/** 后台：用户日志、意见反馈 */

export function eventRoutes(store: Store) {
  const r = router();

  r.get('/api/manage/events/settings', (c) => {
    return send(c, 200, { settings: store.getEventSettings() });
  });

  r.put('/api/manage/events/settings', async (c) => {
    const body = (await readJson(c, 4096)) as { autoCompact?: unknown; retainDays?: unknown };
    const retainDays = typeof body.retainDays === 'number' && Number.isInteger(body.retainDays) ? Math.max(1, Math.min(3650, body.retainDays)) : null;
    if (typeof body.autoCompact !== 'boolean' || retainDays === null) {
      return send(c, 400, { error: '自动清理的开关和保留天数不对' });
    }
    store.setEventSettings({ autoCompact: body.autoCompact, retainDays });
    return send(c, 200, { settings: store.getEventSettings() });
  });

  r.post('/api/manage/events/compact', async (c) => {
    const body = (await readJson(c, 4096)) as { days?: unknown };
    if (typeof body.days !== 'number' || !Number.isInteger(body.days) || body.days < 1) {
      return send(c, 400, { error: '要填几天以前的明细（至少 1 天）' });
    }
    const removed = store.compactUserEvents(Date.now() - body.days * 86_400_000);
    return send(c, 200, { removed });
  });

  r.get('/api/manage/feedback', (c) => {
    return send(c, 200, { feedback: store.listFeedback(200) });
  });

  r.get('/api/manage/events', (c) => {
    const limit = Math.min(1000, Math.max(10, Number(c.req.query('limit') ?? 200) || 200));
    const event = (c.req.query('event') ?? '').trim() || undefined;
    const fromRaw = Number(c.req.query('from'));
    const toRaw = Number(c.req.query('to'));
    const from = Number.isFinite(fromRaw) && fromRaw > 0 ? fromRaw : undefined;
    const to = Number.isFinite(toRaw) && toRaw > 0 ? toRaw : undefined;
    return send(c, 200, { events: store.listUserEvents({ limit, event, from, to }), stats: store.userEventStats({ from, to }) });
  });

  r.get('/api/manage/events/export', (c) => {
    const event = (c.req.query('event') ?? '').trim() || undefined;
    const fromRaw = Number(c.req.query('from'));
    const toRaw = Number(c.req.query('to'));
    const from = Number.isFinite(fromRaw) && fromRaw > 0 ? fromRaw : undefined;
    const to = Number.isFinite(toRaw) && toRaw > 0 ? toRaw : undefined;
    const rows = store.listUserEvents({ limit: 50000, event, from, to });
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = ['时间,事件,昵称,用户ID,房间号,模式,详情,IP,UA'];
    for (const r of rows) {
      lines.push([
        new Date(r.at).toISOString(),
        r.event,
        r.nickname ?? '',
        r.userId ?? '',
        r.roomId ?? '',
        r.mode ?? '',
        r.detail ?? '',
        r.ip ?? '',
        r.ua ?? '',
      ].map(esc).join(','));
    }
    const csv = '\uFEFF' + lines.join('\r\n');
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="user-events-${new Date().toISOString().slice(0, 10)}.csv"`,
        'cache-control': 'no-store',
      },
    });
  });

  return r;
}
