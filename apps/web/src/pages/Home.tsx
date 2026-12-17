import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { done, flipFrom, popIn, popOut } from '../flip.ts';
import { Fragment } from 'preact';
import { formatMinutes, getRule, MAX_TEAM_SIZE, OPENINGS, type ConfigPatch, type OpenRoomSummary } from '@renju/core';
import { getRecentRooms, getUserId } from '../identity.ts';
import { Logo } from '../components/Logo.tsx';
import { Guide, guideSeen, markGuideSeen, type GuideStep } from '../components/Guide.tsx';
import { HomeSettings } from '../components/Settings.tsx';
import { useSite } from '../site.ts';
import { ProfileButton } from '../components/Profile.tsx';
import { leaveTo } from '../pageFx.ts';
import { Presence } from '../components/Presence.tsx';
import { RuleHelpButton } from '../components/RuleHelp.tsx';
import { RULE_GROUPS, selectableRules, type SiteConfig } from '@renju/core';

const ANNOUNCE_KEY = 'renju.announce.seen';
function announceSeen(): number {
  try {
    return Number(localStorage.getItem(ANNOUNCE_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}
function markAnnounceSeen(v: number): void {
  try {
    localStorage.setItem(ANNOUNCE_KEY, String(v));
  } catch {}
}

type Filter = 'all' | 'waiting' | 'playing';

/** byId：输入房间号进的。房间已解散时，输入房间号不显示历史对局（只有点链接才显示） */
function goRoom(id: string, byId = false) {
  leaveTo(`/r/${id}${byId ? '?via=id' : ''}`, document.activeElement); // 整页跳转，保证转发的是房间链接
}

function timeLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `今天 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function Home() {
  const [roomNo, setRoomNo] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [rooms, setRooms] = useState<OpenRoomSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const recent = getRecentRooms();

  useEffect(() => {
    document.title = '五子棋多人混战';
    let alive = true;
    const load = () =>
      fetch('/api/rooms/open')
        .then((r) => r.json())
        .then((d: { rooms: OpenRoomSummary[] }) => alive && setRooms(d.rooms))
        .catch(() => alive && setRooms([]));
    load();
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const [showCreate, setShowCreate] = useState(false);
  // 首页 ⇄ 大厅：点中的块先不动，其他块散开，它再移到上方展开；返回时倒放
  const [lobby, setLobby] = useState(false);
  const lobbyRef = useRef(false);
  const busy = useRef(false);
  const flipBox = useRef<DOMRect | null>(null);
  const heroEl = useRef<HTMLButtonElement>(null);
  const headEl = useRef<HTMLDivElement>(null);
  const scatter = (el: Element) => {
    const r = el.getBoundingClientRect();
    const mx = r.left + r.width / 2 - innerWidth / 2;
    return { dx: r.width > innerWidth * 0.7 ? 0 : Math.sign(mx) * 70, dy: 90 };
  };
  const show = async (open: boolean) => {
    if (busy.current || lobbyRef.current === open) return;
    busy.current = true;
    const leaving = Array.from(document.querySelectorAll(open ? '[data-home-item]' : '[data-lobby-item]'));
    const outs = leaving.map((el) => popOut(el, open ? scatter(el) : { dy: 30 }));
    await Promise.race([done(outs), new Promise((r) => setTimeout(r, 400))]);
    flipBox.current = (open ? heroEl : headEl).current?.getBoundingClientRect() ?? null;
    outs.forEach((a) => a?.cancel());
    lobbyRef.current = open;
    setLobby(open);
    scrollTo(0, 0);
    busy.current = false;
  };
  useLayoutEffect(() => {
    const from = flipBox.current;
    if (!from) return;
    flipBox.current = null;
    flipFrom((lobby ? headEl : heroEl).current, from);
    document.querySelectorAll(lobby ? '[data-lobby-item]' : '[data-home-item]').forEach((el, i) => {
      popIn(el, lobby ? { dy: 28, delay: 160 + i * 55 } : { ...scatter(el), delay: 80 + i * 45 });
    });
  }, [lobby]);
  const openLobby = () => {
    history.pushState({ lobby: true }, '');
    void show(true);
  };
  const closeLobby = () => {
    if ((history.state as { lobby?: boolean } | null)?.lobby) history.back();
    else void show(false);
  };
  useEffect(() => {
    const onPop = () => void show(!!(history.state as { lobby?: boolean } | null)?.lobby);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  const jumpTo = (open: boolean) => {
    lobbyRef.current = open;
    setLobby(open);
  };

  const create = async (config: ConfigPatch) => {
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: getUserId(), config }) });
      const data = (await res.json()) as { roomId?: string; error?: string };
      if (!res.ok || !data.roomId) throw new Error(data.error === 'rate-limit' ? '创建太频繁，请稍后再试' : '创建失败，请重试');
      goRoom(data.roomId);
    } catch (e) {
      setError((e as Error).message);
      setCreating(false);
    }
  };

  // 新手引导：第一次打开首页自动出现，页面底部「新手指引」可以重看
  // 第一次来或有新公告时先弹欢迎框，在里面选「新手引导」或「直接开始」
  const site = useSite();
  const [guideOn, setGuideOn] = useState(false);
  const [welcome, setWelcome] = useState(() => !guideSeen('home'));
  const ann = site.texts.announcement;
  useEffect(() => {
    if (ann.title && announceSeen() < ann.version) setWelcome(true);
  }, [ann.version, ann.title]);
  const closeWelcome = (guide: boolean) => {
    markAnnounceSeen(ann.version);
    if (!guide) markGuideSeen('home');
    setWelcome(false);
    setGuideOn(guide);
  };
  const guideSteps: GuideStep[] = [
    { target: 'create', chapter: '建房', title: '创建房间', onEnter: () => (setShowCreate(false), jumpTo(false)), body: <>想和朋友下，就点这里进大厅，再点「创建房间」。建好后把链接发给朋友，对方点开就能坐下。</> },
    { target: ['create-rules', 'create-size'], union: true, chapter: '建房', title: '选好怎么下', onEnter: () => setShowCreate(true), body: <><b>规则</b>：有没有禁手、用哪种开局，选中后下面有一句说明。<b>人数</b>：每队几个人，默认 1 对 1。再往下是先后手和局时。<br />拿不准就直接点「创建房间」，默认就能下，进房后房主还能改。</> },
    { target: 'join', chapter: '加入', title: '加入朋友的房间', onEnter: () => (setShowCreate(false), jumpTo(true)), body: <>朋友发来的链接直接点开就行；也可以在这里输入 6 位房间号。下面「开放房间」里能看到正在下的局，进去就能观战。</> },
    { target: 'settings', chapter: '设置', title: '觉得乱？在这里关掉特效', onEnter: () => (setShowCreate(false), jumpTo(false)), body: <>右上角的<b>齿轮</b>是设置：手数、坐标、声音都在这里。点<b>「特效与聊天」</b>可以关掉落子、表情、道具特效、语音、弹幕和结算动画，也能管理屏蔽的人。房间里右上角也有同一个齿轮。</> },
  ];

  const canJoin = /^\d{6}$/.test(roomNo);
  const shown = (rooms ?? []).filter((r) => filter === 'all' || r.status === filter);

  return (
    <div class="page" style={{ padding: '24px 20px 32px', gap: '22px' }}>
      <header class="row" style={{ gap: '12px' }}>
        <Logo />
        <div class="stack grow" style={{ gap: 0, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: '22px', whiteSpace: 'nowrap' }}>五子棋多人混战</h1>
          <span class="small muted">{site.texts.slogan}</span>
        </div>
        <HomeSettings />
        <ProfileButton />
      </header>

      {!lobby ? (
        <div class="home-grid">
          <button ref={heroEl} class="tile tile-hero" onClick={openLobby} data-guide="create">
            <span class="tile-art" aria-hidden="true"><i /><i /><i /><i /><i /></span>
            <span class="tile-text">
              <span class="tile-title">创建 /<br />加入房间</span>
              <span class="tile-sub">可以跟机器人玩哟</span>
            </span>
          </button>
          {site.web.features.study ? (
            <a class="tile tile-glass tile-l" href="/study" data-home-item>
              <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></svg>
              <span>
                <span class="tile-name">复盘推演</span>
                <span class="tile-note">摆变化、让 AI 分析</span>
              </span>
            </a>
          ) : null}
          <div class={`tile tile-glass tile-r tile-off${site.web.features.study ? '' : ' tile-wide'}`} aria-disabled="true" data-home-item>
            <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z" /><path d="M20 4h-5a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h5z" /></svg>
            <span>
              <span class="tile-name">残局挑战</span>
              <span class="tile-note">敬请期待</span>
            </span>
          </div>
        </div>
      ) : (
        <>
          <div ref={headEl} class="lobby-head">
            <button class="lobby-back" aria-label="返回首页" onClick={closeLobby}>‹</button>
            <h2>创建 / 加入房间</h2>
          </div>
          <button class="tile tile-hero tile-create" onClick={() => setShowCreate(true)} disabled={creating} data-lobby-item>
            <span class="tile-text">
              <span class="tile-title sm">{creating ? '正在创建…' : '＋ 创建房间'}</span>
              <span class="tile-sub">选规则、计时和执色，再邀请朋友</span>
            </span>
          </button>
        </>
      )}
      {error ? <div class="banner" style={{ margin: 0 }}>{error}</div> : null}
      <Presence show={showCreate}>{() => <CreateSheet creating={creating} onClose={() => setShowCreate(false)} onCreate={create} />}</Presence>

      {lobby ? (
      <form
        class="stack glass-panel"
        data-lobby-item
        data-guide="join"
        style={{ gap: '8px' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (canJoin) goRoom(roomNo, true);
        }}
      >
        <label for="roomNo" class="bold" style={{ fontSize: '14px' }}>
          输入房间号加入
        </label>
        <span class="tiny muted" style={{ marginTop: '-4px' }}>
          有空位就直接入座；好友正在对局时，加入后可以观战
        </span>
        <div class="row">
          <input
            id="roomNo"
            class="input grow"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="6 位数字"
            value={roomNo}
            onInput={(e) => setRoomNo((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))}
            style={{ fontSize: '18px', letterSpacing: '4px' }}
          />
          <button class="btn btn-blue" type="submit" disabled={!canJoin} style={{ height: '48px' }}>
            加入
          </button>
        </div>
      </form>
      ) : null}

      {!lobby && recent.length > 0 ? (
        <section class="stack glass-panel" data-home-item>
          <div class="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: '16px' }}>最近进过的房间</h2>
            <span class="tiny muted">保存在本机</span>
          </div>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {recent.map((r) => (
              <a key={r.id} href={`/r/${r.id}`} class="card stack" style={{ gap: '2px', padding: '10px 14px', minWidth: '100px' }}>
                <span class="bold" style={{ fontSize: '16px', letterSpacing: '1px' }}>{r.id}</span>
                <span class="tiny muted">{timeLabel(r.at)}</span>
              </a>
            ))}
          </div>
        </section>
      ) : null}

      {lobby ? (
      <section class="stack" data-lobby-item>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '16px' }}>开放房间</h2>
          <div class="row" style={{ gap: '6px' }}>
            {(
              [
                ['all', '全部'],
                ['waiting', '等待中'],
                ['playing', '对局中'],
              ] as [Filter, string][]
            ).map(([id, label]) => (
              <button key={id} class={`chip btn-sm${filter === id ? ' on' : ''}`} style={{ minHeight: '32px' }} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {rooms === null ? <span class="small muted">加载中…</span> : null}
        {rooms !== null && shown.length === 0 ? <span class="small muted">现在没有开放的房间，创建一个吧</span> : null}
        {shown.map((r) => (
          <a key={r.id} href={`/r/${r.id}`} class="card row" style={{ padding: '12px 14px', gap: '12px' }}>
            <span class="stack grow" style={{ gap: '4px' }}>
              <span class="row">
                <span class="bold" style={{ fontSize: '16px' }}>{r.hostName}的房间</span>
                <span
                  class="tiny"
                  style={{
                    padding: '1px 8px',
                    borderRadius: '999px',
                    background: r.status === 'playing' ? 'var(--warn-bg)' : 'var(--ok-bg)',
                    color: r.status === 'playing' ? 'var(--warn)' : 'var(--ok)',
                  }}
                >
                  {r.status === 'playing' ? '对局中' : '等待中'}
                </span>
              </span>
              <span class="bold small">{r.name || `房间 ${r.id}`}</span>
              <span class="small muted">
                {getRule(r.rule).name}
                {r.opening !== 'none' ? ` · ${OPENINGS.find((o) => o.id === r.opening)?.name}` : ''}
              </span>
            </span>
            <span class="stack" style={{ gap: '2px', alignItems: 'flex-end' }}>
              <span class="small">
                甲 {r.seated[0]}/{r.teamSizes[0]} · 乙 {r.seated[1]}/{r.teamSizes[1]}
              </span>
              <span class="tiny muted">观战 {r.spectators}</span>
            </span>
          </a>
        ))}
      </section>
      ) : null}

      <button class="small" data-home-item style={{ border: 'none', background: 'none', color: 'var(--ok)', textDecoration: 'underline', alignSelf: 'center', minHeight: '32px' }} onClick={() => setGuideOn(true)}>
        新手指引
      </button>
      <div class="watermark" style={{ padding: 0 }}>{site.texts.watermark}</div>
      <Presence show={!!welcome}>{() => <Welcome site={site} isNew={!guideSeen('home')} onClose={closeWelcome} />}</Presence>
      {guideOn ? <Guide name="home" steps={guideSteps} chapters={['建房', '加入', '设置']} finishLabel="知道了" onClose={() => (setGuideOn(false), setShowCreate(false))} /> : null}
    </div>
  );
}

type HostColor = 'random' | 'black' | 'white';

/** 欢迎 / 更新公告：文案在管理后台「文案」里改；可以选看新手引导或直接开始 */
function Welcome({ site, isNew, onClose }: { site: SiteConfig; isNew: boolean; onClose: (guide: boolean) => void }) {
  const a = site.texts.announcement;
  return (
    <div class="overlay" style={{ alignItems: 'center', justifyContent: 'center', padding: '24px' }} onClick={() => onClose(false)}>
      <div class="dialog welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title" onClick={(e) => e.stopPropagation()}>
        <div class="row" style={{ gap: '12px' }}>
          <Logo />
          <span id="welcome-title" class="bold" style={{ fontSize: '18px', lineHeight: 1.4 }}>
            {a.title || '欢迎来到五子棋多人混战'}
          </span>
        </div>
        {a.body ? <div class="welcome-body">{a.body}</div> : null}
        <button class="btn btn-primary btn-block" autoFocus onClick={() => onClose(true)}>
          {isNew ? '看新手引导（30 秒）' : '再看一遍新手引导'}
        </button>
        <button class="btn btn-block" onClick={() => onClose(false)}>
          跳过，直接开始
        </button>
        <span class="tiny muted" style={{ textAlign: 'center' }}>页面底部「新手指引」随时可以再看</span>
      </div>
    </div>
  );
}

/** 一个带标题的下拉框（建房面板里的 2×2 字段） */
function Field<T extends string | number>({ id, label, value, options, onChange }: { id: string; label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="stack" style={{ gap: '6px' }}>
      <label for={id} class="bold" style={{ fontSize: '13px' }}>
        {label}
      </label>
      <select
        id={id}
        class="input bold"
        value={String(value)}
        onChange={(e) => {
          const raw = (e.currentTarget as HTMLSelectElement).value;
          onChange((typeof value === 'number' ? Number(raw) : raw) as T);
        }}
      >
        {options.map(([v, text]) => (
          <option key={String(v)} value={String(v)}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** 建房面板：选规则（下面跟一句说明）、房主执色和三种时间 */
function CreateSheet({ creating, onClose, onCreate }: { creating: boolean; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const site = useSite();
  const d = site.defaults;
  const o = site.options;
  const rules = selectableRules(site);
  const [key, setKey] = useState(d.ruleKey);
  const [color, setColor] = useState<HostColor>(d.hostColor);
  const [minutes, setMinutes] = useState(d.minutes);
  const [step, setStep] = useState(d.moveSeconds);
  const [inc, setInc] = useState(d.incrementSeconds);
  const [sizes, setSizes] = useState<[number, number]>(d.teamSizes);
  const [name, setName] = useState('');
  // 站点配置晚到时，用户还没动过就换成后台的默认值
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) return;
    setKey(d.ruleKey);
    setColor(d.hostColor);
    setMinutes(d.minutes);
    setStep(d.moveSeconds);
    setInc(d.incrementSeconds);
    setSizes(d.teamSizes);
  }, [d]);
  const choice = rules.find((c) => c.key === key) ?? rules[0] ?? site.rules[0]!;
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));
  const MINUTES = withCur(o.minutes, minutes);
  const STEP_SECONDS = withCur(o.moveSeconds, step);
  const INC_SECONDS = withCur(o.incrementSeconds, inc);
  // 有开局规则时，颜色由开局过程决定，这里只选先后手
  const colorName = choice.opening === 'none' ? { random: '随机执色', black: '房主执黑', white: '房主执白' } : { random: '随机先手', black: '房主先手', white: '房主后手' };
  const submit = () => {
    // 房主进房后坐甲队；甲队是否先手由执色决定
    const firstTeam = color === 'black' ? 0 : color === 'white' ? 1 : Math.random() < 0.5 ? 0 : 1;
    onCreate({ name: name.trim(), teamSizes: sizes, rule: choice.rule, opening: choice.opening, firstTeam, clock: { gameSeconds: minutes * 60, moveSeconds: step, incrementSeconds: inc }, autoStart: d.autoStartInvite, undoLimit: d.undoLimit, chatMode: d.chatMode });
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()} onChange={() => setTouched(true)}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>
            创建房间
          </span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>
            取消
          </button>
        </div>
        <label class="stack" style={{ gap: '4px' }}>
        <span class="bold" style={{ fontSize: '13px' }}>房间名称（可选）</span>
        <input class="input" maxLength={16} placeholder="不填就只显示房间号" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <div class="stack" style={{ gap: '6px' }} data-guide="create-rules">
          <div class="row" style={{ gap: '6px' }}>
            <label for="create-rule" class="bold" style={{ fontSize: '13px' }}>
              规则
            </label>
            <RuleHelpButton ruleKey={choice.key} />
            <span class="tiny muted">不懂点 ? 看图解</span>
          </div>
          <select id="create-rule" class="input bold" value={key} onChange={(e) => setKey((e.currentTarget as HTMLSelectElement).value)}>
            {RULE_GROUPS.map((g) => (
              <optgroup key={g} label={g}>
                {rules.filter((c) => c.group === g).map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.name === g ? g : `${g} · ${c.name}`}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <span class="small muted" style={{ lineHeight: 1.5 }}>
            {choice.desc}
          </span>
        </div>
        {/* 人数一行：甲队 几人 对 乙队 几人，默认 1 对 1 */}
        <div class="row" style={{ gap: '8px' }} data-guide="create-size">
          <span class="bold" style={{ fontSize: '13px', flex: 'none' }}>
            人数
          </span>
          {([0, 1] as const).map((t) => (
            <Fragment key={t}>
              {t === 1 ? (
                <span class="muted" style={{ flex: 'none' }}>
                  对
                </span>
              ) : null}
              <select
                class="input bold grow"
                style={{ height: '40px', padding: '0 10px', fontSize: '15px' }}
                aria-label={t === 0 ? '甲队人数' : '乙队人数'}
                value={String(sizes[t])}
                onChange={(e) => {
                  const n = Number((e.currentTarget as HTMLSelectElement).value);
                  setSizes((old) => (t === 0 ? [n, old[1]] : [old[0], n]));
                }}
              >
                {Array.from({ length: Math.min(MAX_TEAM_SIZE, o.maxTeamSize) }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={String(n)}>
                    {t === 0 ? '甲队' : '乙队'} {n} 人
                  </option>
                ))}
              </select>
            </Fragment>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 10px' }}>
          <Field id="create-color" label={choice.opening === 'none' ? '房主执色' : '房主先后手'} value={color} onChange={setColor} options={(['random', 'black', 'white'] as HostColor[]).map((c) => [c, colorName[c]])} />
          <Field id="create-game" label="每方局时" value={minutes} onChange={setMinutes} options={MINUTES.map((m) => [m, `${m} 分钟`])} />
          <Field id="create-step" label="步时" value={step} onChange={setStep} options={STEP_SECONDS.map((v) => [v, formatMinutes(v)])} />
          <Field id="create-inc" label="每步加秒" value={inc} onChange={setInc} options={INC_SECONDS.map((v) => [v, v === 0 ? '不加' : `${v} 秒`])} />
        </div>
        <span class="small muted">
          {sizes[0]}v{sizes[1]} · {choice.group === choice.name ? choice.name : `${choice.group} · ${choice.name}`} · 每方 {minutes} 分钟 · 步时 {formatMinutes(step)} · {inc ? `每步加 ${inc} 秒` : '不加秒'} · {colorName[color]}
        </span>
        <button class="btn btn-accent" style={{ minHeight: '52px' }} disabled={creating} onClick={submit}>
          {creating ? '正在创建…' : '创建房间'}
        </button>
        <span class="tiny muted" style={{ textAlign: 'center' }}>
          好友点链接进房，坐下点准备，全员准备后开局 · 进房后也能改设置
        </span>
      </div>
    </div>
  );
}
