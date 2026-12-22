import { useEffect, useMemo, useState } from 'preact/hooks';
import { normalizeSiteConfig, type SiteConfig } from '@renju/core';
import { call, fmtTime } from './shared.tsx';

/** 只读的记录：调试日志、意见反馈、用户行为、改动记录；Telegram 部署通知 */

// ---------- 规则列表 ----------

/** 调试日志：玩家页面在调试模式下发来的引擎信息，只读，最新的在前 */
export function DebugLog() {
  const [lines, setLines] = useState<string[] | null>(null);
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const load = () =>
    void call<{ lines: string[]; on: boolean }>('GET', '/api/manage/debug/log').then((r) => {
      if (r.ok && r.data) {
        setLines(r.data.lines);
        setOn(r.data.on);
      } else setErr(r.data?.error ?? '读取失败');
    });
  useEffect(load, []);
  if (err) return <p class="adm-hint">{err}</p>;
  if (!lines) return <p class="adm-hint">正在读取…</p>;
  return (
    <div>
      <p class="adm-hint">调试模式：{on ? '开着' : '关着（在「默认设置」里打开）'}</p>
      <div style={{ display: 'flex', gap: '8px', margin: '8px 0' }}>
        <button class="btn btn-sm" onClick={load}>刷新</button>
        <button class="btn btn-sm" onClick={() => void call('POST', '/api/manage/debug/clear').then(load)}>清空</button>
        <button
          class="btn btn-sm"
          disabled={!lines.length}
          onClick={() =>
            void navigator.clipboard.writeText(lines.join('\n')).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? '已复制' : '复制全部'}
        </button>
      </div>
      {lines.length ? (
        <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: '12px', lineHeight: 1.4 }}>{lines.join('\n\n')}</pre>
      ) : (
        <p class="adm-hint">还没有日志。</p>
      )}
    </div>
  );
}

/** 玩家意见反馈列表（只读） */
export function FeedbackList() {
  const [rows, setRows] = useState<{ id: number; at: number; userId: string | null; nickname: string; text: string }[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    void call<{ feedback: { id: number; at: number; userId: string | null; nickname: string; text: string }[] }>('GET', '/api/manage/feedback').then((r) => {
      if (r.ok && r.data) setRows(r.data.feedback);
      else setErr(r.data?.error ?? '读取失败');
    });
  }, []);
  if (err) return <p class="adm-hint">{err}</p>;
  if (!rows) return <p class="adm-hint">正在读取…</p>;
  if (!rows.length) return <p class="adm-hint">还没有意见。</p>;
  return (
    <div class="adm-table-wrap">
      <table class="adm-table">
        <thead>
          <tr>
            <th>时间</th>
            <th>昵称</th>
            <th>用户 ID</th>
            <th>意见</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td class="num">{new Date(r.at).toLocaleString('zh-CN', { hour12: false })}</td>
              <td>{r.nickname}</td>
              <td class="num">{r.userId ?? '—'}</td>
              <td style={{ whiteSpace: 'pre-wrap' }}>{r.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface UserEventRow {
  id: number;
  event: string;
  userId: string | null;
  nickname: string | null;
  roomId: string | null;
  mode: string | null;
  detail: string | null;
  ip: string | null;
  ua: string | null;
  at: number;
}

export interface UserEventStats {
  visits: number;
  users: number;
  roomsCreated: number;
  gamesStarted: number;
  gamesEnded: number;
  endgamePlays: number;
  byMode: { mode: string; count: number }[];
  byDay: { day: string; visits: number; rooms: number; games: number }[];
  byUiMode: { uiMode: string; users: number; rooms: number; games: number }[];
  switches: { from: string; to: string; where: string; count: number }[];
  features: { event: string; count: number }[];
}

export interface EventSettings {
  autoCompact: boolean;
  retainDays: number;
}

export const EVENT_LABELS: Record<string, string> = {
  visit: '进入平台',
  room_create: '创建房间',
  room_join: '进入房间',
  game_start: '实际开局',
  game_end: '对局结束',
  endgame_challenge: '残局挑战',
  endgame_practice: '残局练习',
  endgame_pk: '残局 PK',
};

export type RangePreset = 'today' | '7d' | '30d' | 'all' | 'custom';

export function toDateInput(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function rangeTimestamps(preset: RangePreset, startStr: string, endStr: string): { from?: number; to?: number } {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (preset === 'today') return { from: todayStart };
  if (preset === '7d') return { from: todayStart - 6 * 86_400_000 };
  if (preset === '30d') return { from: todayStart - 29 * 86_400_000 };
  if (preset === 'custom') {
    const from = startStr ? new Date(`${startStr}T00:00:00`).getTime() : undefined;
    const to = endStr ? new Date(`${endStr}T23:59:59.999`).getTime() : undefined;
    return {
      from: from && Number.isFinite(from) ? from : undefined,
      to: to && Number.isFinite(to) ? to : undefined,
    };
  }
  return {};
}

export function UserEventsList() {
  const [filter, setFilter] = useState('');
  const [preset, setPreset] = useState<RangePreset>('7d');
  const [startStr, setStartStr] = useState(() => toDateInput(Date.now() - 6 * 86_400_000));
  const [endStr, setEndStr] = useState(() => toDateInput(Date.now()));
  const [data, setData] = useState<{ events: UserEventRow[]; stats: UserEventStats } | null>(null);
  const [err, setErr] = useState('');
  const [evSettings, setEvSettings] = useState<EventSettings | null>(null);
  const [compactDays, setCompactDays] = useState(30);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void call<{ settings: EventSettings }>('GET', '/api/manage/events/settings').then((r) => {
      if (r.ok && r.data) setEvSettings(r.data.settings);
    });
  }, []);

  const saveSettings = (next: EventSettings) => {
    setEvSettings(next);
    void call<{ settings: EventSettings }>('PUT', '/api/manage/events/settings', next).then((r) => {
      if (r.ok && r.data) setEvSettings(r.data.settings);
      else setMsg(r.data?.error ?? '保存失败');
    });
  };

  const compactNow = () => {
    if (!window.confirm(`把 ${compactDays} 天以前的明细汇总成每天的数字，然后永久删除这些明细。删了就找不回来，确定吗？`)) return;
    setMsg('');
    void call<{ removed: number }>('POST', '/api/manage/events/compact', { days: compactDays }).then((r) => {
      if (r.ok && r.data) {
        setMsg(`已汇总并删除 ${r.data.removed} 条明细`);
        load();
      } else setMsg(r.data?.error ?? '清理失败');
    });
  };

  const buildQuery = (ev: string, includeLimit = true) => {
    const p = new URLSearchParams();
    if (includeLimit) p.set('limit', '300');
    if (ev) p.set('event', ev);
    const { from, to } = rangeTimestamps(preset, startStr, endStr);
    if (from != null) p.set('from', String(from));
    if (to != null) p.set('to', String(to));
    const s = p.toString();
    return s ? `?${s}` : '';
  };

  const load = () => {
    setErr('');
    void call<{ events: UserEventRow[]; stats: UserEventStats }>('GET', `/api/manage/events${buildQuery(filter)}`).then((r) => {
      if (r.ok && r.data) setData(r.data);
      else setErr(r.data?.error ?? '读取失败');
    });
  };
  useEffect(() => load(), [filter, preset, startStr, endStr]);

  const exportCsv = () => {
    const url = `/api/manage/events/export${buildQuery(filter, false)}`;
    window.open(url, '_blank', 'noopener');
  };

  if (err) return <p class="adm-hint">{err}</p>;
  if (!data) return <p class="adm-hint">正在读取…</p>;
  const { stats, events } = data;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        {([
          ['today', '今天'],
          ['7d', '近 7 天'],
          ['30d', '近 30 天'],
          ['all', '全部'],
          ['custom', '自定义'],
        ] as [RangePreset, string][]).map(([k, label]) => (
          <button key={k} class={`adm-chip${preset === k ? ' on' : ''}`} onClick={() => setPreset(k)}>
            {label}
          </button>
        ))}
        {preset === 'custom' ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px' }}>
            <input type="date" value={startStr} onInput={(e) => setStartStr((e.target as HTMLInputElement).value)} />
            <span>至</span>
            <input type="date" value={endStr} onInput={(e) => setEndStr((e.target as HTMLInputElement).value)} />
          </span>
        ) : null}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
          <button class="adm-btn adm-btn-sm" onClick={exportCsv}>
            导出 CSV
          </button>
          <button class="adm-btn adm-btn-sm" onClick={load}>
            刷新
          </button>
        </div>
      </div>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">数据报表（永久保留，不自动清理）</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', fontSize: '14px' }}>
          <span>进站：<b>{stats.visits}</b></span>
          <span>活跃用户：<b>{stats.users}</b></span>
          <span>创建房间：<b>{stats.roomsCreated}</b></span>
          <span>实际开局：<b>{stats.gamesStarted}</b></span>
          <span>完赛局数：<b>{stats.gamesEnded}</b></span>
          <span>残局次数：<b>{stats.endgamePlays}</b></span>
        </div>
        {stats.byMode.length > 0 ? (
          <div style={{ marginTop: '10px', display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '13px' }}>
            <span class="adm-hint">模式分布：</span>
            {stats.byMode.map((m) => (
              <span key={m.mode} class="adm-chip" style={{ cursor: 'default' }}>
                {m.mode}：{m.count}
              </span>
            ))}
          </div>
        ) : null}
        {stats.byDay.length > 0 ? (
          <div class="adm-table-wrap" style={{ marginTop: '12px' }}>
            <table class="adm-table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>进站</th>
                  <th>建房</th>
                  <th>开局</th>
                </tr>
              </thead>
              <tbody>
                {stats.byDay.map((d) => (
                  <tr key={d.day}>
                    <td class="num">{d.day}</td>
                    <td class="num">{d.visits}</td>
                    <td class="num">{d.rooms}</td>
                    <td class="num">{d.games}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {stats.byUiMode.length > 0 ? (
          <div style={{ marginTop: '12px', fontSize: '13px' }}>
            <div class="adm-hint">简易 / 完整模式对比（按界面模式，报表口径）</div>
            <div class="adm-table-wrap" style={{ marginTop: '6px' }}>
              <table class="adm-table">
                <thead><tr><th>模式</th><th>用户</th><th>建房</th><th>开局</th></tr></thead>
                <tbody>
                  {stats.byUiMode.map((m) => (
                    <tr key={m.uiMode}>
                      <td>{m.uiMode === 'simple' ? '简易' : m.uiMode === 'full' ? '完整' : '未记录'}</td>
                      <td class="num">{m.users}</td>
                      <td class="num">{m.rooms}</td>
                      <td class="num">{m.games}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {stats.switches.length > 0 ? (
          <div style={{ marginTop: '12px', fontSize: '13px' }}>
            <div class="adm-hint">切换模式漏斗</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}>
              {stats.switches.map((s) => (
                <span key={`${s.from}-${s.to}-${s.where}`} class="adm-chip" style={{ cursor: 'default' }}>
                  {s.from || '?'} → {s.to}（{s.where === 'room' ? '房间内' : '首页'}）：{s.count}
                </span>
              ))}
            </div>
          </div>
        ) : null}
        {stats.features.length > 0 ? (
          <div style={{ marginTop: '12px', fontSize: '13px' }}>
            <div class="adm-hint">功能使用排行</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}>
              {stats.features.map((f) => (
                <span key={f.event} class="adm-chip" style={{ cursor: 'default' }}>
                  {EVENT_LABELS[f.event] ?? f.event}：{f.count}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">明细保留</h2>
        <p class="adm-hint">超过设定天数的明细会先按天汇总成上面的数字，再删除明细。</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', fontSize: '14px' }}>
          <label style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={!!evSettings?.autoCompact}
              disabled={!evSettings}
              onChange={(e) => evSettings && saveSettings({ ...evSettings, autoCompact: (e.target as HTMLInputElement).checked })}
            />
            自动清理（每小时检查一次）
          </label>
          <label style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
            自动清理保留
            <input
              type="number"
              class="adm-input"
              style={{ width: '5em' }}
              min={1}
              max={3650}
              value={evSettings?.retainDays ?? 30}
              disabled={!evSettings}
              onChange={(e) => {
                const n = Math.floor(Number((e.target as HTMLInputElement).value));
                if (evSettings && n >= 1) saveSettings({ ...evSettings, retainDays: n });
              }}
            />
            天以内的明细
          </label>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginTop: '12px', fontSize: '14px' }}>
          <span>手动：汇总并删除</span>
          <input type="number" class="adm-input" style={{ width: '5em' }} min={1} value={compactDays} onInput={(e) => setCompactDays(Math.floor(Number((e.target as HTMLInputElement).value)))} />
          <span>天以前的明细</span>
          <button class="adm-btn adm-btn-sm" onClick={compactNow}>汇总并永久删除</button>
          {msg ? <span class="adm-hint">{msg}</span> : null}
        </div>
      </section>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        {[
          ['', '全部'],
          ['visit', '进入平台'],
          ['room_create', '创建房间'],
          ['room_join', '进入房间'],
          ['game_start', '实际开局'],
          ['game_end', '对局结束'],
          ['endgame_challenge', '残局挑战'],
          ['endgame_practice', '残局练习'],
          ['endgame_pk', '残局 PK'],
        ].map(([k, label]) => (
          <button key={k} class={`adm-chip${filter === k ? ' on' : ''}`} onClick={() => setFilter(k!)}>
            {label}
          </button>
        ))}
      </div>

      {!events.length ? (
        <p class="adm-hint">当前筛选条件下还没有记录。</p>
      ) : (
        <div class="adm-table-wrap">
          <table class="adm-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>事件</th>
                <th>昵称 / 用户 ID</th>
                <th>房间</th>
                <th>模式</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody>
              {events.map((r) => (
                <tr key={r.id}>
                  <td class="num">{new Date(r.at).toLocaleString('zh-CN', { hour12: false })}</td>
                  <td>{EVENT_LABELS[r.event] ?? r.event}</td>
                  <td class="num">{r.nickname ? `${r.nickname} (${r.userId?.slice(0, 8) ?? '—'})` : (r.userId?.slice(0, 8) ?? '—')}</td>
                  <td class="num">{r.roomId ?? '—'}</td>
                  <td>{r.mode ?? '—'}</td>
                  <td class="adm-hint" style={{ maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${r.detail ?? ''}${r.ip ? ` | IP: ${r.ip}` : ''}`}>
                    {r.detail ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Telegram 部署通知配置（和门禁卡工坊一样的绑定流程） */
export function TelegramForm({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [token, setToken] = useState('');
  const [state, setState] = useState<{ hasToken: boolean; tokenMask: string; chatId: string; bot: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const r = await call<{ hasToken: boolean; tokenMask: string; chatId: string; bot: string }>('GET', '/api/manage/tg');
    if (r.status === 401) return onOut();
    if (r.ok && r.data) setState(r.data);
    else onError(r.data?.error ?? '读取 Telegram 配置失败');
  };

  useEffect(() => {
    void load();
  }, []);

  const bind = async () => {
    setBusy(true);
    try {
      const r = await call<{ ok: boolean; chatId: string; bot: string; name: string; tokenMask: string }>('POST', '/api/manage/tg/detect', {
        tgToken: token.trim() || undefined,
      });
      if (r.status === 401) return onOut();
      if (!r.ok) return onError(r.data?.error ?? '绑定失败');
      setToken('');
      setState({ hasToken: true, tokenMask: r.data.tokenMask, chatId: r.data.chatId, bot: r.data.bot });
      onOk(`已绑定 ${r.data.name || r.data.bot || r.data.chatId}，Telegram 里应该收到了一条确认消息`);
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const r = await call<{ ok: boolean }>('POST', '/api/manage/tg/test', {});
      if (r.status === 401) return onOut();
      if (!r.ok) return onError(r.data?.error ?? '发送失败');
      onOk('已发送测试消息，看看 Telegram');
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    try {
      const r = await call<{ ok: boolean }>('DELETE', '/api/manage/tg');
      if (r.status === 401) return onOut();
      if (!r.ok) return onError(r.data?.error ?? '解绑失败');
      setToken('');
      setState({ hasToken: false, tokenMask: '', chatId: '', bot: '' });
      onOk('已解除 Telegram 绑定');
    } finally {
      setBusy(false);
    }
  };

  if (!state) return <p class="adm-hint">正在读取…</p>;
  const bound = state.hasToken && !!state.chatId;
  return (
    <div class="adm-card" style={{ maxWidth: 560 }}>
      <label class="adm-field">
        <span>机器人 Token（从 @BotFather 复制）</span>
        <input
          type="password"
          autoComplete="off"
          placeholder={bound ? `已保存（${state.tokenMask}），不改可留空` : '123456789:AAH…'}
          value={token}
          onInput={(e) => setToken((e.currentTarget as HTMLInputElement).value)}
        />
      </label>
      <p class="adm-hint" style={{ marginTop: 8 }}>
        {bound
          ? `已绑定${state.bot ? ` @${state.bot}` : ''}（Chat ID: ${state.chatId}），每次服务器自动部署完成或失败会推送到你的 Telegram。`
          : '先填入 Token，在 Telegram 里给你的机器人点「开始」或随便发一句话，再点下面的「绑定我的 Telegram」。'}
      </p>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button class="adm-btn adm-btn-primary" onClick={() => void bind()} disabled={busy}>
          {busy ? '处理中…' : '绑定我的 Telegram'}
        </button>
        <button class="adm-btn" onClick={() => void test()} disabled={busy || !bound}>
          发测试消息
        </button>
        {bound ? (
          <button class="adm-btn" onClick={() => void clear()} disabled={busy}>
            解除绑定
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------- 修改记录 ----------

export interface LogRow {
  id: number;
  at: number;
  by: string;
  summary: string;
}

export function LogList({ tick, dirty, onReverted, onError, onOut }: { tick: number; dirty: boolean; onReverted: (c: SiteConfig) => void; onError: (t: string) => void; onOut: () => void }) {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    void call<{ log: LogRow[] }>('GET', '/api/manage/log').then((r) => {
      if (r.status === 401) return onOut();
      if (!r.ok) return onError(r.data.error ?? '读取修改记录失败');
      setRows(r.data.log);
    });
  }, [tick]);
  const revert = async (row: LogRow) => {
    const warn = dirty ? '\n\n注意：当前还有未保存的修改，退回后会丢掉。' : '';
    if (!confirm(`退回到 #${row.id}（${fmtTime(row.at)}）这一版？会立即生效，并新增一条记录。${warn}`)) return;
    setBusy(row.id);
    const r = await call<{ config: SiteConfig }>('POST', `/api/manage/revert/${row.id}`);
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '退回失败');
    onReverted(normalizeSiteConfig(r.data.config));
  };
  const list = useMemo(() => rows ?? [], [rows]);
  if (!rows) return <p class="adm-muted">加载中…</p>;
  if (!list.length) return <div class="adm-card adm-pad adm-muted">还没有修改记录。第一次保存后这里会出现。</div>;
  return (
    <div class="adm-card">
      <ul class="adm-log">
        {list.map((r, i) => (
          <li key={r.id}>
            <div class="adm-log-main">
              <div class="adm-log-time">
                <span class="adm-num">#{r.id}</span> · {fmtTime(r.at)}
                {i === 0 ? <span class="adm-tag def">当前</span> : null}
              </div>
              <div class="adm-log-sum">{r.summary}</div>
              <div class="adm-hint">{r.by}</div>
            </div>
            {i > 0 ? (
              <button class="adm-btn adm-btn-sm" disabled={busy !== null} onClick={() => void revert(r)}>
                {busy === r.id ? '退回中…' : '退回到这一版'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
