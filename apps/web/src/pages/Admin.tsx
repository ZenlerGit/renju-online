import { Fragment } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { loadOpeningBook } from '../openingBook.ts';
import { BaseFileCard } from './admin/BaseFile.tsx';
import { OpeningBookCards } from './admin/OpeningBookForm.tsx';
import { APP_COMMIT, APP_VERSION } from '../version.ts';
import type { BalancedCounts, OpeningBook } from '@renju/core';
import {
  OPENINGS,
  MAX_QUICK_PHRASES,
  FX_SWITCHES,
  type FxSwitch,
  MAX_QUICK_PHRASE_LEN,
  VOICE_MAX_BYTES,
  voiceUrl,
  normalizeSiteConfig,
  type OpeningId,
  type RuleStep,
  type SiteConfig,
  type SiteRule,
  type StepBoard,
  type OpeningLabel,
  type RuleGroupItem,
  type OpeningMethodItem,
  ruleGroupName,
  COMMON_PHRASE_GROUP,
  parseCoord,
  type CustomPuzzle,
} from '@renju/core';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { puzzleSize, puzzleStones } from '../custom/parts.tsx';
import { RuleHelpView } from '../components/RuleHelp.tsx';
import { DragHandle, moveItem } from '../components/DragSort.tsx';
import { Board, type BoardStone } from '../components/Board.tsx';
import { invalidateSite } from '../site.ts';
import { go, up, useSearch } from '../nav.ts';
import { AiForm, EndgameAiCard, resetAi, type AiTab } from './admin/AiForm.tsx';
import { FeaturesForm, GifTimingCard, PosterCard, PuzzleLimitsCard } from './admin/ContentForms.tsx';
import { HomeCarouselForm, HomeNewsForm, HomeQuickForm } from './admin/HomeForms.tsx';
import { SplashForm } from './admin/SplashForm.tsx';
import { DebugLog } from './admin/DebugLog.tsx';
import { EdgePointsCard } from './admin/EdgeForm.tsx';
import { DuoCard, DuoTextCard } from './admin/DuoForm.tsx';
import { call, Field, fmtTime, Num, range, Select, Tabs, Toggle } from './admin/kit.tsx';
import { SiteTransfer } from './admin/SiteTransfer.tsx';
import { SpeechForm } from './admin/SpeechForm.tsx';
import { StartSfxForm } from './admin/StartSfxForm.tsx';
import { PackForm } from './admin/PackForm.tsx';
import { LearnManager } from './admin/LearnManager.tsx';
import { UnlockList } from './admin/UnlockList.tsx';
import { RecognizeReports } from './admin/RecognizeReports.tsx';
import { OnlineList } from './admin/OnlineList.tsx';
import { MailForm } from './admin/MailForm.tsx';
import { EconomyEarnForm, EconomyItemsForm, EconomyLedger, EconomyRechargeForm } from './admin/EconomyForm.tsx';
import { MatchForm } from './admin/MatchForm.tsx';
import { MENU, placeUrl, readPlace, type PageId } from './admin/menu.ts';
import { AwayForm, FullModeForm, PickPresetForm, SimpleForm } from './admin/RoomForms.tsx';
import { SearchBox, type Hit } from './admin/SearchBox.tsx';
import '../admin.css';

/**
 * 管理后台（/manage）：只有站长自己用，首页不放入口。
 * 整份站点配置在本页编辑成草稿，点“保存”一次性提交（PUT /api/manage/site）。
 * 菜单在 admin/menu.ts，各页的设置在 admin/ 下，这里是外壳和规则、开局、题库、记录这些大块。
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- 页面 ----------

export function AdminPage() {
  const [auth, setAuth] = useState<'loading' | 'out' | 'in'>('loading');
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    document.title = '管理后台 · 群弈五子棋';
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
        <p class="adm-muted">群弈五子棋</p>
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

function Console({ onOut }: { onOut: () => void }) {
  const [saved, setSaved] = useState<SiteConfig | null>(null);
  const [draft, setDraft] = useState<SiteConfig | null>(null);
  const { page, tab, rule: editing } = readPlace(useSearch());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [logTick, setLogTick] = useState(0);
  // 手机上菜单是横排的，当前页滚到看得见的地方
  useEffect(() => document.querySelector('.adm-nav-item.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }), [page.id, !draft]);
  // 从搜索跳过去：等那一页画出来，滚到那一项闪一下
  const [target, setTarget] = useState<Hit | null>(null);
  useEffect(() => {
    if (!target || target.page !== page.id || target.tab !== tab) return;
    const t = window.setTimeout(() => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.adm-body .adm-card'));
      const card = cards.find((el) => target.heading && el.querySelector('.adm-h2')?.textContent?.includes(target.heading));
      const label = target.label ? Array.from(card?.querySelectorAll<HTMLElement>('.adm-label') ?? []).find((el) => el.textContent === target.label) : undefined;
      const box = label?.closest<HTMLElement>('.adm-field, tr') ?? card;
      setTarget(null);
      if (!box) return;
      const fold = box.closest('details');
      if (fold) fold.open = true;
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      box.classList.add('adm-flash');
      window.setTimeout(() => box.classList.remove('adm-flash'), 1800);
    }, 150);
    return () => window.clearTimeout(t);
  }, [target, page, tab]);

  const load = async () => {
    const r = await call<{ config: SiteConfig }>('GET', '/api/manage/site');
    if (r.status === 401) return onOut();
    if (!r.ok) return setToast({ kind: 'err', text: r.data.error ?? '读取配置失败' });
    const c = normalizeSiteConfig(r.data.config);
    setSaved(c);
    setDraft(structuredClone(c));
  };
  useEffect(() => void load(), []);

  const dirty = !!draft && !!saved && !same(draft, saved);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    addEventListener('beforeunload', h);
    return () => removeEventListener('beforeunload', h);
  }, [dirty]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === 'ok' ? 2500 : 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const save = async (next: SiteConfig = draft!) => {
    if (busy) return;
    setBusy(true);
    const r = await call<{ config: SiteConfig }>('PUT', '/api/manage/site', next);
    setBusy(false);
    if (r.status === 401) return onOut();
    if (!r.ok) return setToast({ kind: 'err', text: r.data.error ?? '保存失败' });
    const c = normalizeSiteConfig(r.data.config);
    setSaved(c);
    setDraft(structuredClone(c));
    invalidateSite();
    setLogTick((t) => t + 1);
    setToast({ kind: 'ok', text: '已保存，立即生效' });
  };

  const logout = async () => {
    if (dirty && !confirm('有未保存的修改，确定退出？')) return;
    await call('POST', '/api/manage/logout');
    onOut();
  };

  if (!draft || !saved) {
    return (
      <div class="adm-center adm-muted">
        {toast ? toast.text : '加载中…'}
        {toast ? (
          <button class="adm-btn" onClick={() => void load()}>
            重试
          </button>
        ) : null}
      </div>
    );
  }

  const set = (f: (c: SiteConfig) => void) => {
    const c = structuredClone(draft);
    f(c);
    setDraft(c);
  };
  const editingRule = editing ? draft.rules.find((r) => r.key === editing) : undefined;
  const form = { c: draft, set };
  const notices = {
    onOk: (t: string) => setToast({ kind: 'ok', text: t }),
    onError: (t: string) => setToast({ kind: 'err', text: t }),
    onOut,
  };
  /** 跟着「保存」走的设置；其余的页在下面单独画 */
  const settings = (p: PageId, t: string) => {
    switch (`${p}/${t}`) {
      case 'room/match': return <MatchForm {...form} onOut={onOut} />;
      case 'economy/earn': return <EconomyEarnForm {...form} />;
      case 'economy/items': return <EconomyItemsForm {...form} onOut={onOut} />;
      case 'economy/recharge': return <EconomyRechargeForm {...form} onOut={onOut} />;
      case 'room/full': return <FullModeForm {...form} />;
      case 'room/simple': return <SimpleForm {...form} />;
      case 'room/away': return <AwayForm {...form} />;
      case 'endgame/puzzles': return <><PuzzleLimitsCard {...form} /><GifTimingCard {...form} /></>;
      case 'show/chat': return <><PickPresetForm {...form} /><PhrasesForm {...form} onError={notices.onError} onOut={onOut} /><SpeechForm {...form} /><StartSfxForm {...form} /><PackForm {...form} /></>;
      case 'show/texts': return <><TextsForm {...form} saved={saved} onSaveAgain={(c) => void save(c)} busy={busy} /><PosterCard {...form} /></>;
      case 'show/features': return <FeaturesForm {...form} />;
      case 'home/carousel': return <HomeCarouselForm {...form} notices={notices} />;
      case 'home/quick': return <HomeQuickForm {...form} notices={notices} />;
      case 'home/news': return <HomeNewsForm {...form} notices={notices} />;
      case 'home/splash': return <SplashForm {...form} notices={notices} />;
      default: return p === 'ai' ? <AiForm {...form} tab={t as AiTab} /> : null;
    }
  };
  const at = `${page.id}/${tab}`;

  return (
    <div class="adm">
      <nav class="adm-nav" aria-label="后台菜单">
        <div class="adm-brand">
          <span class="adm-dot b" aria-hidden="true" />
          <span>五子棋 · 后台</span>
        </div>
        {MENU.map((g) => (
          <div key={g.name} class="adm-nav-group">
            <span class="adm-nav-title">{g.name}</span>
            {g.pages.map((p) => (
              <button key={p.id} class={`adm-nav-item${page.id === p.id ? ' on' : ''}`} onClick={() => go(placeUrl(p.id))} aria-current={page.id === p.id ? 'page' : undefined}>
                {p.name}
              </button>
            ))}
          </div>
        ))}
        <div class="adm-nav-foot">
          <a class="adm-nav-link" href="/" target="_blank" rel="noopener">
            打开首页 ↗
          </a>
          <button class="adm-nav-link" onClick={() => void logout()}>
            退出登录
          </button>
          <span class="adm-hint" style={{ padding: '8px 12px' }}>
            {APP_VERSION} · {APP_COMMIT}
          </span>
        </div>
      </nav>
      <main class="adm-main">
        <header class="adm-top">
          <div class="adm-top-text">
            <h1>{editingRule ? `编辑规则：${editingRule.name}` : page.name}</h1>
            <p class="adm-muted">{editingRule ? '改完记得点「保存」' : (page.tabs.find((t) => t.id === tab)?.desc ?? page.desc)}</p>
          </div>
          <SearchBox
            draw={settings}
            onGo={(h) => {
              setTarget(h);
              go(placeUrl(h.page, { tab: h.tab }));
            }}
          />
          {dirty || (page.saves && !page.tabs.find((t) => t.id === tab)?.own) ? (
            <div class="adm-top-actions">
              {dirty ? (
                <>
                  <span class="adm-dirty" role="status">
                    <i aria-hidden="true" />
                    有改动没保存
                  </span>
                  <button class="adm-btn" onClick={() => setDraft(structuredClone(saved))} disabled={busy}>
                    撤销
                  </button>
                </>
              ) : null}
              <button class="adm-btn adm-btn-primary" onClick={() => void save()} disabled={!dirty || busy}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          ) : null}
        </header>
        {toast ? (
          <div class={`adm-toast ${toast.kind}`} role={toast.kind === 'err' ? 'alert' : 'status'}>
            {toast.text}
          </div>
        ) : null}
        <div class="adm-body adm-stack">
          {page.tabs.length > 1 && !editingRule ? <Tabs tabs={page.tabs} value={tab} onPick={(t) => go(placeUrl(page.id, { tab: t }), true)} /> : null}
          {at === 'rules/list' && !editingRule ? <RulesTable {...form} onEdit={(key) => go(placeUrl('rules', { rule: key }))} /> : null}
          {at === 'rules/list' && !editingRule ? <EdgePointsCard {...form} /> : null}
          {at === 'rules/list' && !editingRule ? <><DuoCard {...form} /><DuoTextCard {...form} /></> : null}
          {editingRule ? (
            <RuleEditor
              rule={editingRule}
              groups={draft.ruleGroups}
              methods={draft.openingMethods}
              isDefault={draft.defaults.ruleKey === editingRule.key}
              onChange={(r) => set((c) => (c.rules = c.rules.map((x) => (x.key === r.key ? r : x))))}
              onBack={() => up(placeUrl('rules'))}
            />
          ) : null}
          {at === 'rules/book' ? <OpeningBookCards {...form} {...notices} /> : null}
          {at === 'rules/names' ? <OpeningLabelsForm {...form} /> : null}
          {settings(page.id, tab)}
          {page.id === 'ai' ? (tab === 'endgame' ? <EndgameAiCard {...notices} /> : <div><button class="adm-btn adm-btn-danger" onClick={() => resetAi({ set })}>恢复出厂值</button></div>) : null}
          {at === 'endgame/vcf' ? <VcfPoolManager {...notices} /> : null}
          {at === 'endgame/sanshou' ? <SanshouManager {...notices} /> : null}
          {page.id === 'learn' ? <LearnManager {...notices} /> : null}
          {at === 'endgame/puzzles' ? <CustomPuzzleList onError={notices.onError} onOut={onOut} /> : null}
          {at === 'players/online' ? <OnlineList onOut={onOut} /> : null}
          {at === 'players/events' ? <UserEventsList /> : null}
          {at === 'logs/debug' ? <DebugLog {...form} /> : null}
          {at === 'logs/changes' ? (
            <LogList
              tick={logTick}
              dirty={dirty}
              onReverted={(c) => {
                setSaved(c);
                setDraft(structuredClone(c));
                invalidateSite();
                setLogTick((t) => t + 1);
                notices.onOk('已退回，立即生效');
              }}
              onError={notices.onError}
              onOut={onOut}
            />
          ) : null}
          {at === 'feedback/text' ? <FeedbackList /> : null}
          {at === 'feedback/recognize' ? <RecognizeReports /> : null}
          {at === 'feedback/unlock' ? <UnlockList /> : null}
          {at === 'economy/ledger' ? <EconomyLedger {...notices} /> : null}
          {at === 'config/tg' ? <TelegramForm {...notices} /> : null}
          {at === 'config/mail' ? <MailForm {...notices} /> : null}
          {at === 'config/transfer' ? <SiteTransfer /> : null}
        </div>
      </main>
    </div>
  );
}

interface FeedbackItem {
  id: number;
  at: number;
  userId: string | null;
  nickname: string;
  text: string;
  hidden: boolean;
  adopted: boolean;
  unlock?: string;
}

function FeedbackList() {
  const [only, setOnly] = useState(false);
  const [rows, setRows] = useState<FeedbackItem[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    void call<{ feedback: FeedbackItem[] }>('GET', `/api/manage/feedback${only ? '?adopted=1' : ''}`).then((r) => {
      if (r.ok && r.data) setRows(r.data.feedback);
      else setErr(r.data?.error ?? '读取失败');
    });
  }, [only]);
  const adopt = async (id: number, adopted: boolean) => {
    const r = await call('POST', '/api/manage/feedback/adopt', { id, adopted });
    if (!r.ok) return setErr(r.data?.error ?? '操作失败');
    setRows((l) => l!.map((x) => (x.id === id ? { ...x, adopted } : x)));
  };
  const toggle = async (id: number, hidden: boolean) => {
    const r = await call('POST', '/api/manage/feedback/hide', { id, hidden: !hidden });
    if (!r.ok) return setErr(r.data?.error ?? '操作失败');
    setRows((l) => l!.map((x) => (x.id === id ? { ...x, hidden: !hidden } : x)));
  };
  if (err) return <p class="adm-hint">{err}</p>;
  if (!rows) return <p class="adm-hint">正在读取…</p>;
  return (
    <div class="adm-stack">
      <div class="adm-seg" role="tablist">
        {[false, true].map((v) => <button key={String(v)} type="button" role="tab" aria-selected={only === v} class={only === v ? 'on' : ''} onClick={() => setOnly(v)}>{v ? '已采纳' : '全部'}</button>)}
      </div>
      <p class="adm-hint">点锁提的意见带「申请解锁」，采纳就解开那一块（也可以在「解锁申请」里看）；别的意见采纳只是标一下。再点一次收回。隐藏后玩家看不到这条，后台始终能看到。</p>
      {!rows.length ? <p class="adm-hint">{only ? '还没有采纳的意见。' : '还没有意见。'}</p> : (
        <div class="adm-card" style={{ padding: '4px 16px' }}>
          {rows.map((r) => (
            <div key={r.id} class="adm-learn-row" style={r.hidden ? { opacity: 0.5 } : undefined}>
              <span class="adm-learn-name">
                <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{r.text}</span>
                <span class="adm-hint" title={r.userId ?? ''}>{r.nickname}　{new Date(r.at).toLocaleString('zh-CN', { hour12: false })}{r.unlock ? `　申请解锁 ${r.unlock}` : ''}</span>
              </span>
              {r.userId ? <button type="button" class={`adm-btn ${r.adopted ? 'adm-btn-primary' : ''}`} aria-pressed={r.adopted} onClick={() => void adopt(r.id, !r.adopted)}>{r.adopted ? '✓ 已采纳' : '采纳'}</button> : null}
              <button type="button" class="adm-btn" onClick={() => void toggle(r.id, r.hidden)}>{r.hidden ? '显示' : '隐藏'}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface UserEventRow {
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

interface UserEventStats {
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

interface EventSettings {
  autoCompact: boolean;
  retainDays: number;
}

const EVENT_LABELS: Record<string, string> = {
  visit: '进入平台',
  room_create: '创建房间',
  room_join: '进入房间',
  game_start: '实际开局',
  game_end: '对局结束',
  endgame_challenge: '残局挑战',
  endgame_practice: '残局练习',
  endgame_pk: '残局 PK',
  mode_switch: '切换模式',
  share: '分享',
  answer_view: '看答案',
  review: '单步分析',
  recognize: '图片识谱',
  rule_change: '换规则',
  add_bot: '添加机器人',
  undo: '悔棋',
  draw_offer: '提和',
  resign: '认输',
};
const UI_MODE: Record<string, string> = { simple: '简易', full: '完整' };

type RangePreset = 'today' | '7d' | '30d' | 'all' | 'custom';

function toDateInput(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function rangeTimestamps(preset: RangePreset, startStr: string, endStr: string): { from?: number; to?: number } {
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

function UserEventsList() {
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
                  {UI_MODE[s.from] ?? '第一次选'} → {UI_MODE[s.to] ?? s.to}（{s.where === 'room' ? '房间内' : '首页'}）：{s.count}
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
function TelegramForm({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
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
    <div class="adm-card adm-pad" style={{ maxWidth: 560 }}>
      <label class="adm-field">
        <span>机器人 Token（从 @BotFather 复制）</span>
        <input
          class="adm-input"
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

function RulesTable({ c, set, onEdit }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void; onEdit: (key: string) => void }) {
  const move = (i: number, j: number) => set((c) => moveItem(c.rules, i, j));
  const add = () => {
    let key: string;
    do key = `custom-${Math.random().toString(36).slice(2, 7)}`;
    while (c.rules.some((r) => r.key === key));
    set((c) =>
      c.rules.push({ key, group: c.ruleGroups[0]?.key ?? '无禁手', name: '新规则', rule: 'freestyle', opening: 'none', method: c.openingMethods[0]?.key ?? 'free', level: 3, desc: '', enabled: false, steps: [], showForbidden: false }),
    );
    onEdit(key);
  };
  const del = (r: SiteRule) => {
    if (c.defaults.ruleKey === r.key) return alert('这是默认规则，先在「完整模式」里换一个默认规则再删。');
    if (!confirm(`删除规则“${r.name}”？保存后生效，可以在修改记录里退回。`)) return;
    set((c) => (c.rules = c.rules.filter((x) => x.key !== r.key)));
  };
  return (
    <div class="adm-card">
      <div class="adm-table-wrap">
        <table class="adm-table">
          <thead>
            <tr>
              <th class="adm-col-order">顺序</th>
              <th>名称</th>
              <th>开局流程</th>
              <th class="adm-col-desc">一句话说明</th>
              <th>图解</th>
              <th>启用</th>
              <th class="adm-col-ops">操作</th>
            </tr>
          </thead>
          <tbody>
            {c.rules.map((r, i) => (
              <tr key={r.key} class={r.enabled ? '' : 'off'} data-sort-row>
                <td class="adm-col-order">
                  <DragHandle index={i} onMove={move} label={r.name} />
                </td>
                <td>
                  <div class="adm-rname">
                    <span class={`adm-tag${r.group === '有禁手' ? ' renju' : ''}`}>{ruleGroupName(c, r.group)}</span>
                    <span class="adm-tag">{c.openingMethods.find((m) => m.key === r.method)?.name ?? r.method}</span>
                    <b>{r.name}</b>
                    {c.defaults.ruleKey === r.key ? <span class="adm-tag def">默认</span> : null}
                  </div>
                </td>
                <td>{OPENINGS.find((o) => o.id === r.opening)?.name ?? r.opening}</td>
                <td class="adm-col-desc adm-muted">{r.desc || '—'}</td>
                <td class="adm-num">{r.steps.length} 步</td>
                <td>
                  <Toggle on={r.enabled} label={`启用 ${r.name}`} onChange={(v) => set((c) => (c.rules[i]!.enabled = v))} />
                </td>
                <td class="adm-col-ops">
                  <button class="adm-btn adm-btn-sm" onClick={() => onEdit(r.key)}>
                    编辑
                  </button>
                  <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => del(r)}>
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="adm-card-foot">
        <button class="adm-btn" onClick={add}>
          ＋ 新增规则
        </button>
        <span class="adm-hint">按住 ≡ 拖动排序。开局流程只能从已有的 7 种里选；新的玩法需要改程序。</span>
      </div>
      <RuleGroupsEditor c={c} set={set} />
      <OpeningMethodsEditor c={c} set={set} />
    </div>
  );
}

/** 规则分类：建房、改规则时先选分类再选规则；可以改名、拖动排序、新增、删除（还有规则的分类不能删） */
function RuleGroupsEditor({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const add = () =>
    set((c) => {
      let n = c.ruleGroups.length + 1;
      while (c.ruleGroups.some((g) => g.key === `分类${n}`)) n++;
      c.ruleGroups.push({ key: `分类${n}`, name: `新分类${n}` });
    });
  return (
    <div class="adm-pad">
      <h2 class="adm-h2">规则分类</h2>
      <div class="adm-groups">
        {c.ruleGroups.map((g, i) => {
          const used = c.rules.filter((r) => r.group === g.key).length;
          return (
            <div key={g.key} class="adm-group-row" data-sort-row>
              <DragHandle index={i} onMove={(a, b) => set((c) => moveItem(c.ruleGroups, a, b))} label={g.name} />
              <input class="adm-input" style={{ maxWidth: '180px' }} maxLength={10} value={g.name} aria-label="分类名" onInput={(e) => set((c) => (c.ruleGroups[i]!.name = (e.target as HTMLInputElement).value))} />
              <span class="adm-hint">{used} 条规则</span>
              <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={used > 0 || c.ruleGroups.length <= 1} title={used ? '先把这一类的规则改到别的分类' : undefined} onClick={() => set((c) => c.ruleGroups.splice(i, 1))}>
                删除
              </button>
            </div>
          );
        })}
      </div>
      <div class="adm-card-foot" style={{ padding: '10px 0 0' }}>
        <button class="adm-btn" onClick={add} disabled={c.ruleGroups.length >= 12}>＋ 添加分类</button>
        <span class="adm-hint">规则属于哪一类在「编辑」里选。</span>
      </div>
    </div>
  );
}

/** 开局方式：建房规则的第二个框。三层规则显示它的名字，两层规则显示规则自己的名称；可以改名、拖动排序、新增、删除（还有规则的不能删） */
function OpeningMethodsEditor({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const add = () =>
    set((c) => {
      let n = c.openingMethods.length + 1;
      while (c.openingMethods.some((m) => m.key === `方式${n}`)) n++;
      c.openingMethods.push({ key: `方式${n}`, name: `新方式${n}`, sub: '' });
    });
  return (
    <div class="adm-pad">
      <h2 class="adm-h2">开局方式</h2>
      <div class="adm-groups">
        {c.openingMethods.map((m, i) => {
          const used = c.rules.filter((r) => r.method === m.key).length;
          return (
            <div key={m.key} class="adm-group-row" data-sort-row>
              <DragHandle index={i} onMove={(a, b) => set((c) => moveItem(c.openingMethods, a, b))} label={m.name} />
              <input class="adm-input" style={{ maxWidth: '180px' }} maxLength={10} value={m.name} aria-label="开局方式名" onInput={(e) => set((c) => (c.openingMethods[i]!.name = (e.target as HTMLInputElement).value))} />
              <input class="adm-input" style={{ maxWidth: '110px' }} maxLength={6} value={m.sub} placeholder="第三个框标签" aria-label="第三个框标签" onInput={(e) => set((c) => (c.openingMethods[i]!.sub = (e.target as HTMLInputElement).value))} />
              <span class="adm-hint">{used} 条规则</span>
              <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={used > 0 || c.openingMethods.length <= 1} title={used ? '先把这一类的规则改到别的开局方式' : undefined} onClick={() => set((c) => c.openingMethods.splice(i, 1))}>
                删除
              </button>
            </div>
          );
        })}
      </div>
      <div class="adm-card-foot" style={{ padding: '10px 0 0' }}>
        <button class="adm-btn" onClick={add} disabled={c.openingMethods.length >= 20}>＋ 添加开局方式</button>
        <span class="adm-hint">规则属于哪个开局方式、两层还是三层，在「编辑」里选。</span>
      </div>
    </div>
  );
}

// ---------- 编辑规则 ----------

function RuleEditor({ rule, groups, methods, isDefault, onChange, onBack }: { rule: SiteRule; groups: RuleGroupItem[]; methods: OpeningMethodItem[]; isDefault: boolean; onChange: (r: SiteRule) => void; onBack: () => void }) {
  const [sel, setSel] = useState(0);
  const [preview, setPreview] = useState(false);
  const steps = rule.steps;
  const cur = steps[Math.min(sel, steps.length - 1)];
  const idx = cur ? Math.min(sel, steps.length - 1) : -1;
  const up = (f: (r: SiteRule) => void) => {
    const r = structuredClone(rule);
    f(r);
    onChange(r);
  };
  const setStep = (f: (s: RuleStep) => void) => up((r) => f(r.steps[idx]!));
  const moveStep = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    up((r) => ([r.steps[i], r.steps[j]] = [r.steps[j]!, r.steps[i]!]));
    setSel(j);
  };
  const addStep = () => {
    up((r) => r.steps.splice(idx + 1, 0, { title: '新步骤', text: '', board: structuredClone(cur?.board ?? {}) }));
    setSel(idx + 1);
  };
  const delStep = (i: number) => {
    if (!confirm(`删除第 ${i + 1} 步“${steps[i]!.title}”？`)) return;
    up((r) => r.steps.splice(i, 1));
    setSel(Math.max(0, i - 1));
  };
  const descLen = [...rule.desc].length;

  return (
    <div class="adm-rule-edit">
      <div class="adm-row-between">
        <button class="adm-btn" onClick={onBack}>
          ← 返回规则列表
        </button>
        <button class={`adm-btn${preview ? ' adm-btn-on' : ''}`} onClick={() => setPreview(!preview)} aria-pressed={preview}>
          {preview ? '关闭预览' : '预览说明页'}
        </button>
      </div>

      <div class={`adm-rule-grid${preview ? ' with-preview' : ''}`}>
        <div class="adm-stack">
          <section class="adm-card adm-pad">
            <h2 class="adm-h2">基本信息</h2>
            <div class="adm-form">
              <Field label="名称">
                <input class="adm-input" value={rule.name} maxLength={20} onInput={(e) => up((r) => (r.name = (e.target as HTMLInputElement).value))} />
              </Field>
              <Field label="分类">
                <Select
                  label="分类"
                  value={rule.group}
                  options={[...groups.map((g) => [g.key, g.name] as [string, string]), ...(groups.some((g) => g.key === rule.group) ? [] : [[rule.group, rule.group] as [string, string]])]}
                  onChange={(v) => up((r) => (r.group = v))}
                />
              </Field>
              <Field label="开局方式" hint="建房第二个框；三层规则时显示它的名字">
                <Select label="开局方式" value={rule.method} options={methods.map((m) => [m.key, m.name] as [string, string])} onChange={(v) => up((r) => (r.method = v))} />
              </Field>
              <Field label="层级" hint="二层：第二个框直接显示本规则的名称；三层：第二个框显示开局方式，第三个框显示本规则的名称。同一分类同一开局方式下有多条规则时都要三层">
                <Select<string> label="层级" value={String(rule.level)} options={[['2', '二层'], ['3', '三层']]} onChange={(v) => up((r) => (r.level = v === '2' ? 2 : 3))} />
              </Field>
              <Field label="底层规则" hint="决定胜负判定和黑棋禁手">
                <Select
                  label="底层规则"
                  value={rule.rule}
                  options={[
                    ['freestyle', '无禁手（freestyle）'],
                    ['renju', '有禁手（renju）'],
                    ['reverse', '反向五子棋（reverse）'],
                    ['six', '连六（six）'],
                  ]}
                  onChange={(v) => up((r) => (r.rule = v))}
                />
              </Field>
              <Field label="开局流程">
                <Select<OpeningId> label="开局流程" value={rule.opening} options={OPENINGS.map((o) => [o.id, o.name])} onChange={(v) => up((r) => (r.opening = v))} />
              </Field>
              <Field label="一句话说明" hint={`${descLen} / 60 字，显示在建房面板规则下面`} wide>
                <input class="adm-input" value={rule.desc} maxLength={60} onInput={(e) => up((r) => (r.desc = (e.target as HTMLInputElement).value))} />
              </Field>
              <Field label="说明页底部显示“黑棋禁手”图" wide>
                <Toggle on={rule.showForbidden} label="显示黑棋禁手图" onChange={(v) => up((r) => (r.showForbidden = v))} />
              </Field>
              <div class="adm-hint wide">
                key：<code>{rule.key}</code>
                {isDefault ? ' · 这是默认规则' : ''}
                {rule.enabled ? '' : ' · 未启用（建房面板里不显示）'}
              </div>
            </div>
          </section>

          <section class="adm-card adm-pad">
            <div class="adm-row-between">
              <h2 class="adm-h2">图解步骤</h2>
              <button class="adm-btn adm-btn-sm" onClick={addStep}>
                ＋ 加一步
              </button>
            </div>
            {steps.length === 0 ? <p class="adm-muted">还没有图解步骤。</p> : null}
            <div class="adm-steps-wrap">
              <ol class="adm-steps">
                {steps.map((s, i) => (
                  <li key={i} class={i === idx ? 'on' : ''}>
                    <button class="adm-step-pick" onClick={() => setSel(i)} aria-current={i === idx ? 'true' : undefined}>
                      <span class="adm-step-n">{i + 1}</span>
                      <span class="adm-step-t">{s.title || '（无标题）'}</span>
                      {s.swap ? <span class="adm-tag swap">⇄</span> : null}
                    </button>
                    <span class="adm-step-ops">
                      <button class="adm-icon" onClick={() => moveStep(i, -1)} disabled={i === 0} aria-label={`第 ${i + 1} 步上移`}>
                        ↑
                      </button>
                      <button class="adm-icon" onClick={() => moveStep(i, 1)} disabled={i === steps.length - 1} aria-label={`第 ${i + 1} 步下移`}>
                        ↓
                      </button>
                      <button class="adm-icon danger" onClick={() => delStep(i)} aria-label={`删除第 ${i + 1} 步`}>
                        ×
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
              {cur ? (
                <div class="adm-step-edit">
                  <Field label={`第 ${idx + 1} 步 · 标题`}>
                    <input class="adm-input" value={cur.title} maxLength={40} onInput={(e) => setStep((s) => (s.title = (e.target as HTMLInputElement).value))} />
                  </Field>
                  <Field label="说明" hint="用 **两个星号** 包起来的字会加粗">
                    <textarea class="adm-input adm-textarea" rows={3} maxLength={500} value={cur.text} onInput={(e) => setStep((s) => (s.text = (e.target as HTMLTextAreaElement).value))} />
                  </Field>
                  <label class="adm-inline">
                    <Toggle on={!!cur.swap} label="这时对方可以交换颜色" onChange={(v) => setStep((s) => (v ? (s.swap = true) : delete s.swap))} />
                    <span>显示“⇄ 这时对方可以交换颜色”</span>
                  </label>
                  <BoardEditor
                    board={cur.board ?? {}}
                    prev={idx > 0 ? steps[idx - 1]!.board : undefined}
                    onChange={(b) => setStep((s) => (s.board = b))}
                  />
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {preview ? (
          <aside class="adm-card adm-pad adm-preview" aria-label="说明页预览">
            <div class="adm-hint">说明页预览（未保存的修改也会显示）</div>
            <div class="adm-preview-body">
              <RuleHelpView rule={rule} />
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

// ---------- 小棋盘编辑器 ----------

type Tool = 'b' | 'w' | 'ghost' | 'zone' | 'cross' | 'erase';
const TOOLS: [Tool, string][] = [
  ['b', '黑子'],
  ['w', '白子'],
  ['ghost', '打点'],
  ['zone', '范围框'],
  ['cross', '禁手叉'],
  ['erase', '橡皮'],
];

/** 去掉空数组，免得存一堆 [] */
function tidy(b: StepBoard): StepBoard {
  const out: StepBoard = {};
  if (b.n && b.n !== 9) out.n = b.n;
  if (b.stones?.length) out.stones = b.stones;
  if (b.ghosts?.length) out.ghosts = b.ghosts;
  if (b.zones?.length) out.zones = [...b.zones].sort((x, y) => x - y);
  if (b.crosses?.length) out.crosses = b.crosses;
  return out;
}

/** 棋子按放的顺序重新编号（只改原来是数字或空的编号，字母保留） */
function renumber(stones: NonNullable<StepBoard['stones']>): NonNullable<StepBoard['stones']> {
  let n = 0;
  return stones.map(([x, y, c, label]) => {
    n += 1;
    return label === undefined || /^\d+$/.test(label) ? [x, y, c, String(n)] : [x, y, c, label];
  });
}

function nextLetter(ghosts: NonNullable<StepBoard['ghosts']>): string {
  for (const ch of 'abcdefghijklmnopqrstuvwxyz') if (!ghosts.some((g) => g[2] === ch)) return ch;
  return '';
}

function BoardEditor({ board, prev, onChange }: { board: StepBoard; prev?: StepBoard; onChange: (b: StepBoard) => void }) {
  const [tool, setTool] = useState<Tool>('b');
  const [letter, setLetter] = useState('');
  const [radius, setRadius] = useState(1);
  const [autoNum, setAutoNum] = useState(true);
  const n = board.n === 7 ? 7 : 9;
  const half = (n - 1) / 2;
  const size = 300;
  const pad = 20;
  const cell = (size - 2 * pad) / (n - 1);
  const px = (v: number) => size / 2 + v * cell;
  const stones = board.stones ?? [];
  const ghosts = board.ghosts ?? [];
  const crosses = board.crosses ?? [];
  const zones = board.zones ?? [];
  const at = <T extends [number, number, ...unknown[]]>(list: T[], x: number, y: number) => list.findIndex((p) => p[0] === x && p[1] === y);
  const suggested = letter || nextLetter(ghosts);

  const click = (x: number, y: number) => {
    const b: StepBoard = structuredClone(board);
    const s = (b.stones ??= []);
    const g = (b.ghosts ??= []);
    const cr = (b.crosses ??= []);
    const rm = () => {
      const i = at(s, x, y);
      if (i >= 0) s.splice(i, 1);
      const j = at(g, x, y);
      if (j >= 0) g.splice(j, 1);
      const k = at(cr, x, y);
      if (k >= 0) cr.splice(k, 1);
      return i >= 0 || j >= 0 || k >= 0;
    };
    if (tool === 'b' || tool === 'w') {
      const i = at(s, x, y);
      if (i >= 0 && s[i]![2] === tool) s.splice(i, 1);
      else {
        rm();
        s.push([x, y, tool]);
      }
      b.stones = autoNum ? renumber(s) : s.map(([x, y, c, l]) => (l === undefined ? [x, y, c] : [x, y, c, l]));
    } else if (tool === 'ghost') {
      if (at(g, x, y) >= 0) g.splice(at(g, x, y), 1);
      else {
        rm();
        g.push(suggested ? [x, y, suggested] : [x, y]);
        if (letter) setLetter('');
      }
      if (autoNum) b.stones = renumber(b.stones!);
    } else if (tool === 'cross') {
      if (at(cr, x, y) >= 0) cr.splice(at(cr, x, y), 1);
      else cr.push([x, y]);
    } else if (tool === 'erase') {
      rm();
      if (autoNum) b.stones = renumber(b.stones!);
    } else return;
    onChange(tidy(b));
  };

  const toggleZone = (r: number) => {
    const z = zones.includes(r) ? zones.filter((v) => v !== r) : [...zones, r];
    onChange(tidy({ ...board, zones: z }));
  };

  const pts = range(-half, half);
  return (
    <div class="adm-board-edit">
      <div class="adm-tools" role="toolbar" aria-label="棋盘工具">
        {TOOLS.map(([t, name]) => (
          <button key={t} class={`adm-tool${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} aria-pressed={tool === t}>
            <ToolIcon t={t} />
            {name}
          </button>
        ))}
      </div>
      <div class="adm-tool-opts">
        {tool === 'b' || tool === 'w' ? (
          <label class="adm-inline">
            <input type="checkbox" checked={autoNum} onChange={(e) => setAutoNum((e.target as HTMLInputElement).checked)} />
            按放的顺序自动编号
          </label>
        ) : null}
        {tool === 'ghost' ? (
          <label class="adm-inline">
            点上写的字母
            <input class="adm-input adm-input-xs" value={letter} placeholder={nextLetter(ghosts) || '无'} maxLength={3} onInput={(e) => setLetter((e.target as HTMLInputElement).value.trim())} />
          </label>
        ) : null}
        {tool === 'zone' ? (
          <span class="adm-inline">
            以天元为中心的范围框（点一下加上 / 去掉）：
            {[1, 2, 3, 4].map((r) => (
              <button key={r} class={`adm-chip${zones.includes(r) ? ' on' : ''}`} onClick={() => toggleZone(r)} onMouseEnter={() => setRadius(r)} aria-pressed={zones.includes(r)}>
                {2 * r + 1}×{2 * r + 1}
              </button>
            ))}
          </span>
        ) : null}
        {tool === 'cross' ? <span class="adm-hint">点一下加红叉，再点一下去掉</span> : null}
        {tool === 'erase' ? <span class="adm-hint">点棋子、打点或红叉把它擦掉</span> : null}
      </div>
      <div class="adm-board-row">
        <svg class="adm-board" viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label="图解小棋盘，点交叉点编辑">
          <rect x="0" y="0" width={size} height={size} rx="10" fill="#E6C08A" />
          {pts.map((v) => (
            <g key={v}>
              <line x1={px(-half)} y1={px(v)} x2={px(half)} y2={px(v)} stroke="#7A5428" stroke-width="1" />
              <line x1={px(v)} y1={px(-half)} x2={px(v)} y2={px(half)} stroke="#7A5428" stroke-width="1" />
            </g>
          ))}
          <circle cx={px(0)} cy={px(0)} r="3" fill="#7A5428" />
          {zones.map((r) => (
            <rect key={r} x={px(-r) - cell * 0.45} y={px(-r) - cell * 0.45} width={2 * r * cell + cell * 0.9} height={2 * r * cell + cell * 0.9} fill="none" stroke="#2F5D4A" stroke-width="2.5" rx="4" />
          ))}
          {tool === 'zone' && !zones.includes(radius) ? (
            <rect x={px(-radius) - cell * 0.45} y={px(-radius) - cell * 0.45} width={2 * radius * cell + cell * 0.9} height={2 * radius * cell + cell * 0.9} fill="none" stroke="#2F5D4A" stroke-width="1.5" stroke-dasharray="4 4" rx="4" opacity="0.6" />
          ) : null}
          {ghosts.map(([x, y, l]) => (
            <g key={`g${x},${y}`}>
              <circle cx={px(x)} cy={px(y)} r={cell * 0.4} fill="rgba(255,255,255,0.35)" stroke="#1C1B19" stroke-width="1.5" stroke-dasharray="3 3" />
              {l ? (
                <text x={px(x)} y={px(y)} text-anchor="middle" dominant-baseline="central" font-size={cell * 0.45} font-weight="700" fill="#1C1B19">
                  {l}
                </text>
              ) : null}
            </g>
          ))}
          {stones.map(([x, y, c, l]) => (
            <g key={`s${x},${y}`}>
              <circle cx={px(x)} cy={px(y)} r={cell * 0.44} fill={c === 'b' ? '#1C1B19' : '#FBF8F1'} stroke="#1C1B19" stroke-width="1.2" />
              {l ? (
                <text x={px(x)} y={px(y)} text-anchor="middle" dominant-baseline="central" font-size={cell * 0.45} font-weight="700" fill={c === 'b' ? '#fff' : '#1C1B19'}>
                  {l}
                </text>
              ) : null}
            </g>
          ))}
          {crosses.map(([x, y]) => (
            <g key={`c${x},${y}`} stroke="#C2272D" stroke-width="3" stroke-linecap="round">
              <line x1={px(x) - cell * 0.28} y1={px(y) - cell * 0.28} x2={px(x) + cell * 0.28} y2={px(y) + cell * 0.28} />
              <line x1={px(x) + cell * 0.28} y1={px(y) - cell * 0.28} x2={px(x) - cell * 0.28} y2={px(y) + cell * 0.28} />
            </g>
          ))}
          {tool !== 'zone'
            ? pts.flatMap((y) =>
                pts.map((x) => (
                  <rect
                    key={`h${x},${y}`}
                    class="adm-hit"
                    x={px(x) - cell / 2}
                    y={px(y) - cell / 2}
                    width={cell}
                    height={cell}
                    onClick={() => click(x, y)}
                    aria-label={`(${x}, ${y})`}
                  />
                )),
              )
            : null}
        </svg>
        <div class="adm-board-side">
          <button class="adm-btn adm-btn-sm" disabled={!prev} onClick={() => prev && onChange(tidy(structuredClone(prev)))}>
            沿用上一步
          </button>
          <button
            class="adm-btn adm-btn-sm"
            onClick={() => {
              if (!stones.length && !ghosts.length && !crosses.length && !zones.length) return;
              if (confirm('清空这一步的棋盘？')) onChange(board.n === 7 ? { n: 7 } : {});
            }}
          >
            清空
          </button>
          <div class="adm-hint">
            {stones.length} 子 · {ghosts.length} 点 · {crosses.length} 叉
          </div>
        </div>
      </div>
    </div>
  );
}

function ToolIcon({ t }: { t: Tool }) {
  if (t === 'b' || t === 'w') return <i class={`adm-ti stone ${t}`} aria-hidden="true" />;
  if (t === 'ghost') return <i class="adm-ti ghost" aria-hidden="true" />;
  if (t === 'zone') return <i class="adm-ti zone" aria-hidden="true" />;
  if (t === 'cross') return <i class="adm-ti cross" aria-hidden="true" />;
  return <i class="adm-ti erase" aria-hidden="true" />;
}


function OpeningLabelsForm({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const [poolInfo, setPoolInfo] = useState<{ counts: BalancedCounts; engineReady: boolean } | null>(null);
  const [generating, setGenerating] = useState<'' | 'freestyle' | 'renju'>('');
  const [moves, setMoves] = useState<3 | 5>(5);
  const [poolMessage, setPoolMessage] = useState('');
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [expandedId, setExpandedId] = useState<string>('');
  const refreshPools = () => void call<{ counts: BalancedCounts; engineReady: boolean }>('GET', '/api/manage/balanced').then((r) => r.ok && setPoolInfo(r.data));
  useEffect(() => { refreshPools(); void loadOpeningBook().then(setBook); }, []);
  const ruleName = (rule: 'freestyle' | 'renju') => (rule === 'freestyle' ? '无禁' : '有禁');
  const generate = async (rule: 'freestyle' | 'renju') => {
    if (generating) return;
    setGenerating(rule); setPoolMessage(`正在用 Rapfi 生成并评分${ruleName(rule)} ${moves} 手开局（最多 25 秒）…`);
    const r = await call<{ accepted: number; attempts?: number; timedOut?: boolean; counts: BalancedCounts; error?: string }>('POST', '/api/manage/balanced/generate', { rule, count: 5, moves });
    setGenerating('');
    if (r.ok) {
      const tip = r.data.timedOut ? '（已达单次超时上限，可再点一次继续生成）' : '';
      const extra = r.data.attempts ? `（尝试 ${r.data.attempts} 次）` : '';
      const err = r.data.error ? ` · ${r.data.error}` : '';
      setPoolMessage(`本次收录 ${r.data.accepted} 条${extra}，${ruleName(rule)} ${moves} 手共 ${r.data.counts[rule][moves]} 条${tip}${err}`);
    } else {
      setPoolMessage(r.data.error ?? '生成失败');
    }
    refreshPools();
  };
  const clearPool = async (rule: 'freestyle' | 'renju') => {
    if (generating) return;
    if (!window.confirm(`确认清空${ruleName(rule)} ${moves} 手的平衡开局？`)) return;
    const r = await call<{ removed: number; error?: string }>('POST', '/api/manage/balanced/clear', { rule, moves });
    setPoolMessage(r.ok ? `已清空 ${r.data.removed} 条${ruleName(rule)} ${moves} 手的开局。` : r.data.error ?? '清空失败');
    refreshPools();
  };
  const standards = c.openingLabels.filter((x) => x.kind === 'standard');
  const customs = c.openingLabels.filter((x) => x.kind === 'custom');
  const standardsAnywhere = standards.length > 0 && standards.every((x) => x.anywhere);
  // 新开局放在自定义开局最上面，不用翻到底找
  const add = () => set((site) => {
    const first = site.openingLabels.findIndex((x) => x.kind === 'custom');
    site.openingLabels.splice(first < 0 ? site.openingLabels.length : first, 0, { id: `custom-${Date.now()}`, kind: 'custom', name: '新开局', intro: '', enabled: true, anywhere: true, pattern: [[0, 0, 'black'], [0, -1, 'white'], [1, -1, 'black']] });
  });
  const update = (id: string, f: (label: OpeningLabel) => void) => set((site) => {
    const label = site.openingLabels.find((x) => x.id === id);
    if (label) f(label);
  });
  const remove = (id: string) => set((site) => (site.openingLabels = site.openingLabels.filter((x) => x.id !== id)));
  return (
    <div class="adm-stack">
      <details class="adm-card adm-pad adm-fold">
        <summary><h2 class="adm-h2">标准开局（{standards.length}）</h2><span class="adm-hint">按前三手的形状识别，旋转、镜像都认</span></summary>
        <div class="adm-form"><Field label="黑 1 不在天元也识别" hint={standardsAnywhere ? '打开：黑 1 下在棋盘任何位置都认（平移也认）' : '关着：黑 1 必须下在天元才认'}><Toggle on={standardsAnywhere} label="黑 1 不在天元也识别" onChange={(v) => set((site) => site.openingLabels.forEach((x) => { if (x.kind !== 'standard') return; if (v) x.anywhere = true; else delete x.anywhere; }))} /></Field></div>
        <p class="adm-hint">对局第 3 手落下时，棋盘中间浮出开局名，之后停在棋盘左下角，点开能看介绍。复盘、复盘推演、历史对局、分享页也显示。</p>
        <p class="adm-hint">「显示知识库」：有禁手对局里，点开角标时在介绍下面显示开局库里的结论：对黑最不利的白 4、每种结论几个；下到第 4 手显示白 4 变例和它的打点，第 5 手显示是第几打、什么结论，角标上也跟着写。胜负不用写进介绍，开局库在「打点和结论」里改。</p>
        {([['direct-', '直指开局', '白 2 贴在黑 1 正上方'], ['indirect-', '斜指开局', '白 2 斜贴在黑 1 右上']] as const).map(([prefix, title, sub]) => (
          <div key={prefix} class="op-group">
            <div class="op-group-head"><b>{title}</b><span class="adm-hint">{sub} · 13 种</span></div>
            {standards.filter((x) => x.id.startsWith(prefix)).map((label) => {
              const bookEntry = book?.openings?.find((o) => o.code === label.id.replace('direct-', 'd').replace('indirect-', 'i') || o.name === label.name);
              const isExp = expandedId === label.id;
              return (
                <div key={label.id} class={`op-row${label.enabled ? '' : ' off'}`}>
                  <OpeningShape pattern={label.pattern} />
                  <div class="op-main">
                    <div class="op-line">
                      <span class="op-code">{label.id.replace('indirect-', 'I').replace('direct-', 'D')}</span>
                      <input class="adm-input op-name" aria-label={`${label.name}名称`} value={label.name} maxLength={30} onInput={(e) => update(label.id, (x) => (x.name = (e.target as HTMLInputElement).value))} />
                      <span class="grow" />
                      {bookEntry?.variants?.length ? (
                        <button type="button" class="adm-btn adm-btn-sm" onClick={() => setExpandedId(isExp ? '' : label.id)}>
                          {isExp ? '收起第4手' : `展开第4手 (${bookEntry.variants.length})`}
                        </button>
                      ) : null}
                      <span class="adm-hint">显示知识库</span>
                      <Toggle on={!!label.book} label={`${label.name}显示知识库`} onChange={(v) => update(label.id, (x) => (v ? (x.book = true) : delete x.book))} />
                      <span class="adm-hint">启用</span>
                      <Toggle on={label.enabled} label={`启用${label.name}`} onChange={(v) => update(label.id, (x) => (x.enabled = v))} />
                    </div>
                    <textarea class="adm-input adm-textarea op-intro" rows={3} aria-label={`${label.name}介绍`} maxLength={500} placeholder="开局介绍（点开角标时显示）" value={label.intro} onInput={(e) => update(label.id, (x) => (x.intro = (e.target as HTMLTextAreaElement).value))} />
                    {isExp && bookEntry?.variants?.length ? (
                      <div class="adm-card adm-pad" style={{ marginTop: '8px', display: 'grid', gap: '8px', background: 'rgba(0,0,0,0.02)' }}>
                        <span class="adm-hint">展开自定义每个第 4 手变例的显示名（留空则用原书名称）</span>
                        {bookEntry.variants.map((v) => (
                          <div key={v.name} class="row" style={{ gap: '8px', alignItems: 'center' }}>
                            <b style={{ minWidth: '58px', fontSize: '13px' }}>{v.name}</b>
                            <span class="adm-hint" style={{ minWidth: '72px' }}>{v.points.length} 个打点</span>
                            <input
                              class="adm-input"
                              style={{ flex: 1, minWidth: '120px' }}
                              placeholder={`显示名称（默认：${v.name}）`}
                              value={label.variantNames?.[v.name] ?? ''}
                              maxLength={24}
                              onInput={(e) => {
                                const val = (e.target as HTMLInputElement).value;
                                update(label.id, (x) => {
                                  const next = { ...(x.variantNames ?? {}) };
                                  if (val) next[v.name] = val;
                                  else delete next[v.name];
                                  if (Object.keys(next).length) x.variantNames = next;
                                  else delete x.variantNames;
                                });
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </details>
      <details class="adm-card adm-pad adm-fold">
        <summary><h2 class="adm-h2">自定义开局（{customs.length}）</h2></summary>
        <div class="adm-row-between"><button class="adm-btn adm-btn-sm" onClick={add}>＋ 新增开局</button></div>
        <p class="adm-hint">中间那颗是黑 1。在小棋盘上按顺序点出白 2、黑 3……最多 8 手，点已有的子可以拿掉。旋转、镜像后的同一形状都会认出来，你只要摆其中一种。</p>
        {customs.length === 0 ? <p class="adm-muted">还没有自定义开局。</p> : null}
        {customs.map((label) => (
          <div key={label.id} class="adm-card adm-pad" style={{ display: 'grid', gridTemplateColumns: '140px minmax(0, 1fr) auto', gap: '16px', alignItems: 'start', marginTop: '12px' }}>
            <PatternEditor pattern={label.pattern} onChange={(pattern) => update(label.id, (x) => (x.pattern = pattern))} />
            <div class="adm-form">
              <Field label="开局名称"><input class="adm-input" value={label.name} maxLength={30} onInput={(e) => update(label.id, (x) => (x.name = (e.target as HTMLInputElement).value))} /></Field>
              <Field label="开局介绍" wide><textarea class="adm-input adm-textarea" rows={6} maxLength={500} value={label.intro} onInput={(e) => update(label.id, (x) => (x.intro = (e.target as HTMLTextAreaElement).value))} /></Field>
              <Field label="启用标注"><Toggle on={label.enabled} label={`启用${label.name}`} onChange={(v) => update(label.id, (x) => (x.enabled = v))} /></Field>
              <Field label="棋盘任意位置都算" hint="关着时黑 1 必须下在天元"><Toggle on={!!label.anywhere} label="任意位置都算" onChange={(v) => update(label.id, (x) => (v ? (x.anywhere = true) : delete x.anywhere))} /></Field>
            </div>
            <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => remove(label.id)}>删除</button>
          </div>
        ))}
      </details>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">平衡开局库</h2>
        <p class="adm-hint">用服务器上的 Rapfi 试下前 3 手或 5 手（全盘 15×15 不限落子范围），按胜率范围筛出平衡局面，给「AI 随机」用。每次生成 5 条（单次最长 25 秒），可多次点击叠加。建房时从对应规则、手数的库里随机抽，执黑方随机；库里没有的那种不出现在建房里。先保存胜率范围，再点生成。</p>
        <div class="adm-form">
          <Field label="黑方估算胜率下限" hint="0–100%，例如 46"><input class="adm-input" type="number" min="0" max="100" step="1" value={Math.round(c.balancedWinrate.min * 100)} onInput={(e) => set((site) => (site.balancedWinrate.min = Number((e.target as HTMLInputElement).value) / 100))} /></Field>
          <Field label="黑方估算胜率上限" hint="需高于下限"><input class="adm-input" type="number" min="1" max="100" step="1" value={Math.round(c.balancedWinrate.max * 100)} onInput={(e) => set((site) => (site.balancedWinrate.max = Number((e.target as HTMLInputElement).value) / 100))} /></Field>
        </div>
        <div class="adm-row-between" style={{ marginTop: '16px', flexWrap: 'wrap', gap: '10px' }}>
          <span class="small">
            无禁：5 手 {poolInfo?.counts.freestyle[5] ?? '…'} 条、3 手 {poolInfo?.counts.freestyle[3] ?? '…'} 条
            　·　有禁：5 手 {poolInfo?.counts.renju[5] ?? '…'} 条、3 手 {poolInfo?.counts.renju[3] ?? '…'} 条
            　·　Rapfi：{poolInfo ? (poolInfo.engineReady ? '可用' : '不可用') : '检查中'}
          </span>
          <span class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <Select<'3' | '5'> label="手数" value={String(moves) as '3' | '5'} options={[['5', '5 手'], ['3', '3 手']]} onChange={(v) => setMoves(Number(v) as 3 | 5)} />
            {(['freestyle', 'renju'] as const).map((rule) => (
              <Fragment key={rule}>
                <button class="adm-btn adm-btn-sm" disabled={!!generating || !poolInfo?.engineReady} onClick={() => void generate(rule)}>{generating === rule ? '生成中…' : `生成${ruleName(rule)} ${moves} 手`}</button>
                <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={!!generating || !poolInfo?.counts[rule][moves]} onClick={() => void clearPool(rule)}>清空{ruleName(rule)} {moves} 手</button>
              </Fragment>
            ))}
          </span>
        </div>
        {poolMessage ? <p class="adm-hint" role="status">{poolMessage}</p> : null}
      </section>
    </div>
  );
}

/** 小棋盘上画出开局棋形（按顺序标号），至少 5×5，大的棋形自动放大范围 */
export function OpeningShape({ pattern, size = 72 }: { pattern: OpeningLabel['pattern']; size?: number }) {
  const r = Math.max(2, ...pattern.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
  // 边上留半格多一点，边线上的子不会被裁掉
  const n = r * 2 + 1, cell = size / (n - 1 + 1.2), pad = cell * 0.6, at = (v: number) => pad + (v + r) * cell;
  return (
    <svg class="op-shape" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`棋形：${pattern.length} 手`}>
      <rect width={size} height={size} rx="6" fill="#e6c08a" />
      {Array.from({ length: n }, (_, i) => <path key={i} d={`M${pad} ${pad + i * cell}H${size - pad}M${pad + i * cell} ${pad}V${size - pad}`} stroke="#9a7444" stroke-width=".7" />)}
      {pattern.map(([x, y, stone], i) => (
        <g key={i}>
          <circle cx={at(x)} cy={at(y)} r={cell * 0.44} fill={stone === 'black' ? '#1c1b19' : '#fff'} stroke="#1c1b19" stroke-width={stone === 'black' ? 0 : 0.8} />
          <text x={at(x)} y={at(y) + cell * 0.17} text-anchor="middle" font-size={cell * 0.48} font-weight="700" fill={stone === 'black' ? '#fff' : '#1c1b19'}>{i + 1}</text>
        </g>
      ))}
    </svg>
  );
}

function PatternEditor({ pattern, onChange }: { pattern: OpeningLabel['pattern']; onChange: (pattern: OpeningLabel['pattern']) => void }) {
  const stones = pattern.slice(1);
  const at = (i: number) => 12 + i * 12;
  const pick = (x: number, y: number) => {
    const dx = x - 4, dy = y - 4;
    if (dx === 0 && dy === 0) return;
    const exists = stones.findIndex((p) => p[0] === dx && p[1] === dy);
    let next = stones.map((p) => [...p] as OpeningLabel['pattern'][number]);
    if (exists >= 0) next.splice(exists, 1);
    else if (next.length < 7) next.push([dx, dy, 'white']);
    // 第一手黑棋在原点，之后按摆放顺序白、黑交替
    next = next.map((p, i) => [p[0], p[1], i % 2 === 0 ? 'white' : 'black']);
    onChange([[0, 0, 'black'], ...next]);
  };
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label="自定义开局棋形" style={{ width: '140px', maxWidth: '100%', background: '#e6c08a', borderRadius: '8px', touchAction: 'manipulation' }} onClick={(e) => {
      const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
      const x = Math.max(0, Math.min(8, Math.round(((e.clientX - box.left) / box.width * 120 - 12) / 12)));
      const y = Math.max(0, Math.min(8, Math.round(((e.clientY - box.top) / box.height * 120 - 12) / 12)));
      pick(x, y);
    }}>
      {Array.from({ length: 9 }, (_, i) => <g key={i}><path d={`M12 ${at(i)}H108 M${at(i)} 12V108`} stroke="#7a5428" stroke-width=".7" /></g>)}
      {pattern.map(([x, y, stone], i) => <g key={`${x}-${y}`}><circle cx={at(x + 4)} cy={at(y + 4)} r="5" fill={stone === 'black' ? '#171614' : '#fff'} stroke="#5b4a35" /><text x={at(x + 4)} y={at(y + 4) + 2.5} text-anchor="middle" font-size="6" fill={stone === 'black' ? '#fff' : '#222'}>{i + 1}</text></g>)}
    </svg>
  );
}

/** 房间布局已升级为可视化拖拽编辑台（/debug/room），此处保留快捷入口避免与旧版 roomBar 混淆 */
// ---------- 文案 ----------

let previewAudio: HTMLAudioElement | null = null;
function preview(file: string): void {
  previewAudio?.pause();
  previewAudio = new Audio(voiceUrl(file));
  void previewAudio.play().catch(() => {});
}

function readDataUrl(f: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });
}

/** 文件名去掉扩展名，当作快捷语原文（批量上传用） */
const baseName = (n: string) => n.replace(/\.[^.]+$/, '').trim();

function PhrasesForm({ c, set, onError, onOut }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void; onError: (t: string) => void; onOut: () => void }) {
  const list = c.chat.phrases;
  const [busy, setBusy] = useState<number | 'bulk' | null>(null);
  const len = (s: string) => [...s].length;

  const upload = async (f: File): Promise<string | null> => {
    if (f.size > VOICE_MAX_BYTES) {
      onError(`“${f.name}”太大了，最多 700 KB（导出成 mp3 一般只有几十 KB）`);
      return null;
    }
    const r = await call<{ voice: string }>('POST', '/api/manage/voice', { data: await readDataUrl(f) });
    if (r.status === 401) {
      onOut();
      return null;
    }
    if (!r.ok) {
      onError(`“${f.name}”：${r.data.error ?? '上传失败'}`);
      return null;
    }
    return r.data.voice;
  };

  const pickOne = async (i: number, f: File | undefined) => {
    if (!f) return;
    setBusy(i);
    const v = await upload(f);
    setBusy(null);
    if (v) {
      set((x) => (x.chat.phrases[i]!.voice = v));
      preview(v);
    }
  };

  // 一次选多个文件：文件名就是快捷语原文，对得上的配上语音，对不上的新加一句
  const pickMany = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('bulk');
    const got: [string, string][] = [];
    for (const f of Array.from(files)) {
      const v = await upload(f);
      if (v) got.push([baseName(f.name), v]);
    }
    setBusy(null);
    if (!got.length) return;
    set((x) => {
      for (const [text, voice] of got) {
        const hit = x.chat.phrases.find((p) => p.text === text);
        if (hit) hit.voice = voice;
        else if (x.chat.phrases.length < MAX_QUICK_PHRASES && text && len(text) <= MAX_QUICK_PHRASE_LEN) x.chat.phrases.push({ text, voice });
      }
    });
  };

  const move = (i: number, j: number) => set((x) => moveItem(x.chat.phrases, i, j));
  const groups = [...new Set([COMMON_PHRASE_GROUP, ...list.map((p) => p.group || COMMON_PHRASE_GROUP)])];

  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">特效总开关</h2>
        <p class="small muted">关掉的全站都没有：道具、表情服务器直接拒绝，其他各项房间里不显示、玩家自己也打不开。保存后马上生效（快捷语语音、弹幕、气泡等对已打开的页面刷新后生效）。</p>
        <div class="adm-form">
          {(Object.keys(FX_SWITCHES) as FxSwitch[]).map((k) => (
            <Field key={k} label={FX_SWITCHES[k]}>
              <Toggle on={c.fx[k]} label={FX_SWITCHES[k]} onChange={(v) => set((x) => (x.fx[k] = v))} />
            </Field>
          ))}
        </div>
      </section>
      <section class="adm-card adm-pad">
        <div class="adm-row-between">
          <h2 class="adm-h2">快捷短语（{list.length} / {MAX_QUICK_PHRASES}）</h2>
          <label class={`adm-btn${busy === 'bulk' ? ' disabled' : ''}`}>
            {busy === 'bulk' ? '上传中…' : '批量上传语音'}
            <input type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a" multiple hidden disabled={busy !== null} onChange={(e) => { const el = e.target as HTMLInputElement; void pickMany(el.files).then(() => (el.value = '')); }} />
          </label>
        </div>
        <div class="adm-form">
          <Field label="语音播放间隔（秒）" hint="同一个人发的语音，间隔这么久才会再放一次；0 表示不限">
            <input class="adm-input" type="number" min={0} max={600} value={c.chat.voiceGapSeconds} onInput={(e) => set((x) => (x.chat.voiceGapSeconds = Math.min(600, Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)))))} />
          </Field>
        </div>
        <p class="adm-hint">批量上传时，文件名就是快捷语原文，比如“不必理会.mp3”：对得上的句子自动配上语音，对不上的新加一句。传完记得点右上角“保存”。</p>
        <div class="adm-phrases">
          {list.map((p, i) => (
            <div class="adm-phrase" key={i} data-sort-row>
              <DragHandle index={i} onMove={move} label={p.text || `第 ${i + 1} 句`} />
              <input
                class="adm-input"
                value={p.text}
                maxLength={MAX_QUICK_PHRASE_LEN}
                placeholder="快捷语"
                onInput={(e) => set((x) => (x.chat.phrases[i]!.text = (e.target as HTMLInputElement).value))}
              />
              <input
                class="adm-input adm-phrase-group"
                list="adm-phrase-groups"
                value={p.group || COMMON_PHRASE_GROUP}
                maxLength={8}
                placeholder="分类"
                aria-label="语音包分类"
                title="语音包分类：“常用”直接展开，其他分类收在二级菜单"
                onInput={(e) => set((x) => {
                  const g = (e.target as HTMLInputElement).value.trim();
                  if (!g || g === COMMON_PHRASE_GROUP) delete x.chat.phrases[i]!.group;
                  else x.chat.phrases[i]!.group = g;
                })}
              />
              <div class="adm-phrase-voice">
                {p.voice ? (
                  <>
                    <button class="adm-btn adm-btn-sm" title="试听" onClick={() => preview(p.voice!)}>▶ 试听</button>
                    <button class="adm-btn adm-btn-sm" title="去掉语音" onClick={() => set((x) => delete x.chat.phrases[i]!.voice)}>去掉语音</button>
                  </>
                ) : (
                  <span class="adm-hint">没有语音</span>
                )}
                <label class={`adm-btn adm-btn-sm${busy === i ? ' disabled' : ''}`}>
                  {busy === i ? '上传中…' : p.voice ? '换语音' : '上传语音'}
                  <input type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a" hidden disabled={busy !== null} onChange={(e) => { const el = e.target as HTMLInputElement; void pickOne(i, el.files?.[0]).then(() => (el.value = '')); }} />
                </label>
              </div>
              <div class="adm-phrase-ops">
                <button class="adm-btn adm-btn-sm adm-btn-danger" aria-label="删除这句" onClick={() => set((x) => x.chat.phrases.splice(i, 1))}>删除</button>
              </div>
            </div>
          ))}
        </div>
        <datalist id="adm-phrase-groups">
          {groups.map((g) => <option key={g} value={g} />)}
        </datalist>
        <div class="adm-card-foot flat">
          <button class="adm-btn" disabled={list.length >= MAX_QUICK_PHRASES} onClick={() => set((x) => x.chat.phrases.push({ text: '' }))}>
            ＋ 加一句
          </button>
          <span class="adm-hint">按住 ≡ 拖动排序。分类填“常用”的在语音包里直接展开，其他分类收在二级菜单里（问候、夸奖、催促…）。每句最多 {MAX_QUICK_PHRASE_LEN} 字；语音支持 mp3、ogg、wav、m4a，最大 700 KB，建议用 mp3。</span>
        </div>
      </section>
    </div>
  );
}

function TextsForm({ c, saved, set, onSaveAgain, busy }: { c: SiteConfig; saved: SiteConfig; set: (f: (c: SiteConfig) => void) => void; onSaveAgain: (c: SiteConfig) => void; busy: boolean }) {
  const t = c.texts;
  const a = t.announcement;
  const len = (s: string) => [...s].length;
  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">首页</h2>
        <div class="adm-form">
          <Field label="首页标语" hint={`${len(t.slogan)} / 60 字，显示在首页标题下面`} wide>
            <input class="adm-input" value={t.slogan} maxLength={60} onInput={(e) => set((x) => (x.texts.slogan = (e.target as HTMLInputElement).value))} />
          </Field>
          <Field label="水印" hint={`${len(t.watermark)} / 40 字`} wide>
            <input class="adm-input" value={t.watermark} maxLength={40} onInput={(e) => set((x) => (x.texts.watermark = (e.target as HTMLInputElement).value))} />
          </Field>
        </div>
      </section>
      <section class="adm-card adm-pad">
        <div class="adm-row-between">
          <h2 class="adm-h2">公告</h2>
          <span class="adm-hint">当前第 {saved.texts.announcement.version} 版</span>
        </div>
        <div class="adm-form">
          <Field label="标题" hint="留空就不弹公告（第一次来的人仍会看到欢迎）" wide>
            <input class="adm-input" value={a.title} maxLength={40} onInput={(e) => set((x) => (x.texts.announcement.title = (e.target as HTMLInputElement).value))} />
          </Field>
          <Field label="正文" hint={`${len(a.body)} / 2000 字，可以换行`} wide>
            <textarea class="adm-input adm-textarea" rows={6} maxLength={2000} value={a.body} onInput={(e) => set((x) => (x.texts.announcement.body = (e.target as HTMLTextAreaElement).value))} />
          </Field>
        </div>
        <div class="adm-card-foot flat">
          <button
            class="adm-btn adm-btn-accent"
            disabled={busy || !a.title.trim()}
            onClick={() => {
              const next = structuredClone(c);
              next.texts.announcement.version = saved.texts.announcement.version + 1;
              onSaveAgain(next);
            }}
          >
            保存并让所有人再看一次
          </button>
          <span class="adm-hint">普通“保存”只改内容，看过的人不会再弹；这个按钮会让所有人下次打开首页时再弹一次。</span>
        </div>
      </section>
    </div>
  );
}

// ---------- 修改记录 ----------

interface LogRow {
  id: number;
  at: number;
  by: string;
  summary: string;
}

function LogList({ tick, dirty, onReverted, onError, onOut }: { tick: number; dirty: boolean; onReverted: (c: SiteConfig) => void; onError: (t: string) => void; onOut: () => void }) {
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

// ---------- 残局题库 ----------

type VcfKind = 'black_five' | 'white_five' | 'white_forbidden';

const VCF_KIND_LABEL: Record<VcfKind, string> = {
  black_five: '黑先VCF',
  white_five: '白先VCF',
  white_forbidden: '白先抓禁',
};

interface VcfBucket {
  key: string;
  source: string;
  kind: VcfKind;
  ply: number;
  count: number;
  level: number;
  challengePct: number;
  defaultLevel: number;
  challenge: number;
  practice: number;
}

interface VcfPoolResponse {
  buckets: VcfBucket[];
  levelLabels: Record<string, string>;
  challengeMaxLevel?: number;
  baseSource?: string;
  uploadCount?: number;
  levelDefs?: VcfLevelDef[];
  maxLevel?: number;
  manifest: { levels: Record<string, { challenge: number; practice: number }>; challengeCount: number; practiceCount: number; hardCount: number };
  baseDropped: { id: string; reason: string }[];
  pkCountOptions: number[];
}

interface VcfLevelDef {
  level: number;
  label: string;
  displayName?: string;
  blackFivePlies: number[];
  whiteFivePlies: number[];
  whiteForbiddenPlies: number[];
  isCatchAll?: boolean;
  answerQuota: number;
  answerEarnEvery: number;
}

const DEFAULT_VCF_DISPLAY_NAMES: Record<number, string> = {
  1: '初出茅庐',
  2: '渐入佳境',
  3: '连珠成线',
  4: '一气呵成',
  5: '长驱直入',
  6: '势如破竹',
  7: '游刃有余',
  8: '运筹帷幄',
  9: '步步为营',
  10: '炉火纯青',
  11: '登峰造极',
  12: '出神入化',
};

type BucketEdit = Record<string, { level: number; challengePct: number }>;

function parsePlyText(text: string): number[] {
  const nums = text
    .split(/[\s,，、]+/)
    .map((s) => Math.round(Number(s.trim())))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 99);
  return [...new Set(nums)].sort((a, b) => a - b);
}

function buildFallbackLevelDefs(labels: Record<string, string>): VcfLevelDef[] {
  const out: VcfLevelDef[] = [];
  for (let l = 1; l <= 11; l++) {
    out.push({
      level: l,
      label: labels[String(l)] ?? `${l} 级`,
      displayName: DEFAULT_VCF_DISPLAY_NAMES[l] ?? `第${l}级`,
      blackFivePlies: [2 * l + 1],
      whiteFivePlies: [2 * l + 1],
      whiteForbiddenPlies: [2 * l - 1],
      answerQuota: l <= 3 ? 5 : l <= 6 ? 3 : 2,
      answerEarnEvery: 3,
    });
  }
  out.push({
    level: 12,
    label: labels['12'] ?? '25手以上合集',
    displayName: DEFAULT_VCF_DISPLAY_NAMES[12]!,
    blackFivePlies: [],
    whiteFivePlies: [],
    whiteForbiddenPlies: [],
    isCatchAll: true,
    answerQuota: 0,
    answerEarnEvery: 0,
  });
  return out;
}

/** 拆成小块发，单次请求不超过服务器的大小限制 */
const UPLOAD_CHUNK = 150;
/** 困难模式每道要检测约 0.3 秒 */
const HARD_CHUNK = 10;

interface UploadCheck {
  id: string;
  status: 'ok' | 'dup' | 'bad';
  reason?: string;
  key?: string;
  source?: string;
  kind?: VcfKind;
  ply?: number;
  bucket?: string;
  defaultLevel?: number;
  side?: 'black' | 'white';
  /** 普通题库里已有，会移到困难模式 */
  move?: boolean;
}

interface UploadState {
  /** 整份放进困难模式 */
  hard: boolean;
  fileName: string;
  items: Record<string, unknown>[];
  results: UploadCheck[];
  /** 组 → 是否加入、等级 */
  pick: Record<string, { on: boolean; level: number }>;
}

/** 只留判题要用的字段，文件里其他统计不发给服务器 */
function compactEntry(raw: unknown): Record<string, unknown> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { id: r.id ?? r.rawId, solved: r.solved, side: r.side, black: r.black, white: r.white, line: r.line, source: r.source };
}

function VcfPoolManager({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [stats, setStats] = useState<VcfPoolResponse | null>(null);
  const [edit, setEdit] = useState<BucketEdit>({});
  const [levelDefs, setLevelDefs] = useState<VcfLevelDef[]>([]);
  const [challengeMaxLevel, setChallengeMaxLevel] = useState<number>(6);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const [openSources, setOpenSources] = useState<Set<string>>(() => new Set());
  const [openKinds, setOpenKinds] = useState<Set<string>>(() => new Set());
  const [pkCounts, setPkCounts] = useState<number[]>([3, 5, 10]);
  const [pkInput, setPkInput] = useState('');
  const [busy, setBusy] = useState<'save' | 'shuffle' | 'levels' | 'pk' | 'check' | 'add' | 'clear' | null>(null);
  const [progress, setProgress] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [toHard, setToHard] = useState(false);
  const [uploadErr, setUploadErr] = useState('');
  const [showDropped, setShowDropped] = useState(false);

  const take = (data: VcfPoolResponse) => {
    setStats(data);
    setEdit(Object.fromEntries(data.buckets.map((b) => [b.key, { level: b.level, challengePct: b.challengePct }])));
    const defs = Array.isArray(data.levelDefs) && data.levelDefs.length > 0 ? data.levelDefs : buildFallbackLevelDefs(data.levelLabels);
    setLevelDefs(defs.map((d) => ({ ...d, blackFivePlies: [...d.blackFivePlies], whiteFivePlies: [...d.whiteFivePlies], whiteForbiddenPlies: [...d.whiteForbiddenPlies] })));
    setChallengeMaxLevel(Math.max(1, Math.min(defs.length, data.challengeMaxLevel ?? 6)));
    if (Array.isArray(data.pkCountOptions) && data.pkCountOptions.length > 0) setPkCounts(data.pkCountOptions);
  };

  const load = async () => {
    setErrMsg('');
    const r = await call<VcfPoolResponse>('GET', '/api/manage/vcf');
    if (r.status === 401) return onOut();
    if (!r.ok) {
      const msg = r.data.error ?? '读取题库失败';
      setErrMsg(msg);
      return onError(msg);
    }
    take(r.data);
  };

  useEffect(() => {
    void load();
  }, []);

  /** 按当前编辑算每级练习 / 挑战题数（和服务端同一算法） */
  const preview = useMemo(() => {
    const out: Record<number, { practice: number; challenge: number }> = {};
    for (const d of levelDefs) out[d.level] = { practice: 0, challenge: 0 };
    const maxCh = challengeMaxLevel;
    for (const b of stats?.buckets ?? []) {
      const e = edit[b.key] ?? b;
      if (e.level < 1) continue;
      const slot = out[e.level];
      if (!slot) continue;
      const c = e.level > maxCh ? 0 : Math.round((b.count * e.challengePct) / 100);
      slot.challenge += c;
      slot.practice += b.count - c;
    }
    return out;
  }, [stats, edit, levelDefs, challengeMaxLevel]);

  const savedDefs = stats?.levelDefs ?? (stats ? buildFallbackLevelDefs(stats.levelLabels) : []);
  const levelsDirty = !!stats && JSON.stringify(levelDefs) !== JSON.stringify(savedDefs);
  const bucketsDirty = !!stats && stats.buckets.some((b) => edit[b.key]?.level !== b.level || edit[b.key]?.challengePct !== b.challengePct);
  const maxChDirty = !!stats && challengeMaxLevel !== (stats.challengeMaxLevel ?? 6);
  const dirty = bucketsDirty || levelsDirty || maxChDirty;

  const setBucket = (key: string, patch: Partial<{ level: number; challengePct: number }>) =>
    setEdit((prev) => ({ ...prev, [key]: { ...prev[key]!, ...patch } }));

  const patchLevelDef = (idx: number, patch: Partial<VcfLevelDef>) =>
    setLevelDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));

  const renumberDefs = (list: VcfLevelDef[]): VcfLevelDef[] =>
    list.map((d, i) => {
      const isLast = i === list.length - 1;
      return {
        ...d,
        level: i + 1,
        isCatchAll: isLast ? true : undefined,
        blackFivePlies: isLast ? [] : d.blackFivePlies,
        whiteFivePlies: isLast ? [] : d.whiteFivePlies,
        whiteForbiddenPlies: isLast ? [] : d.whiteForbiddenPlies,
      };
    });

  const insertLevelBefore = (idx: number) => {
    if (levelDefs.length >= 99) return;
    const nextNum = idx + 1;
    const fivePly = 2 * nextNum + 1;
    const forbidPly = Math.max(1, 2 * nextNum - 1);
    const isBeforeCatchAll = idx === levelDefs.length - 1;
    const fresh: VcfLevelDef = {
      level: nextNum,
      label: isBeforeCatchAll ? `连五 ${fivePly} 手 · 抓禁 ${forbidPly} 手` : `新等级 ${nextNum}`,
      displayName: DEFAULT_VCF_DISPLAY_NAMES[nextNum] ?? `第${nextNum}级`,
      blackFivePlies: isBeforeCatchAll ? [fivePly] : [],
      whiteFivePlies: isBeforeCatchAll ? [fivePly] : [],
      whiteForbiddenPlies: isBeforeCatchAll ? [forbidPly] : [],
      answerQuota: 2,
      answerEarnEvery: 3,
    };
    const next = [...levelDefs.slice(0, idx), fresh, ...levelDefs.slice(idx)];
    setLevelDefs(renumberDefs(next));
  };

  const removeLevelAt = (idx: number) => {
    if (levelDefs.length <= 2 || idx === levelDefs.length - 1) return;
    const next = levelDefs.filter((_, i) => i !== idx);
    setLevelDefs(renumberDefs(next));
  };

  const submit = async (reshuffle: boolean, rematchLevels = false) => {
    if (busy || !stats) return;
    setBusy(reshuffle ? 'shuffle' : rematchLevels ? 'levels' : 'save');
    const r = await call<VcfPoolResponse>('POST', '/api/manage/vcf/apply', {
      buckets: edit,
      reshuffle,
      challengeMaxLevel: Math.max(1, Math.min(levelDefs.length, challengeMaxLevel)),
      ...(levelsDirty || rematchLevels ? { levelDefs, rematchLevels: rematchLevels || levelsDirty } : {}),
    });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '保存失败');
    take(r.data);
    const tip = rematchLevels || levelsDirty ? '已保存等级并重新匹配所有分组' : reshuffle ? '已重新随机分配' : '已保存';
    onOk(`${tip}：练习 ${r.data.manifest.practiceCount} 题，挑战 ${r.data.manifest.challengeCount} 题，玩家刷新后生效`);
  };

  const clearUploads = async (target: { source?: string; bucketKey?: string; hard?: true }, label: string) => {
    if (busy || !stats) return;
    if (!window.confirm(target.hard ? '确定要清空困难模式吗？\n直接传进困难模式的题会删掉，从普通题库移来的放回原来的等级。' : `确定要清理「${label}」吗？\n只会删除手动上传的题，不会影响内置基础题库（${stats.baseSource ?? '五子棋冒险'}）。`)) return;
    setBusy('clear');
    const r = await call<VcfPoolResponse & { removed: number; remaining: number }>('POST', '/api/manage/vcf/upload/clear', target);
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '清理失败');
    take(r.data);
    onOk(`已清理 ${r.data.removed} 道上传题，剩余上传题 ${r.data.remaining} 道`);
  };

  const addPkCount = () => {
    const n = Number(pkInput.trim());
    if (!Number.isInteger(n) || n < 1 || n > 50 || pkCounts.includes(n) || pkCounts.length >= 8) return;
    setPkCounts([...pkCounts, n].sort((a, b) => a - b));
    setPkInput('');
  };

  const savePkCounts = async () => {
    if (busy) return;
    setBusy('pk');
    const r = await call<{ pkCountOptions: number[] }>('POST', '/api/manage/vcf/pk-counts', { options: pkCounts });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '保存 PK 题数选项失败');
    setPkCounts(r.data.pkCountOptions);
    onOk(`已保存 PK 题数选项：${r.data.pkCountOptions.map((n) => `${n}题`).join(' / ')}`);
  };

  const pickFile = async (f: File | undefined) => {
    if (!f || busy) return;
    setUpload(null);
    setUploadErr('');
    let items: Record<string, unknown>[];
    try {
      const data = JSON.parse(await f.text()) as unknown;
      const list = Array.isArray(data) ? data : (data as { problems?: unknown }).problems;
      if (!Array.isArray(list) || list.length === 0) {
        const msg = '文件里没找到题目（要有 problems 列表）';
        setUploadErr(msg);
        return onError(msg);
      }
      items = list.map(compactEntry);
    } catch {
      const msg = '文件不是有效的 JSON';
      setUploadErr(msg);
      return onError(msg);
    }
    const fileName = f.name.replace(/\.json$/i, '');
    setBusy('check');
    const results: UploadCheck[] = [];
    const size = toHard ? HARD_CHUNK : UPLOAD_CHUNK;
    for (let i = 0; i < items.length; i += size) {
      setProgress(`${toHard ? '检测难度' : '校验中'} ${i} / ${items.length}`);
      const r = await call<{ results: UploadCheck[] }>('POST', '/api/manage/vcf/upload/check', { fileName, items: items.slice(i, i + size), hard: toHard });
      if (r.status === 401) {
        setBusy(null);
        return onOut();
      }
      if (!r.ok) {
        const msg = r.data.error ?? `校验失败（HTTP ${r.status}）`;
        setBusy(null);
        setProgress('');
        setUploadErr(msg);
        return onError(msg);
      }
      results.push(...r.data.results);
    }
    // 文件里同一局面出现多次，只留第一次
    const seen = new Set<string>();
    for (const x of results) {
      if (x.status !== 'ok' || !x.key) continue;
      if (seen.has(x.key)) Object.assign(x, { status: 'dup', reason: '文件里重复' });
      else seen.add(x.key);
    }
    const pick: UploadState['pick'] = {};
    for (const x of results) if (x.status === 'ok' && x.bucket && !pick[x.bucket]) pick[x.bucket] = { on: (x.defaultLevel ?? 0) > 0, level: x.defaultLevel ?? 0 };
    setBusy(null);
    setProgress('');
    setUpload({ hard: toHard, fileName, items, results, pick });
  };

  const addHardUpload = async () => {
    if (!upload || busy) return;
    setUploadErr('');
    const send = upload.items.filter((_, i) => upload.results[i]!.status === 'ok');
    setBusy('add');
    const sum = { added: 0, moved: 0, skipped: 0 };
    let err = '';
    for (let i = 0; i < send.length && !err; i += HARD_CHUNK) {
      setProgress(`加入中 ${i} / ${send.length}`);
      const r = await call<{ added: number; moved: number; skipped: number }>('POST', '/api/manage/vcf/upload/add', { fileName: upload.fileName, items: send.slice(i, i + HARD_CHUNK), hard: true });
      if (r.status === 401) {
        setBusy(null);
        return onOut();
      }
      if (!r.ok) err = r.data.error ?? `加入失败（HTTP ${r.status}）`;
      else {
        sum.added += r.data.added;
        sum.moved += r.data.moved;
        sum.skipped += r.data.skipped;
      }
    }
    setBusy(null);
    setProgress('');
    const tip = `困难模式新加 ${sum.added} 题，从普通题库移来 ${sum.moved} 题${sum.skipped ? `，跳过 ${sum.skipped} 题` : ''}`;
    if (err) {
      setUploadErr(`${err}（${tip}）`);
      return onError(err);
    }
    setUpload(null);
    await load();
    onOk(tip);
  };

  const addUpload = async () => {
    if (!upload || busy) return;
    setUploadErr('');
    const levels: Record<string, number> = {};
    for (const [k, v] of Object.entries(upload.pick)) if (v.on && v.level > 0) levels[k] = v.level;
    const send: { item: Record<string, unknown>; bucket: string }[] = [];
    for (let i = 0; i < upload.items.length; i++) {
      const x = upload.results[i]!;
      if (x.status === 'ok' && x.bucket && levels[x.bucket] !== undefined) {
        send.push({ item: upload.items[i]!, bucket: x.bucket });
      }
    }
    if (send.length === 0) {
      const msg = '没有选中要加入的题';
      setUploadErr(msg);
      return onError(msg);
    }
    setBusy('add');
    let added = 0;
    let skipped = 0;
    for (let i = 0; i < send.length; i += UPLOAD_CHUNK) {
      const chunk = send.slice(i, i + UPLOAD_CHUNK);
      const chunkLevels: Record<string, number> = {};
      for (const row of chunk) chunkLevels[row.bucket] = levels[row.bucket]!;
      const flush = i + UPLOAD_CHUNK >= send.length;
      setProgress(`加入中 ${i} / ${send.length}`);
      const r = await call<{ added: number; skipped: number }>('POST', '/api/manage/vcf/upload/add', {
        fileName: upload.fileName,
        items: chunk.map((row) => row.item),
        levels: chunkLevels,
        flush,
      });
      if (r.status === 401) {
        setBusy(null);
        return onOut();
      }
      if (!r.ok) {
        const msg = r.data.error ?? `加入失败（HTTP ${r.status}，已加入 ${added} 题）`;
        setBusy(null);
        setProgress('');
        setUploadErr(msg);
        return onError(msg);
      }
      added += r.data.added;
      skipped += r.data.skipped;
    }
    setBusy(null);
    setProgress('');
    setUpload(null);
    await load();
    const tip = skipped > 0
      ? `已加入 ${added} 道题到练习（跳过 ${skipped} 道重复或等级不符的题），可在上面的分组里再调等级和挑战占比`
      : `已加入 ${added} 道题到练习，可在上面的分组里再调等级和挑战占比`;
    if (added === 0 && skipped > 0) setUploadErr(tip);
    onOk(tip);
  };

  if (errMsg && !stats) {
    return (
      <div class="adm-card adm-pad">
        <p class="adm-err">{errMsg}</p>
        <button class="adm-btn" style={{ marginTop: '10px' }} onClick={() => void load()}>重试</button>
      </div>
    );
  }
  if (!stats) return <p class="adm-muted">加载题库统计中…</p>;

  const levelOpts: [number, string][] = [
    [0, '不用'],
    ...levelDefs.map((d): [number, string] => [d.level, d.isCatchAll ? '最高级（兜底）' : `${d.level} 级`]),
  ];
  const sources = [...new Set(stats.buckets.map((b) => b.source))];
  const pkInputNum = Number(pkInput.trim());
  const pkCanAdd = pkInput.trim() !== '' && Number.isInteger(pkInputNum) && pkInputNum >= 1 && pkInputNum <= 50 && !pkCounts.includes(pkInputNum) && pkCounts.length < 8;
  const totalP = Object.values(preview).reduce((n, x) => n + x.practice, 0);
  const totalC = Object.values(preview).reduce((n, x) => n + x.challenge, 0);

  const upOk = upload ? upload.results.filter((x) => x.status === 'ok') : [];
  const upDup = upload ? upload.results.filter((x) => x.status === 'dup') : [];
  const upBad = upload ? upload.results.filter((x) => x.status === 'bad') : [];
  const upGroups = upload
    ? Object.keys(upload.pick).map((k) => {
        const first = upOk.find((x) => x.bucket === k)!;
        return { key: k, source: first.source!, kind: first.kind!, ply: first.ply!, count: upOk.filter((x) => x.bucket === k).length };
      })
    : [];

  const toggleSource = (src: string) =>
    setOpenSources((prev) => {
      const next = new Set(prev);
      if (next.has(src)) next.delete(src);
      else next.add(src);
      return next;
    });

  const toggleKind = (key: string) =>
    setOpenKinds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div class="adm-stack">
      <BaseFileCard
        note={`基础题库在服务器上，不在代码仓库里。整份换用求解器出的结果文件（有 problems 列表）。现在收了 ${stats.buckets.filter((b) => b.source === stats.baseSource).reduce((n, b) => n + b.count, 0)} 题。`}
        path="/api/manage/vcf/base"
        onDone={() => void load()}
        onOk={onOk}
        onError={onError}
        onOut={onOut}
      />
      <section class="adm-card adm-pad">
        <div class="adm-row-between" style={{ gap: '10px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div>
            <h2 class="adm-h2">题库总览</h2>
            <p class="adm-hint">练习 {totalP} 题 · 挑战 {totalC} 题 · 困难模式 {stats.manifest.hardCount} 题（两边不重复，挑战和 PK 默认用 1–{stats.challengeMaxLevel ?? 6} 级，后台可配）{dirty ? ' · 有改动还没保存' : ''}</p>
          </div>
          <div class="adm-row" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {(stats.uploadCount ?? 0) > 0 ? (
              <button class="adm-btn" disabled={busy !== null} onClick={() => void clearUploads({}, `全部上传题（${stats.uploadCount} 题）`)}>
                {busy === 'clear' ? '清理中…' : `清空上传题（${stats.uploadCount}）`}
              </button>
            ) : null}
            {stats.manifest.hardCount > 0 ? (
              <button class="adm-btn" disabled={busy !== null} onClick={() => void clearUploads({ hard: true }, '困难模式')}>
                清空困难模式（{stats.manifest.hardCount}）
              </button>
            ) : null}
            <label class="adm-row" style={{ gap: '6px', alignItems: 'center', fontSize: '13px', whiteSpace: 'nowrap' }}>
              <span>限时挑战开放到</span>
              <Select
                label="限时挑战最高等级"
                value={challengeMaxLevel}
                options={levelDefs.map((d): [number, string] => [d.level, d.isCatchAll ? '最高级' : `${d.level} 级`])}
                onChange={(v) => setChallengeMaxLevel(v)}
              />
            </label>
            <button
              class="adm-btn"
              type="button"
              onClick={() => {
                setLevelsOpen(true);
                insertLevelBefore(Math.max(0, levelDefs.length - 1));
              }}
            >
              + 新增等级
            </button>
            <button class="adm-btn" type="button" onClick={() => setLevelsOpen((v) => !v)}>
              {levelsOpen ? '收起等级规则' : '自定义开放等级'}
            </button>
            <button class="adm-btn" disabled={busy !== null} onClick={() => void submit(true)}>
              {busy === 'shuffle' ? '重抽中…' : '随机重抽并保存'}
            </button>
            <button class="adm-btn adm-btn-primary" disabled={busy !== null || !dirty} onClick={() => void submit(false)}>
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
        <div class="adm-table-wrap" style={{ marginTop: '12px' }}>
          <table class="adm-table">
            <thead>
              <tr><th>等级</th><th>前台名称</th><th>难度</th><th>练习</th><th>挑战</th><th>看答案</th><th>答对+1</th></tr>
            </thead>
            <tbody>
              {levelDefs.map((d, idx) => (
                <tr key={d.level}>
                  <td style={{ whiteSpace: 'nowrap' }}>{d.isCatchAll ? '最高级（兜底）' : `${d.level} 级`}</td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      style={{ width: '108px' }}
                      placeholder="成语/名称"
                      value={d.displayName ?? DEFAULT_VCF_DISPLAY_NAMES[d.level] ?? ''}
                      onInput={(ev) => patchLevelDef(idx, { displayName: (ev.target as HTMLInputElement).value })}
                    />
                  </td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      style={{ minWidth: '175px' }}
                      value={d.label}
                      onInput={(ev) => patchLevelDef(idx, { label: (ev.target as HTMLInputElement).value })}
                    />
                  </td>
                  <td>{preview[d.level]?.practice ?? 0}</td>
                  <td>{d.level > (stats.challengeMaxLevel ?? 6) ? '—' : (preview[d.level]?.challenge ?? 0)}</td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      type="number"
                      min={0}
                      max={99}
                      style={{ width: '64px' }}
                      value={d.answerQuota}
                      onInput={(ev) => {
                        const n = Math.floor(Number((ev.target as HTMLInputElement).value));
                        patchLevelDef(idx, { answerQuota: Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0 });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      type="number"
                      min={0}
                      max={99}
                      style={{ width: '64px' }}
                      value={d.answerEarnEvery}
                      onInput={(ev) => {
                        const n = Math.floor(Number((ev.target as HTMLInputElement).value));
                        patchLevelDef(idx, { answerEarnEvery: Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0 });
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {levelsOpen ? (
          <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--line, #e5e0d6)' }}>
            <div class="adm-row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
              <p class="adm-hint">
                可编辑各等级前台名称、难度说明与手数规则（逗号分隔），在任意位置插入新等级；末尾永远保留「最高级（兜底）」自动收录前面未包含的题。保存后自动重新匹配所有来源分组。
              </p>
              <div class="adm-row" style={{ gap: '6px' }}>
                <button type="button" class="adm-btn adm-btn-sm" onClick={() => insertLevelBefore(Math.max(0, levelDefs.length - 1))}>
                  + 兜底前插入新等级
                </button>
                <button type="button" class="adm-btn adm-btn-sm adm-btn-primary" disabled={busy !== null} onClick={() => void submit(false, true)}>
                  {busy === 'levels' ? '重匹配中…' : '保存并重匹配所有分组'}
                </button>
              </div>
            </div>
            <div class="adm-table-wrap" style={{ marginTop: '8px' }}>
              <table class="adm-table">
                <thead>
                  <tr><th>等级</th><th>前台名称</th><th>难度说明</th><th>黑先VCF手数</th><th>白先VCF手数</th><th>白先抓禁手数</th><th>操作</th></tr>
                </thead>
                <tbody>
                  {levelDefs.map((d, idx) => (
                    <tr key={`def-${idx}`}>
                      <td style={{ whiteSpace: 'nowrap' }}>{d.isCatchAll ? '最高级（兜底）' : `${d.level} 级`}</td>
                      <td>
                        <input
                          class="adm-input adm-input-xs"
                          style={{ width: '108px' }}
                          placeholder="成语/名称"
                          value={d.displayName ?? DEFAULT_VCF_DISPLAY_NAMES[d.level] ?? ''}
                          onInput={(ev) => patchLevelDef(idx, { displayName: (ev.target as HTMLInputElement).value })}
                        />
                      </td>
                      <td>
                        <input class="adm-input adm-input-xs" style={{ minWidth: '150px' }} value={d.label} onInput={(ev) => patchLevelDef(idx, { label: (ev.target as HTMLInputElement).value })} />
                      </td>
                      <td>
                        {d.isCatchAll ? '其余全部' : (
                          <input
                            class="adm-input adm-input-xs"
                            style={{ width: '96px' }}
                            value={d.blackFivePlies.join(',')}
                            onChange={(ev) => patchLevelDef(idx, { blackFivePlies: parsePlyText((ev.target as HTMLInputElement).value) })}
                          />
                        )}
                      </td>
                      <td>
                        {d.isCatchAll ? '其余全部' : (
                          <input
                            class="adm-input adm-input-xs"
                            style={{ width: '96px' }}
                            value={d.whiteFivePlies.join(',')}
                            onChange={(ev) => patchLevelDef(idx, { whiteFivePlies: parsePlyText((ev.target as HTMLInputElement).value) })}
                          />
                        )}
                      </td>
                      <td>
                        {d.isCatchAll ? '其余全部' : (
                          <input
                            class="adm-input adm-input-xs"
                            style={{ width: '96px' }}
                            value={d.whiteForbiddenPlies.join(',')}
                            onChange={(ev) => patchLevelDef(idx, { whiteForbiddenPlies: parsePlyText((ev.target as HTMLInputElement).value) })}
                          />
                        )}
                      </td>
                      <td>
                        <div class="adm-row" style={{ gap: '4px' }}>
                          <button type="button" class="adm-btn adm-btn-sm" onClick={() => insertLevelBefore(idx)}>↑插入</button>
                          {!d.isCatchAll && levelDefs.length > 2 ? (
                            <button type="button" class="adm-btn adm-btn-sm" onClick={() => removeLevelAt(idx)}>删除</button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {stats.baseDropped.length > 0 ? (
          <p class="adm-hint" style={{ marginTop: '8px' }}>
            五子棋冒险结果文件里有 {stats.baseDropped.length} 道题按游戏判题走不通或重复，没有收进来。
            <button type="button" class="adm-btn adm-btn-sm" style={{ marginLeft: '6px' }} onClick={() => setShowDropped(!showDropped)}>{showDropped ? '收起' : '看是哪些'}</button>
          </p>
        ) : null}
        {showDropped ? (
          <ul class="adm-hint" style={{ margin: '6px 0 0 18px' }}>
            {stats.baseDropped.map((d) => <li key={d.id}>{d.id}：{d.reason}</li>)}
          </ul>
        ) : null}
      </section>

      {sources.map((src) => {
        const isBase = src === (stats.baseSource ?? '五子棋冒险');
        const srcBuckets = stats.buckets.filter((b) => b.source === src);
        const srcTotal = srcBuckets.reduce((n, b) => n + b.count, 0);
        const srcOpen = openSources.has(src);
        const kindsInSrc = (['black_five', 'white_five', 'white_forbidden'] as VcfKind[]).filter((k) => srcBuckets.some((b) => b.kind === k));
        return (
          <section class="adm-card adm-pad" key={src}>
            <div class="adm-row-between" style={{ gap: '8px', cursor: 'pointer' }} onClick={() => toggleSource(src)}>
              <div class="adm-row" style={{ gap: '8px', alignItems: 'center' }}>
                <span style={{ display: 'inline-block', width: '16px', fontWeight: 700 }}>{srcOpen ? '▾' : '▸'}</span>
                <h2 class="adm-h2" style={{ margin: 0 }}>{src}</h2>
                <span class="adm-hint">{srcTotal} 题</span>
              </div>
              {!isBase ? (
                <button
                  type="button"
                  class="adm-btn adm-btn-sm"
                  disabled={busy !== null}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    void clearUploads({ source: src }, `来源「${src}」`);
                  }}
                >
                  {busy === 'clear' ? '清理中…' : '删除此来源'}
                </button>
              ) : null}
            </div>
            {srcOpen ? (
              <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <p class="adm-hint">每组题选放进哪一级、多少比例进挑战，其余进练习；「不用」就不出现在玩家端。挑战默认只取 1–{stats.challengeMaxLevel ?? 6} 级。</p>
                {kindsInSrc.map((kind) => {
                  const kindKey = `${src}|${kind}`;
                  const kindBuckets = srcBuckets.filter((b) => b.kind === kind);
                  const kindTotal = kindBuckets.reduce((n, b) => n + b.count, 0);
                  const kindOpen = openKinds.has(kindKey);
                  return (
                    <div key={kindKey} style={{ border: '1px solid var(--line, #e5e0d6)', borderRadius: '8px', padding: '8px 10px' }}>
                      <div class="adm-row" style={{ gap: '8px', cursor: 'pointer', alignItems: 'center' }} onClick={() => toggleKind(kindKey)}>
                        <span style={{ display: 'inline-block', width: '14px', fontWeight: 700 }}>{kindOpen ? '▾' : '▸'}</span>
                        <strong>{VCF_KIND_LABEL[kind]}</strong>
                        <span class="adm-hint">{kindTotal} 题 · {kindBuckets.length} 个手数档</span>
                      </div>
                      {kindOpen ? (
                        <div class="adm-table-wrap" style={{ marginTop: '8px' }}>
                          <table class="adm-table">
                            <thead>
                              <tr><th>手数</th><th>题数</th><th>所属等级</th><th>挑战占比</th><th>练 / 挑</th></tr>
                            </thead>
                            <tbody>
                              {kindBuckets.map((b) => {
                                const e = edit[b.key] ?? b;
                                const maxCh = stats.challengeMaxLevel ?? 6;
                                const c = e.level < 1 || e.level > maxCh ? 0 : Math.round((b.count * e.challengePct) / 100);
                                return (
                                  <tr key={b.key} class={e.level < 1 ? 'off' : ''}>
                                    <td>{b.ply} 手</td>
                                    <td>{b.count}</td>
                                    <td>
                                      <Select label="等级" value={e.level} options={levelOpts.map(([v, t]): [number, string] => [v, v === b.defaultLevel ? `${t}（默认）` : t])} onChange={(v) => setBucket(b.key, { level: v })} />
                                    </td>
                                    <td>
                                      <input
                                        class="adm-input adm-input-xs"
                                        type="number"
                                        min={0}
                                        max={100}
                                        style={{ width: '72px' }}
                                        disabled={e.level < 1 || e.level > maxCh}
                                        value={e.challengePct}
                                        onInput={(ev) => {
                                          const n = Math.round(Number((ev.target as HTMLInputElement).value));
                                          setBucket(b.key, { challengePct: Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0 });
                                        }}
                                      />{' '}%
                                    </td>
                                    <td>{e.level < 1 ? '—' : `${b.count - c} / ${c}`}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        );
      })}

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">上传求解结果</h2>
        <p class="adm-hint">选求解器跑出来的结果文件（和 gomoku_quest_solved.json 同格式，有 problems 列表）。每道题会用游戏的判题把答案走一遍，再和题库按旋转 / 镜像去重；你选好哪些组加入、放进几级，加入后默认只进练习。</p>
        <label class="adm-row" style={{ gap: '6px', marginTop: '10px', alignItems: 'center' }}>
          <input type="checkbox" checked={toHard} disabled={busy !== null || !!upload} onChange={(e) => setToHard((e.target as HTMLInputElement).checked)} />
          <span>整份放进困难模式</span>
        </label>
        {toHard ? (
          <p class="adm-hint">先勾再选文件。每道自动检测，不合格的不收：15～29 手、每步只有一个赢点、答案最短、走错后最多还能冲 5 手以上、深错路 4 条以上、平均每步乱冲对率不超过 45%。普通题库里已有的会移过来。</p>
        ) : null}
        <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
          <input type="file" accept=".json,application/json" disabled={busy !== null} onChange={(e) => void pickFile((e.target as HTMLInputElement).files?.[0])} />
          {progress ? <span class="adm-hint">{progress}</span> : null}
        </div>
        {upload ? (
          <div style={{ marginTop: '12px' }}>
            <p class="adm-hint">
              「{upload.fileName}」共 {upload.results.length} 题：可加入 {upOk.length}，重复 {upDup.length}（题库已有或文件里重复），{upload.hard ? '不合格' : '没解出 / 判题不过'} {upBad.length}
            </p>
            {upload.hard && upOk.length > 0 ? (
              <p class="adm-hint">
                黑先 {upOk.filter((x) => x.side === 'black').length} 题，白先 {upOk.filter((x) => x.side === 'white').length} 题；其中 {upOk.filter((x) => x.move).length} 题从普通题库移过来
              </p>
            ) : null}
            {upGroups.length > 0 ? (
              <div class="adm-table-wrap" style={{ marginTop: '8px' }}>
                <table class="adm-table">
                  <thead>
                    <tr><th>加入</th><th>来源</th><th>题型</th><th>手数</th><th>题数</th><th>放进</th></tr>
                  </thead>
                  <tbody>
                    {upGroups.map((g) => {
                      const pk = upload.pick[g.key]!;
                      return (
                        <tr key={g.key} class={pk.on ? '' : 'off'}>
                          <td>
                            <input type="checkbox" checked={pk.on} onChange={(e) => setUpload({ ...upload, pick: { ...upload.pick, [g.key]: { ...pk, on: (e.target as HTMLInputElement).checked } } })} />
                          </td>
                          <td>{g.source}</td>
                          <td>{VCF_KIND_LABEL[g.kind]}</td>
                          <td>{g.ply} 手</td>
                          <td>{g.count}</td>
                          <td>
                            <Select label="等级" value={pk.level} options={levelOpts.filter(([v]) => v > 0)} onChange={(v) => setUpload({ ...upload, pick: { ...upload.pick, [g.key]: { on: true, level: v } } })} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            {upBad.length > 0 ? (
              <details style={{ marginTop: '8px' }}>
                <summary class="adm-hint">{upload.hard ? '不合格' : '没解出 / 判题不过'}的 {upBad.length} 题</summary>
                <ul class="adm-hint" style={{ margin: '6px 0 0 18px', maxHeight: '240px', overflow: 'auto' }}>
                  {upBad.map((x, i) => <li key={`${x.id}-${i}`}>{x.id}：{x.reason}</li>)}
                </ul>
              </details>
            ) : null}
            <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
              <button class="adm-btn adm-btn-primary" disabled={busy !== null || (upload.hard ? upOk.length === 0 : upGroups.every((g) => !upload.pick[g.key]!.on))} onClick={() => void (upload.hard ? addHardUpload() : addUpload())}>
                {busy === 'add' ? (progress || '加入中…') : upload.hard ? '放进困难模式' : '加入练习'}
              </button>
              <button class="adm-btn" disabled={busy !== null} onClick={() => { setUpload(null); setUploadErr(''); }}>取消</button>
              {busy === 'add' && progress ? <span class="adm-hint">{progress}</span> : null}
            </div>
            {uploadErr ? <p class="adm-err" style={{ marginTop: '8px' }}>{uploadErr}</p> : null}
          </div>
        ) : uploadErr ? (
          <p class="adm-err" style={{ marginTop: '8px' }}>{uploadErr}</p>
        ) : null}
      </section>

      <section class="adm-card adm-pad">
        <div class="adm-row-between" style={{ marginBottom: '12px' }}>
          <div>
            <h2 class="adm-h2">PK 房间可选题数</h2>
            <p class="adm-hint">范围 1–50 题，最多 8 个选项，保存后立即在「VCF 多人PK」房间生效</p>
          </div>
          <button class="adm-btn adm-btn-primary adm-btn-sm" disabled={busy !== null || pkCounts.length === 0} onClick={() => void savePkCounts()}>
            {busy === 'pk' ? '保存中…' : '保存题数选项'}
          </button>
        </div>
        <div class="adm-chips">
          {pkCounts.map((n) => (
            <span key={n} class="adm-chip static">
              {n}题
              <button
                type="button"
                class="adm-chip-x"
                disabled={pkCounts.length <= 1}
                onClick={() => setPkCounts(pkCounts.filter((x) => x !== n))}
                aria-label={`删除 ${n} 题`}
              >
                ×
              </button>
            </span>
          ))}
          <div class="adm-chip-add">
            <input
              class="adm-input adm-input-xs"
              type="number"
              min={1}
              max={50}
              placeholder="加一档"
              style={{ width: '76px' }}
              value={pkInput}
              onInput={(e) => setPkInput((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPkCount(); } }}
            />
            <button type="button" class="adm-btn adm-btn-sm" disabled={!pkCanAdd} onClick={addPkCount}>添加</button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** 玩家自己出的题：看全部，屏蔽不合适的，删一道或全部删 */
function CustomPuzzleList({ onError, onOut }: { onError: (t: string) => void; onOut: () => void }) {
  const [list, setList] = useState<CustomPuzzle[] | null>(null);
  const [more, setMore] = useState(false);
  const load = async (old: CustomPuzzle[]) => {
    const r = await call<{ puzzles: CustomPuzzle[]; more: boolean }>('GET', `/api/manage/puzzles?offset=${old.length}`);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '读取失败');
    setList([...old, ...r.data.puzzles]);
    setMore(r.data.more);
  };
  useEffect(() => {
    void load([]);
  }, []);
  const hide = async (p: CustomPuzzle) => {
    const hidden = p.status !== 'hidden';
    const r = await call('POST', '/api/manage/puzzles/hide', { id: p.id, hidden });
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '操作失败');
    setList((l) => l!.map((x) => (x.id === p.id ? { ...x, status: hidden ? 'hidden' : 'open' } : x)));
  };
  const remove = async (p: CustomPuzzle) => {
    if (!confirm(`删掉「${p.title || p.id}」？收到的 ${p.answers} 份答案一起删，删了找不回来`)) return;
    const r = await call('POST', '/api/manage/puzzles/delete', { id: p.id });
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '删除失败');
    setList((l) => l!.filter((x) => x.id !== p.id));
  };
  const removeAll = async () => {
    if (!confirm('删掉所有玩家出的题和答案？删了找不回来')) return;
    if (prompt('再确认一次：输入「全部删除」四个字') !== '全部删除') return;
    const r = await call<{ removed: number }>('POST', '/api/manage/puzzles/delete-all', { confirm: '全部删除' });
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '删除失败');
    setList([]);
    setMore(false);
    alert(`删了 ${r.data.removed} 道题`);
  };
  const STATUS = { open: '在广场', off: '已下架', hidden: '已屏蔽' };
  return (
    <section class="adm-card adm-pad">
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <h2 class="adm-h2">玩家出的题</h2>
        {list?.length ? <button type="button" class="adm-btn adm-btn-danger" onClick={() => void removeAll()}>全部删除</button> : null}
      </div>
      <p class="small muted">屏蔽后别人看不到；取消屏蔽回到广场上。删除是题和答案一起删，找不回来。</p>
      {list === null ? <p class="adm-muted">加载中…</p> : !list.length ? <p class="adm-muted">还没有人出题</p> : null}
      {list?.map((p) => (
        <div key={p.id} class="row" style={{ gap: '10px', padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
          <span style={{ width: '58px', flex: 'none' }}><BoardThumb stones={puzzleStones(p)} size={puzzleSize(p)} /></span>
          <span class="stack grow" style={{ gap: '2px', overflowWrap: 'anywhere' }}>
            <b>{p.title}</b>
            {p.note ? <span class="small">{p.note}</span> : null}
            <span class="tiny muted">{p.author} · {p.id} · {fmtTime(p.publishedAt)} · {p.answers} 份答案 · {STATUS[p.status]}</span>
          </span>
          <button type="button" class="adm-btn" onClick={() => void hide(p)}>{p.status === 'hidden' ? '取消屏蔽' : '屏蔽'}</button>
          <button type="button" class="adm-btn" onClick={() => void remove(p)}>删除</button>
        </div>
      ))}
      {more ? <button type="button" class="adm-btn" onClick={() => void load(list!)}>加载更多</button> : null}
    </section>
  );
}

// ---------- 三手胜题库 ----------

interface SanshouPuzzleRow {
  id: string;
  set: string;
  no: number;
  source: string;
  book: string;
  author: string;
  goal: string;
  winIn: number | null;
  difficulty: string;
  stars: number | null;
  side: 'black' | 'white';
  black: string[];
  white: string[];
  tags: string[];
  answer: string[];
  explain: string;
  note: string;
  link: string;
  alsoIn: string[];
}

interface SanshouSetRow {
  name: string;
  on: boolean;
  /** 玩家端分组 */
  group: string;
  count: number;
  black: number;
  white: number;
  goals: string[];
  difficulties: string[];
  sources: string[];
  books: string[];
  authors: string[];
  withAnswer: number;
  withExplain: number;
  uploaded: boolean;
}

interface SanshouStats {
  /** 每人每天能看几道题的答案 */
  answersPerDay: number;
  sets: SanshouSetRow[];
  total: number;
  baseDropped: { set: string; no: number; reason: string }[];
}

interface SanshouMeta {
  set: string;
  source: string;
  book: string;
  author: string;
  goal: string;
  difficulty: string;
  link: string;
}

interface SanshouCheck {
  format: string;
  formatLabel: string;
  meta: SanshouMeta;
  items: { no: number; status: 'ok' | 'update' | 'dup' | 'bad'; reason?: string; puzzle?: SanshouPuzzleRow }[];
}

const SANSHOU_STATUS: Record<SanshouCheck['items'][number]['status'], string> = { ok: '新题', update: '补答案', dup: '重复', bad: '不收' };

const SANSHOU_META_FIELDS: [keyof SanshouMeta, string, string][] = [
  ['set', '题集名', '玩家端按题集分组'],
  ['goal', '题目要求', '如 三手胜、五手胜、追诘胜、VCT'],
  ['difficulty', '难度', '如 入门、初级、中级、高级、超级'],
  ['source', '出处', 'App、网站或书'],
  ['book', '原书 / 原题集', ''],
  ['author', '作者', ''],
  ['link', '原题链接', ''],
];

const sideText = (s: 'black' | 'white') => (s === 'black' ? '黑先' : '白先');
const joinOr = (list: string[]) => (list.length ? list.join('、') : '—');

function sanshouStones(p: { black: string[]; white: string[] }): BoardStone[] {
  const out: BoardStone[] = [];
  for (const [list, stone] of [[p.black, 'black'], [p.white, 'white']] as const) {
    for (const c of list) {
      const pt = parseCoord(c);
      if (pt) out.push({ ...pt, stone });
    }
  }
  return out;
}

function SanshouManager({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [stats, setStats] = useState<SanshouStats | null>(null);
  const [rows, setRows] = useState<SanshouSetRow[]>([]);
  const [answersPerDay, setAnswersPerDay] = useState(0);
  const [busy, setBusy] = useState<'save' | 'check' | 'add' | 'remove' | null>(null);
  const [openSet, setOpenSet] = useState<string | null>(null);
  const [setPuzzles, setSetPuzzles] = useState<SanshouPuzzleRow[]>([]);
  const [file, setFile] = useState<{ name: string; data: unknown } | null>(null);
  const [meta, setMeta] = useState<SanshouMeta | null>(null);
  const [check, setCheck] = useState<SanshouCheck | null>(null);
  const [uploadErr, setUploadErr] = useState('');

  const take = (s: SanshouStats) => {
    setStats(s);
    setAnswersPerDay(s.answersPerDay);
    setRows(s.sets.map((x) => ({ ...x })));
  };
  const load = async () => {
    const r = await call<SanshouStats>('GET', '/api/manage/sanshou');
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '读取 VCT 题库失败');
    take(r.data);
  };
  useEffect(() => {
    void load();
  }, []);

  const dirty = !!stats && (answersPerDay !== stats.answersPerDay || JSON.stringify(rows.map((r) => [r.name, r.on, r.group])) !== JSON.stringify(stats.sets.map((r) => [r.name, r.on, r.group])));

  const save = async () => {
    setBusy('save');
    // 分类只发改过的，没改的继续自动分
    const old = new Map(stats?.sets.map((x) => [x.name, x.group]));
    const sets = Object.fromEntries(rows.map((x) => [x.name, { on: x.on, ...(x.group !== old.get(x.name) ? { group: x.group } : {}) }]));
    const r = await call<SanshouStats>('POST', '/api/manage/sanshou/apply', { sets, order: rows.map((x) => x.name), answersPerDay });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '保存失败');
    take(r.data);
    onOk('VCT 题集设置已保存');
  };

  const toggleSet = async (name: string) => {
    if (openSet === name) return setOpenSet(null);
    setOpenSet(name);
    setSetPuzzles([]);
    const r = await call<{ puzzles: SanshouPuzzleRow[] }>('GET', `/api/manage/sanshou/set?name=${encodeURIComponent(name)}`);
    if (r.status === 401) return onOut();
    if (r.ok) setSetPuzzles(r.data.puzzles);
  };

  const removeSet = async (name: string) => {
    if (!confirm(`删除上传的题集「${name}」？题会从题库里去掉。`)) return;
    setBusy('remove');
    const r = await call<SanshouStats & { removed: number }>('POST', '/api/manage/sanshou/remove', { set: name });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '删除失败');
    take(r.data);
    onOk(`删掉 ${r.data.removed} 题`);
  };

  const runCheck = async (f: { name: string; data: unknown }, m?: SanshouMeta) => {
    setBusy('check');
    setUploadErr('');
    const r = await call<SanshouCheck>('POST', '/api/manage/sanshou/upload/check', { data: f.data, fileName: f.name, meta: m });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) {
      setCheck(null);
      return setUploadErr(r.data.error ?? '识别失败');
    }
    setCheck(r.data);
    setMeta(r.data.meta);
  };

  const pickFile = async (f: File | undefined) => {
    setCheck(null);
    setMeta(null);
    setUploadErr('');
    if (!f) return setFile(null);
    let data: unknown;
    try {
      data = JSON.parse(await f.text());
    } catch {
      setFile(null);
      return setUploadErr('不是 JSON 文件');
    }
    const next = { name: f.name, data };
    setFile(next);
    await runCheck(next);
  };

  const add = async () => {
    if (!file || !meta) return;
    setBusy('add');
    const r = await call<SanshouStats & { added: number; updated: number; skipped: number }>('POST', '/api/manage/sanshou/upload/add', { data: file.data, fileName: file.name, meta });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return setUploadErr(r.data.error ?? '加入失败');
    take(r.data);
    setFile(null);
    setCheck(null);
    setMeta(null);
    onOk(`加入 ${r.data.added} 题，补答案 ${r.data.updated} 题，跳过 ${r.data.skipped} 题`);
  };

  if (!stats) return <section class="adm-card adm-pad"><p class="adm-hint">读取中…</p></section>;
  const count = (s: SanshouCheck['items'][number]['status']) => check?.items.filter((x) => x.status === s).length ?? 0;
  const metaDirty = !!check && !!meta && JSON.stringify(meta) !== JSON.stringify(check.meta);

  return (
    <>
      <BaseFileCard note="基础题库在服务器上，不在代码仓库里。整份换用标准格式的题集文件（和讲题面板读的 sanshou/puzzles.json 一样）。" path="/api/manage/sanshou/base" onDone={() => void load()} onOk={onOk} onError={onError} onOut={onOut} />
      <section class="adm-card adm-pad">
        <div class="adm-row-between">
          <div>
            <h2 class="adm-h2">VCT 题集</h2>
            <Field label="每人每天能看几道题的答案">
              <Num label="每人每天能看几道题的答案" value={answersPerDay} lo={0} hi={999} unit="道" onChange={setAnswersPerDay} />
            </Field>
            <p class="adm-hint">共 {stats.total} 题 · {stats.sets.length} 个题集。玩家端按「分类」分组，组内按这里拖动的先后；取消勾选就不在玩家端显示。点题集名看每道题的属性。</p>
          </div>
          <button class="adm-btn adm-btn-primary adm-btn-sm" disabled={!dirty || busy !== null} onClick={() => void save()}>
            {busy === 'save' ? '保存中…' : '保存'}
          </button>
        </div>
        <div class="adm-table-wrap">
          <table class="adm-table">
            <thead>
              <tr><th></th><th>显示</th><th>题集</th><th>分类</th><th>题数</th><th>题目要求</th><th>难度</th><th>出处 / 原书 / 作者</th><th>答案 / 讲解</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((s, i) => [
                <tr key={s.name} class={s.on ? '' : 'off'} data-sort-row>
                  <td class="adm-col-order"><DragHandle index={i} onMove={(a, b) => setRows((prev) => { const next = prev.slice(); moveItem(next, a, b); return next; })} label={s.name} /></td>
                  <td><input type="checkbox" checked={s.on} aria-label={`显示 ${s.name}`} onChange={(e) => setRows(rows.map((x) => (x.name === s.name ? { ...x, on: (e.target as HTMLInputElement).checked } : x)))} /></td>
                  <td>
                    <button type="button" class="adm-link" onClick={() => void toggleSet(s.name)}>{openSet === s.name ? '▾' : '▸'} {s.name}</button>
                    {s.uploaded ? <span class="adm-hint"> · 上传</span> : null}
                  </td>
                  <td>
                    <input
                      class="adm-input"
                      style={{ width: '7em' }}
                      list="sanshou-groups"
                      value={s.group}
                      aria-label={`${s.name} 的分类`}
                      onInput={(e) => setRows(rows.map((x) => (x.name === s.name ? { ...x, group: (e.target as HTMLInputElement).value } : x)))}
                    />
                  </td>
                  <td>{s.count}<span class="adm-hint">（黑先 {s.black} · 白先 {s.white}）</span></td>
                  <td>{joinOr(s.goals)}</td>
                  <td>{joinOr(s.difficulties)}</td>
                  <td class="adm-hint">{joinOr([...s.sources, ...s.books, ...s.authors])}</td>
                  <td>{s.withAnswer} / {s.withExplain}</td>
                  <td>
                    {s.uploaded ? (
                      <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" disabled={busy !== null} onClick={() => void removeSet(s.name)}>删除</button>
                    ) : null}
                  </td>
                </tr>,
                openSet === s.name ? (
                  <tr key={`${s.name}-open`}>
                    <td colSpan={10} style={{ padding: 0 }}><SanshouSetTable puzzles={setPuzzles} /></td>
                  </tr>
                ) : null,
              ])}
            </tbody>
          </table>
          <datalist id="sanshou-groups">
            {[...new Set(['三手胜', '五手胜', '综合', '超难题', ...rows.map((x) => x.group)])].filter(Boolean).map((g) => <option key={g} value={g} />)}
          </datalist>
        </div>
        {stats.baseDropped.length > 0 ? <p class="adm-hint" style={{ marginTop: '8px' }}>基础题库里有 {stats.baseDropped.length} 道题没收：{stats.baseDropped.map((d) => `${d.set} 第 ${d.no} 题${d.reason}`).join('；')}</p> : null}
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">上传题集</h2>
        <p class="adm-hint">选 JSON 文件，先自动识别格式和属性，你改好题集属性再加入。认得：标准格式、开宝五子棋题集（["J10,1", …]）、lfz084 题集（puzzles + stones）。和题库同一局面（含旋转 / 镜像）的不重复收；标准格式里带了答案 / 讲解 / 题型标签的，会补到已有的同一道题上。</p>
        <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
          <input type="file" accept=".json,application/json" disabled={busy !== null} onChange={(e) => void pickFile((e.target as HTMLInputElement).files?.[0])} />
          {busy === 'check' ? <span class="adm-hint">识别中…</span> : null}
        </div>
        {uploadErr ? <p class="adm-err" style={{ marginTop: '8px' }}>{uploadErr}</p> : null}
        {check && meta && file ? (
          <div style={{ marginTop: '12px' }}>
            <p class="adm-hint">识别为：<b>{check.formatLabel}</b> · 共 {check.items.length} 条：新题 {count('ok')}，补答案 {count('update')}，重复 {count('dup')}，不收 {count('bad')}</p>
            <div class="adm-form" style={{ marginTop: '10px' }}>
              {SANSHOU_META_FIELDS.map(([k, label, hint]) => (
                <Field key={k} label={label} hint={hint || undefined}>
                  <input class="adm-input" value={meta[k]} maxLength={k === 'link' ? 300 : 60} onInput={(e) => setMeta({ ...meta, [k]: (e.target as HTMLInputElement).value })} />
                </Field>
              ))}
            </div>
            <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
              {metaDirty ? (
                <button class="adm-btn" disabled={busy !== null} onClick={() => void runCheck(file, meta)}>按新属性重新识别</button>
              ) : (
                <button class="adm-btn adm-btn-primary" disabled={busy !== null || count('ok') + count('update') === 0} onClick={() => void add()}>
                  {busy === 'add' ? '加入中…' : `加入题库（${count('ok') + count('update')} 题）`}
                </button>
              )}
              <button class="adm-btn" disabled={busy !== null} onClick={() => { setFile(null); setCheck(null); setMeta(null); }}>取消</button>
            </div>
            <SanshouSetTable puzzles={check.items.filter((x) => x.puzzle).map((x) => x.puzzle!)} status={Object.fromEntries(check.items.filter((x) => x.puzzle).map((x) => [x.no, `${SANSHOU_STATUS[x.status]}${x.reason ? `：${x.reason}` : ''}`]))} />
            {count('bad') > 0 ? (
              <details style={{ marginTop: '8px' }}>
                <summary class="adm-hint">不收的 {count('bad')} 条</summary>
                <ul class="adm-hint" style={{ margin: '6px 0 0 18px' }}>
                  {check.items.filter((x) => x.status === 'bad').map((x) => <li key={x.no}>第 {x.no} 条：{x.reason}</li>)}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
        <details style={{ marginTop: '12px' }}>
          <summary class="adm-hint">标准格式说明</summary>
          <pre class="adm-pre">{SANSHOU_FORMAT_DOC}</pre>
        </details>
      </section>
    </>
  );
}

const SANSHOU_FORMAT_DOC = `{
  "set": "题集名", "source": "出处", "book": "原书", "author": "作者",
  "goal": "三手胜", "difficulty": "入门", "link": "",
  "puzzles": [
    {
      "no": 1,                       // 题集里第几题
      "side": "black",               // 先手方 black / white，不写按子数算
      "black": ["H8", "I9"],         // 黑子
      "white": ["H9"],               // 白子
      "goal": "三手胜",              // 不写用上面的
      "winIn": 3,                    // 几手胜
      "difficulty": "入门",
      "stars": 2,                    // 星级 1–5
      "tags": ["反三", "造禁"],      // 题型标签
      "answer": ["H10", "H11", "G10"], // 答案主变化，攻守交替
      "explain": "讲解文字",
      "note": "备注",
      "quiz": {                      // 只有做棋题才写：先判断再下一手，正解是 answer 的第一手，讲解是 explain
        "judge": "build",            // kill 该杀 / guard 该守 / build 该做棋
        "options": [{ "at": "H10", "score": 100 }], // 只能从这几个点里选；不写就全盘随便点
        "lines": [{ "title": "H10 之后", "moves": ["H10", "H11"] }], // 变化演示，"-" 是这一手不下
        "bad": [{ "at": "G8", "text": "点错这里说的话" }]
      }
    }
  ]
}
题集属性（set、source…）也可以写在每道题里；上传时后台填的属性优先。`;

/** 一个题集每道题的属性；status 是上传预览时每道题的结果 */
function SanshouSetTable({ puzzles, status }: { puzzles: SanshouPuzzleRow[]; status?: Record<number, string> }) {
  const [shown, setShown] = useState(30);
  if (puzzles.length === 0) return <p class="adm-hint" style={{ marginTop: '10px' }}>读取中…</p>;
  return (
    <div class="adm-table-wrap" style={{ marginTop: '12px', maxHeight: '560px', overflow: 'auto' }}>
      <table class="adm-table">
        <thead>
          <tr><th>盘面</th><th>题号</th>{status ? <th>结果</th> : null}<th>先手</th><th>子数</th><th>要求</th><th>几手胜</th><th>难度</th><th>星级</th><th>题型</th><th>答案</th><th>讲解</th><th>备注 / 同题</th></tr>
        </thead>
        <tbody>
          {puzzles.slice(0, shown).map((p) => (
            <tr key={`${p.no}-${p.id}`}>
              <td><div style={{ width: '84px', pointerEvents: 'none' }}><Board stones={sanshouStones(p)} showCoords={false} hideLastMark /></div></td>
              <td>{p.no}</td>
              {status ? <td class="adm-hint">{status[p.no]}</td> : null}
              <td>{sideText(p.side)}</td>
              <td>{p.black.length} / {p.white.length}</td>
              <td>{p.goal || '—'}</td>
              <td>{p.winIn ?? '—'}</td>
              <td>{p.difficulty || '—'}</td>
              <td>{p.stars ? '★'.repeat(p.stars) : '—'}</td>
              <td>{joinOr(p.tags)}</td>
              <td>{p.answer.length ? p.answer.join(' ') : '—'}</td>
              <td class="adm-hint">{p.explain || '—'}</td>
              <td class="adm-hint">{[p.note, ...p.alsoIn.map((x) => `也见于 ${x}`)].filter(Boolean).join('；') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {shown < puzzles.length ? <button type="button" class="adm-btn adm-btn-sm" style={{ margin: '8px' }} onClick={() => setShown(shown + 60)}>再显示 60 题（共 {puzzles.length}）</button> : null}
    </div>
  );
}
