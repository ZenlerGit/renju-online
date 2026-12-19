import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { done, flipFrom, popIn, popOut } from '../flip.ts';
import { Fragment } from 'preact';
import { getRule, groupedRules, MAX_TEAM_SIZE, OPENINGS, ROOM_NAME_MAX, shortDuration, type ConfigPatch, type OpenRoomSummary } from '@renju/core';
import { getRecentRooms, getUserId, hasChosenNickname } from '../identity.ts';
import { NAMED_EVENT } from '../components/NicknameGate.tsx';
import { Logo } from '../components/Logo.tsx';
import { Guide, guideSeen, markGuideSeen, type GuideStep } from '../components/Guide.tsx';
import { FeedbackDialog, HomeSettings } from '../components/Settings.tsx';
import { useSite } from '../site.ts';
import { ProfileButton } from '../components/Profile.tsx';
import { leaveTo } from '../pageFx.ts';
import { Presence } from '../components/Presence.tsx';
import { RuleHelpButton } from '../components/RuleHelp.tsx';
import { Pick } from '../components/Pick.tsx';
import { selectableRules, type SiteConfig } from '@renju/core';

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
  // 首页 ⇄ 大厅：点中的块先不动，其他块散开，它再移到上方展开；返回时倒放；支持 ?lobby=1 直达房间列表
  const initLobby = new URLSearchParams(location.search).get('lobby') === '1';
  const [lobby, setLobby] = useState(initLobby);
  const lobbyRef = useRef(initLobby);
  const busy = useRef(false);
  const flipBox = useRef<DOMRect | null>(null);
  const heroEl = useRef<HTMLButtonElement>(null);
  /** 大厅里蓝色的「创建房间」：首页的大块慢慢形变到这里 */
  const createEl = useRef<HTMLButtonElement>(null);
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
    flipBox.current = (open ? heroEl : createEl).current?.getBoundingClientRect() ?? null;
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
    flipFrom((lobby ? createEl : heroEl).current, from, 900);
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
  /** 复盘推演：整页淡出，再进复盘页（复盘页那边淡入）。不做形变 */
  const openStudy = async (tile: HTMLElement) => {
    if (busy.current) return;
    busy.current = true;
    const all = [heroEl.current, tile, ...Array.from(document.querySelectorAll('[data-home-item]'))].filter((el, i, a): el is HTMLElement => !!el && a.indexOf(el) === i);
    const outs = all.map((el) => popOut(el, { dx: 0, dy: 0, scale: 1, ms: 220 }));
    try {
      sessionStorage.setItem('renju.studyArrive', '1');
      sessionStorage.removeItem('renju.studyRoom'); // 从首页进的复盘推演：左上角回首页，不是回房间
    } catch {}
    await Promise.race([done(outs), new Promise((r) => setTimeout(r, 260))]);
    location.href = '/study';
  };
  const openEndgame = async (el: HTMLElement) => {
    const others = Array.from(document.querySelectorAll('[data-home-item]')).filter((x) => x !== el);
    const outs = others.map((x) => popOut(x, scatter(x)));
    outs.push(popOut(el, { dy: -24 }));
    await Promise.race([done(outs), new Promise((r) => setTimeout(r, 240))]);
    location.href = '/endgame';
  };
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
  const [feedback, setFeedback] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [welcome, setWelcome] = useState(() => !guideSeen('home'));
  // 第一次来先起昵称，起好再弹欢迎框
  const [named, setNamed] = useState(hasChosenNickname);
  useEffect(() => {
    const on = () => setNamed(true);
    addEventListener(NAMED_EVENT, on);
    return () => removeEventListener(NAMED_EVENT, on);
  }, []);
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
    { target: ['create-rules', 'create-size'], union: true, chapter: '建房', title: '选好怎么下', onEnter: () => setShowCreate(true), body: <><b>规则</b>：先选分类（无禁手、有禁手…）再选具体规则，下面有一句说明。<b>人数</b>：黑方几人对白方几人，默认 1 对 1。再往下是局时、步时和加时，执色和房间名在「高级设置」里。<br />拿不准就直接点「创建房间」，默认就能下，进房后房主还能改。</> },
    { target: 'join', chapter: '加入', title: '加入朋友的房间', onEnter: () => (setShowCreate(false), jumpTo(true)), body: <>朋友发来的链接直接点开就行；也可以在这里输入 6 位房间号。下面「开放房间」里能看到正在下的局，进去就能观战。</> },
    { target: 'settings', chapter: '设置', title: '觉得乱？在这里关掉特效', onEnter: () => (setShowCreate(false), jumpTo(false)), body: <>右上角的<b>齿轮</b>是设置：「棋盘与界面」里有主题、棋子序号、坐标和单机落子，声音也在这里。点<b>「特效与聊天」</b>可以关掉落子、表情、道具特效、语音、弹幕和结算动画；「屏蔽的人」里可以取消屏蔽。房间里右上角也有同一个齿轮。</> },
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
            <a class="tile tile-glass tile-l" href="/study" data-nofx onClick={(e) => (e.preventDefault(), void openStudy(e.currentTarget as HTMLElement))}>
              <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></svg>
              <span>
                <span class="tile-name">复盘推演</span>
                <span class="tile-note">摆变化、让 AI 分析</span>
              </span>
            </a>
          ) : null}
          <a
            class={`tile tile-glass tile-r${site.web.features.study ? '' : ' tile-wide'}`}
            href="/endgame"
            data-home-item
            data-nofx
            onClick={(e) => (e.preventDefault(), void openEndgame(e.currentTarget as HTMLElement))}
          >
            <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z" /><path d="M20 4h-5a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h5z" /></svg>
            <span>
              <span class="tile-name">残局挑战</span>
              <span class="tile-note">VCF闯关、练习、好友PK</span>
            </span>
          </a>
        </div>
      ) : (
        <>
          <div class="lobby-head" data-lobby-item>
            <button class="lobby-back" aria-label="返回首页" onClick={closeLobby}>‹</button>
            <h2>创建 / 加入房间</h2>
          </div>
          <button ref={createEl} class="tile tile-hero tile-create" onClick={() => setShowCreate(true)} disabled={creating}>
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
        {recent.length > 0 ? (
          <div class="recent-rooms" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
            <span class="tiny muted">最近进过的房间</span>
            {recent.slice(0, 3).map((r) => (
              <a
                key={r.id}
                href={`/r/${r.id}`}
                class="btn btn-sm"
                style={{ textDecoration: 'none', minHeight: '30px', padding: '0 10px' }}
                title={`${timeLabel(r.at)}进过`}
              >
                {r.name || `房间 ${r.id}`}
              </a>
            ))}
          </div>
        ) : null}
      </form>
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
                {r.teamSizes[0]}v{r.teamSizes[1]} · {r.status === 'playing' ? '对局中' : '等待中'} {r.seated[0] + r.seated[1]}/{r.teamSizes[0] + r.teamSizes[1]}
              </span>
              <span class="tiny muted">观战 {r.spectators}</span>
            </span>
          </a>
        ))}
      </section>
      ) : null}

      {!lobby ? (
      <div class="row home-links" data-home-item>
        <button class="small home-link" onClick={() => setGuideOn(true)}>新手指引</button>
        <span class="muted" aria-hidden="true">·</span>
        <button class="small home-link" onClick={() => setFeedback(true)}>意见反馈</button>
        <span class="muted" aria-hidden="true">·</span>
        <button class="small home-link" onClick={() => setDownloadOpen(true)}>下载到本地</button>
      </div>
      ) : null}
      {feedback ? <FeedbackDialog onClose={() => setFeedback(false)} /> : null}
      {downloadOpen ? <DownloadAppDialog onClose={() => setDownloadOpen(false)} /> : null}
      <div class="watermark" style={{ padding: 0 }}>{site.texts.watermark}</div>
      <Presence show={!!welcome && named}>{() => <Welcome site={site} isNew={!guideSeen('home')} onClose={closeWelcome} />}</Presence>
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

/** 下载到本地 / 添加到桌面弹窗：先选安卓或苹果，安卓直链下载 APK，苹果给 Safari 手动添加引导 */
function DownloadAppDialog({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<'pick' | 'ios'>('pick');
  const isWechat = /MicroMessenger/i.test(navigator.userAgent);
  const startAndroidDownload = () => {
    const a = document.createElement('a');
    a.href = '/download/renju.apk';
    a.download = '五子棋多人混战.apk';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  return (
    <div class="overlay" style={{ alignItems: 'center', justifyContent: 'center', padding: '24px' }} onClick={onClose}>
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dl-title" onClick={(e) => e.stopPropagation()} style={{ textAlign: 'left' }}>
        <div id="dl-title" class="bold" style={{ fontSize: '18px', textAlign: 'center' }}>
          {step === 'pick' ? '添加到手机桌面' : '苹果 iPhone 添加步骤'}
        </div>
        {step === 'pick' ? (
          <>
            <span class="small muted" style={{ textAlign: 'center' }}>请选择你的手机系统</span>
            <button class="btn btn-primary btn-block" onClick={startAndroidDownload}>
              安卓 Android · 直接下载安装包
            </button>
            <button class="btn btn-block" onClick={() => setStep('ios')}>
              苹果 iPhone · 查看添加方法
            </button>
            {isWechat ? (
              <span class="tiny" style={{ color: 'var(--warn)', textAlign: 'center' }}>
                当前在微信内打开，如无法下载请点右上角「···」选「在浏览器打开」
              </span>
            ) : null}
            <button class="small home-link" style={{ alignSelf: 'center', marginTop: '4px' }} onClick={onClose}>关闭</button>
          </>
        ) : (
          <>
            <div class="stack small" style={{ gap: '8px', lineHeight: 1.5 }}>
              <div>1. 请用 <strong>Safari 浏览器</strong> 打开本网站（微信内请先点右上角「···」→「在浏览器打开」）。</div>
              <div>2. 点屏幕底部中间的 <strong>「分享」按钮</strong>（方块向上箭头）。</div>
              <div>3. 下滑点击 <strong>「添加到主屏幕」</strong>，再点右上角 <strong>「添加」</strong>。</div>
              <div class="tiny muted">添加后桌面会出现五子棋图标，打开即全屏直达，网站更新会自动同步。</div>
            </div>
            <button class="btn btn-primary btn-block" onClick={onClose}>知道了</button>
            <button class="small home-link" style={{ alignSelf: 'center' }} onClick={() => setStep('pick')}>返回重选</button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 建房弹窗（屏幕中间）：三行——规则（分类 + 规则）、人数（黑方 几人 vs 白方 几人）、时间（局时 步时 加时）；
 * 不常用的（房主执色、房间名）收在「高级设置」里。
 */
function CreateSheet({ creating, onClose, onCreate }: { creating: boolean; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const site = useSite();
  const d = site.defaults;
  const o = site.options;
  const rules = selectableRules(site);
  const groups = groupedRules(site, rules);
  const [key, setKey] = useState(d.ruleKey);
  const [color, setColor] = useState<HostColor>(d.hostColor);
  const [minutes, setMinutes] = useState(d.minutes);
  const [step, setStep] = useState(d.moveSeconds);
  const [inc, setInc] = useState(d.incrementSeconds);
  /** [黑方人数, 白方人数]（后台默认值也按黑方、白方填） */
  const [sizes, setSizes] = useState<[number, number]>(d.teamSizes);
  const [name, setName] = useState('');
  const [advanced, setAdvanced] = useState(false);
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
  const group = groups.find((g) => g.key === choice.group) ?? groups[0];
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));
  // 有开局规则时，颜色由开局过程决定，这里只选先后手
  const colorName = choice.opening === 'none' ? { random: '随机', black: '执黑', white: '执白' } : { random: '随机', black: '先手', white: '后手' };
  const max = Math.min(MAX_TEAM_SIZE, o.maxTeamSize);
  const submit = () => {
    // 房主进房后自动坐 0 队；0 队是否先手（黑方）由执色决定
    const firstTeam = color === 'black' ? 0 : color === 'white' ? 1 : Math.random() < 0.5 ? 0 : 1;
    const teamSizes: [number, number] = firstTeam === 0 ? [sizes[0], sizes[1]] : [sizes[1], sizes[0]];
    onCreate({ name: name.trim(), teamSizes, rule: choice.rule, opening: choice.opening, firstTeam, clock: { gameSeconds: minutes * 60, moveSeconds: step, incrementSeconds: inc }, autoStart: d.autoStartInvite, undoLimit: d.undoLimit, chatMode: d.chatMode });
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog create-dialog" role="dialog" aria-modal="true" aria-label="创建房间" onClick={(e) => e.stopPropagation()} onChange={() => setTouched(true)}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>创建房间</span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>取消</button>
        </div>
        <div class="cs-row" data-guide="create-rules">
          <span class="cs-label">规则</span>
          <Pick label="规则分类" value={group?.key ?? ''} options={groups.map((g) => [g.key, g.name])} onChange={(g) => setKey(groups.find((x) => x.key === g)?.rules[0]?.key ?? key)} wide />
          <Pick label="规则" value={choice.key} options={(group?.rules ?? rules).map((r) => [r.key, r.name === r.group ? '普通' : r.name])} onChange={setKey} wide />
          <RuleHelpButton ruleKey={choice.key} />
        </div>
        <div class="cs-row" data-guide="create-size">
          <span class="cs-label">人数</span>
          {([0, 1] as const).map((t) => (
            <Fragment key={t}>
              {t === 1 ? <span class="muted cs-vs">vs</span> : null}
              <span class="cs-side">{t === 0 ? '黑方' : '白方'}</span>
              <Pick
                label={t === 0 ? '黑方人数' : '白方人数'}
                value={sizes[t]}
                options={Array.from({ length: max }, (_, i) => [i + 1, `${i + 1}人`] as [number, string])}
                onChange={(n) => setSizes((old) => (t === 0 ? [n, old[1]] : [old[0], n]))}
                wide
              />
            </Fragment>
          ))}
        </div>
        <div class="cs-row">
          <span class="cs-label">时间</span>
          <span class="cs-sub">局时</span>
          <Pick label="每方局时" value={minutes} options={withCur(o.minutes, minutes).map((m) => [m, `${m}分`])} onChange={setMinutes} wide />
          <span class="cs-sub">步时</span>
          <Pick label="步时" value={step} options={withCur(o.moveSeconds, step).map((v) => [v, shortDuration(v)])} onChange={setStep} wide />
          <span class="cs-sub">加时</span>
          <Pick label="每步加时" value={inc} options={withCur(o.incrementSeconds, inc).map((v) => [v, v === 0 ? '不加' : shortDuration(v)])} onChange={setInc} wide />
        </div>
        <span class="small muted cs-desc">{choice.desc}</span>
        <button class="cs-adv" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
          高级设置 <span aria-hidden="true">{advanced ? '⌄' : '›'}</span>
        </button>
        {advanced ? (
          <div class="stack" style={{ gap: '10px' }}>
            <div class="cs-row">
              <span class="cs-label">{choice.opening === 'none' ? '房主执色' : '房主先后手'}</span>
              <Pick label="房主执色" value={color} options={(['random', 'black', 'white'] as HostColor[]).map((c) => [c, colorName[c]])} onChange={setColor} wide />
            </div>
            <div class="cs-row">
              <span class="cs-label">房间名</span>
              <input class="input grow" maxLength={ROOM_NAME_MAX} placeholder={`选填，最多 ${ROOM_NAME_MAX} 字`} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
            </div>
          </div>
        ) : null}
        <button class="btn btn-accent" style={{ minHeight: '50px' }} disabled={creating} onClick={submit}>
          {creating ? '正在创建…' : '创建房间'}
        </button>
      </div>
    </div>
  );
}
