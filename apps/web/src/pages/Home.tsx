import { useEffect, useState } from 'preact/hooks';
import { Fragment } from 'preact';
import { lazy } from 'preact/compat';
import {
  MAX_TEAM_SIZE,
  ROOM_NAME_MAX,
  selectableRules,
  shortDuration,
  stepLabel,
  type BotLevel,
  type ConfigPatch,
  type SiteConfig,
  isDuoMode,
  duoRules,
} from '@renju/core';
import { getUserId } from '../identity.ts';
import { trackedMode } from '../track.ts';
import { Logo } from '../components/Logo.tsx';
import { useNamed } from '../components/Profile.tsx';
import { Guide, guideSeen, markGuideSeen, type GuideStep } from '../components/Guide.tsx';
import { FeedbackDialog } from '../components/Settings.tsx';
import { useSite } from '../site.ts';
import { Presence } from '../components/Presence.tsx';
import { RulePicker } from '../components/RulePicker.tsx';
import { Pick } from '../components/Pick.tsx';
import { BattleTab } from './home/BattleTab.tsx';
import { HomeFront } from './home/HomeFront.tsx';
import { PracticeTab } from './home/PracticeTab.tsx';
import { LearnTab } from './home/LearnTab.tsx';
import { MeTab } from './home/MeTab.tsx';
import { RecordsPage } from './home/RecordsPage.tsx';
import { MyGamesPage } from './home/MyGamesPage.tsx';
import { FavoritesPage } from './home/FavoritesPage.tsx';
import { TabBar } from './home/TabBar.tsx';
import { SimpleCreate } from '../components/SimpleCreate.tsx';

import { useMode } from '../mode.ts';
import { parseHomePath, subPath, tabPath, type HomeRoute, type HomeTab, type MeSubPage } from './home/routes.ts';
import { go, up, useSearch } from '../nav.ts';
import { useBind } from '../components/BindEmail.tsx';
import { useSynced } from '../store/sync.ts';
import { usePathname } from 'wouter-preact/use-browser-location';
import { loadBadges, useBadges } from '../custom/api.ts';

const AccountPage = lazy(() => import('./home/AccountPage.tsx').then((m) => m.AccountPage));
const ShopPage = lazy(() => import('../economy/ShopPage.tsx').then((m) => m.ShopPage));
const PuzzlesPage = lazy(() => import('./home/PuzzlesPage.tsx').then((m) => m.PuzzlesPage));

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

/** byId：输入房间号进的。房间已解散时，输入房间号不显示历史对局（只有点链接才显示） */
function goRoom(id: string, byId = false) {
  location.href = `/r/${id}${byId ? '?via=id' : ''}`; // 整页跳转，保证转发的是房间链接
}

export function Home() {
  const route: HomeRoute = parseHomePath(usePathname());
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  /** 建房弹窗；'fun' 是从「趣味玩法」点进来 */
  const [showCreate, setShowCreate] = useState<boolean | 'fun'>(false);
  /** 首页轮播、快捷入口跳过来时带的：建房预选的规则、要不要打开输房间号 */
  const [presetRule, setPresetRule] = useState<string | null>(null);
  const [joinAsk, setJoinAsk] = useState(0);
  const search = useSearch();

  const navigate = (path: string, replace = false) => go(path, replace);

  const goTab = (tab: HomeTab) => navigate(tabPath(tab));
  const goSub = (page: MeSubPage, query = '') => navigate(`${subPath(page)}${query}`);

  useEffect(() => {
    document.title = '群弈五子棋';
    // 旧的 /?lobby=1 直接去好友对战
    if (location.pathname === '/' && new URLSearchParams(location.search).get('lobby') === '1') {
      go('/battle', true);
    }
  }, []);

  // /battle?create=1&rule=… 直接打开建房（预选规则），/battle?join=1 直接打开输房间号，/battle?master=1 直接开一间对面坐着大师的 1 对 1 房间；打开后把参数去掉，返回不会再弹
  useEffect(() => {
    if (route.kind !== 'tab' || route.tab !== 'battle') return;
    const q = new URLSearchParams(search);
    if (q.get('create') === '1') {
      setPresetRule(q.get('rule'));
      setShowCreate(true);
    } else if (q.get('join') === '1') setJoinAsk((n) => n + 1);
    else if (q.get('master') === '1') void create({ teamSizes: [1, 1] }, 5);
    else return;
    go('/battle', true);
  }, [route.kind === 'tab' ? route.tab : route.page, search]);

  const create = async (config: ConfigPatch, bot?: BotLevel) => {
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: getUserId(), config, bot, uiMode: trackedMode() ?? undefined }),
      });
      const data = (await res.json()) as { roomId?: string; error?: string };
      if (!res.ok || !data.roomId) throw new Error(data.error === 'rate-limit' ? '创建太频繁，请稍后再试' : '创建失败，请重试');
      goRoom(data.roomId);
    } catch (e) {
      setError((e as Error).message);
      setCreating(false);
    }
  };

  const site = useSite();
  const synced = useSynced();
  /** 绑好邮箱后加一，「我的」重新读 */
  const [bound, setBound] = useState(0);
  const [bindTip, askBind] = useBind(() => {
    setBound((n) => n + 1);
    void loadBadges();
  });
  const mode = useMode(site);
  const badges = useBadges();
  useEffect(() => {
    if (mode !== 'simple') void loadBadges();
  }, [mode]);
  const [guideOn, setGuideOn] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const named = useNamed();
  const [welcome, setWelcome] = useState(false);
  /** 第一次来：不弹公告，直接进首页 */
  const [firstVisit] = useState(() => !guideSeen('home') && !announceSeen());
  const ann = site.texts.announcement;
  useEffect(() => {
    if (!ann.title || announceSeen() >= ann.version) return;
    if (firstVisit) markAnnounceSeen(ann.version);
    else setWelcome(true);
  }, [ann.version, ann.title]);

  const startGuide = () => {
    goTab('battle');
    setShowCreate(false);
    setGuideOn(true);
  };

  const closeWelcome = (guide: boolean) => {
    markAnnounceSeen(ann.version);
    if (!guide) markGuideSeen('home');
    setWelcome(false);
    if (guide) startGuide();
  };

  const guideSteps: GuideStep[] = [
    {
      target: 'create',
      chapter: '建房',
      title: '创建房间',
      onEnter: () => {
        setShowCreate(false);
        goTab('battle');
      },
      body: <>想和朋友下，就点这里「创建房间」。建好后把链接发给朋友，对方点开就能坐下。</>,
    },
    {
      target: ['create-rules', 'create-size'],
      union: true,
      chapter: '建房',
      title: '选好怎么下',
      onEnter: () => {
        goTab('battle');
        setShowCreate(true);
      },
      body: (
        <>
          <b>规则</b>：先选分类（无禁手、有禁手…）再选具体规则，下面有一句说明。<b>人数</b>：黑方几人对白方几人，默认 1 对 1。再往下是局时、步时和加时，执色和房间名在「高级设置」里。
          <br />
          拿不准就直接点「创建房间」，默认就能下，进房后房主还能改。
        </>
      ),
    },
    {
      target: 'join',
      chapter: '加入',
      title: '加入朋友的房间',
      onEnter: () => {
        setShowCreate(false);
        goTab('battle');
      },
      body: <>朋友发来的链接直接点开就行；也可以在这里输入 6 位房间号。下面「开放房间」里能看到正在下的局，进去就能观战。</>,
    },
    {
      target: 'settings',
      chapter: '设置',
      title: '觉得乱？在这里关掉特效',
      onEnter: () => setShowCreate(false),
      body: (
        <>
          右上角的<b>齿轮</b>是设置：「棋盘与界面」里有主题、棋子序号、坐标和单机落子，声音也在这里。点<b>「特效与聊天」</b>可以关掉落子、表情、道具特效、语音、弹幕和结算动画；「屏蔽的人」里可以取消屏蔽。房间里右上角也有同一个齿轮。
        </>
      ),
    },
  ];

  // 简易模式没有底部 tab：只有对战页
  const tab: HomeTab = mode === 'simple' ? 'battle' : route.kind === 'tab' ? route.tab : 'me';
  if (route.kind === 'sub' && mode !== 'simple') {
    const back = () => up(tabPath('me'));
    if (route.page === 'records') return <RecordsPage onBack={back} />;
    if (route.page === 'account') return <AccountPage onBack={back} />;
    if (route.page === 'shop') return site.economy.enabled ? <ShopPage onBack={back} /> : null;
    if (route.page === 'puzzles') return <PuzzlesPage onBack={back} />;
    if (route.page === 'games') return <MyGamesPage key={synced} onBack={back} />;
    return <FavoritesPage key={synced} onBack={back} />;
  }

  return (
    <div class={`page home-page-shell${tab === 'battle' ? ' bt-shell' : ''}${mode === 'simple' ? ' bt-dark' : ''}`}>
      {bindTip}
      {tab === 'battle' ? (
        <BattleTab
          site={site}
          creating={creating}
          error={error}
          joinAsk={joinAsk}
          onOpenCreate={() => setShowCreate(true)}
          onOpenDuo={() => setShowCreate('fun')}
          onJoinRoom={goRoom}
        />
      ) : null}
      {tab === 'home' ? <HomeFront site={site} /> : null}
      {tab === 'practice' ? <PracticeTab site={site} /> : null}
      {tab === 'learn' ? <LearnTab /> : null}
      {tab === 'me' ? (
        <MeTab
          key={`${synced}.${bound}`}
          site={site}
          onOpenSub={goSub}
          onBind={() => void askBind('device')}
          onStartGuide={startGuide}
          onOpenFeedback={() => setFeedback(true)}
          onOpenDownload={() => setDownloadOpen(true)}
        />
      ) : null}

      {mode === 'simple' ? null : <TabBar active={tab} onSelect={goTab} learn={site.web.features.learn} dot={badges.toReview + badges.newResults > 0} />}

      <Presence show={!!showCreate}>
        {() =>
          mode === 'simple' ? (
            <SimpleCreate creating={creating} fun={showCreate === 'fun'} onClose={() => setShowCreate(false)} onCreate={create} />
          ) : (
            <CreateSheet
              creating={creating}
              fun={showCreate === 'fun'}
              preset={presetRule}
              onClose={() => {
                setShowCreate(false);
                setPresetRule(null);
              }}
              onCreate={create}
            />
          )
        }
      </Presence>
      {feedback ? <FeedbackDialog onClose={() => setFeedback(false)} /> : null}
      {downloadOpen ? <DownloadAppDialog onClose={() => setDownloadOpen(false)} /> : null}
      <Presence show={welcome && named}>{() => <Welcome site={site} isNew={!guideSeen('home')} onClose={closeWelcome} />}</Presence>
      {guideOn ? (
        <Guide
          name="home"
          steps={guideSteps}
          chapters={['建房', '加入', '设置']}
          finishLabel="知道了"
          onClose={() => {
            setGuideOn(false);
            setShowCreate(false);
          }}
        />
      ) : null}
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
            {a.title || '欢迎来到群弈五子棋'}
          </span>
        </div>
        {a.body ? <div class="welcome-body">{a.body}</div> : null}
        <button class="btn btn-primary btn-block" autoFocus onClick={() => onClose(true)}>
          {isNew ? '看新手引导（30 秒）' : '再看一遍新手引导'}
        </button>
        <button class="btn btn-block" onClick={() => onClose(false)}>
          跳过，直接开始
        </button>
        <span class="tiny muted" style={{ textAlign: 'center' }}>「我的」→「帮助与反馈」里随时可以再看</span>
      </div>
    </div>
  );
}

/** 下载到本地 / 添加到桌面弹窗：先选安卓或苹果，安卓直链下载 APK，苹果给 Safari 手动添加引导 */
function DownloadAppDialog({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<'pick' | 'ios'>('pick');
  const startAndroidDownload = () => {
    const a = document.createElement('a');
    a.href = '/download/renju.apk';
    a.download = '群弈五子棋.apk';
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
 * 建房弹窗（屏幕中间），分两栏：
 * 「预设」是后台配的几套 1 对 1（规则 + 时间），点一下就建房；
 * 「完整」三行——规则（分类 + 规则）、人数（黑方 几人 vs 白方 几人）、时间（局时 步时 加时），
 * 不常用的（房主执色、房间名）收在「高级设置」里。搅局的人数是固定的，只选时间。
 * 有能用的预设就先停在「预设」；fun（打开时停在搅局）或带了预选规则时停在「完整」
 */
function CreateSheet({ creating, fun, preset, onClose, onCreate }: { creating: boolean; fun: boolean; preset: string | null; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const site = useSite();
  const d = site.defaults;
  const o = site.options;
  const normal = selectableRules(site);
  const rules = [...duoRules(site.duo), ...normal];
  const presets = d.presets.flatMap((p) => {
    const r = normal.find((x) => x.key === p.ruleKey);
    return r ? [{ ...p, rule: r }] : [];
  });
  const [tab, setTab] = useState<'preset' | 'full'>(fun || preset || !presets.length ? 'full' : 'preset');
  const [key, setKey] = useState<string>(fun ? (site.duo.modes[0] ?? d.ruleKey) : (preset ?? d.ruleKey));
  const [picks, setPicks] = useState<string[] | undefined>(undefined);
  const duo = isDuoMode(key) ? key : null;
  /** 搅局的默认时间和普通玩法不一样，互换时跟着换 */
  const time = duo ? site.duo : d;
  const pickKey = (k: string) => {
    setKey(k);
    if (isDuoMode(k) === !!duo) return;
    setMinutes(isDuoMode(k) ? site.duo.minutes : d.minutes);
    setStep(isDuoMode(k) ? site.duo.moveSeconds : d.moveSeconds);
  };
  const [color, setColor] = useState<HostColor>(d.hostColor);
  const [minutes, setMinutes] = useState(time.minutes);
  const [step, setStep] = useState(time.moveSeconds);
  const [inc, setInc] = useState(d.incrementSeconds);
  const [undo, setUndo] = useState(d.undoLimit);
  const [sizes, setSizes] = useState<[number, number]>(d.teamSizes);
  const [name, setName] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) return;
    setColor(d.hostColor);
    setMinutes(time.minutes);
    setStep(time.moveSeconds);
    setInc(d.incrementSeconds);
    setSizes(d.teamSizes);
    setUndo(d.undoLimit);
    if (!fun) setKey(preset ?? d.ruleKey);
  }, [d]);
  const choice = rules.find((c) => c.key === key) ?? normal[0] ?? site.rules[0]!;
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));
  const colorName = choice.opening === 'none' ? { random: '随机', black: '执黑', white: '执白' } : { random: '随机', black: '先手', white: '后手' };
  const max = Math.min(MAX_TEAM_SIZE, o.maxTeamSize);
  const pickFirst = () => (color === 'black' ? 0 : color === 'white' ? 1 : Math.random() < 0.5 ? 0 : 1);
  const createPreset = (p: (typeof presets)[number]) =>
    onCreate({
      name: '',
      teamSizes: [1, 1],
      rule: p.rule.rule,
      opening: p.rule.opening,
      firstTeam: pickFirst(),
      clock: { gameSeconds: p.minutes * 60, moveSeconds: p.moveSeconds, incrementSeconds: p.incrementSeconds },
      autoStart: d.autoStartInvite,
      undoLimit: d.undoLimit,
      chatMode: d.chatMode,
    });
  const submit = () => {
    const clock = { gameSeconds: minutes * 60, moveSeconds: step, incrementSeconds: inc };
    if (duo) return onCreate({ name: name.trim(), duo, clock, firstTeam: 0, autoStart: d.autoStartInvite });
    const firstTeam = pickFirst();
    const teamSizes: [number, number] = firstTeam === 0 ? [sizes[0], sizes[1]] : [sizes[1], sizes[0]];
    onCreate({
      name: name.trim(),
      teamSizes,
      rule: choice.rule,
      opening: choice.opening,
      ...(picks ? { picks } : {}),
      firstTeam,
      clock,
      autoStart: d.autoStartInvite,
      undoLimit: undo,
      chatMode: d.chatMode,
    });
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog create-dialog" role="dialog" aria-modal="true" aria-label="创建房间" onClick={(e) => e.stopPropagation()} onChange={() => setTouched(true)}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>创建房间</span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>取消</button>
        </div>
        {presets.length ? (
          <div class="cs-tabs" role="tablist" aria-label="建房方式">
            <button role="tab" aria-selected={tab === 'preset'} class={tab === 'preset' ? 'on' : ''} onClick={() => setTab('preset')}>预设</button>
            <button role="tab" aria-selected={tab === 'full'} class={tab === 'full' ? 'on' : ''} onClick={() => setTab('full')}>完整</button>
          </div>
        ) : null}
        {tab === 'preset' ? (
          <div class="cs-presets">
            {presets.map((p, i) => (
              <button key={i} class="cs-preset" disabled={creating} onClick={() => createPreset(p)}>
                <b>{p.name}</b>
                <span>{p.rule.name} · {p.minutes}分 · 步时{stepLabel(p.moveSeconds)}{p.incrementSeconds ? ` · 加${shortDuration(p.incrementSeconds)}` : ''}</span>
              </button>
            ))}
            <span class="small muted cs-desc">1 对 1，点一下就建好房间{creating ? '，正在创建…' : ''}</span>
          </div>
        ) : <>
        <RulePicker
          site={site}
          rules={rules}
          value={choice.key}
          picks={picks}
          onPick={(r) => {
            setTouched(true);
            pickKey(r.key);
          }}
          onPicks={(p) => {
            setTouched(true);
            setPicks(p);
          }}
        />
        <div class="cs-row" data-guide="create-size">
          <span class="cs-label">人数</span>
          {duo ? <span class="bold">{duo === 'stir' ? '2人 vs 2人' : '2人 vs 机器人'}</span> : ([0, 1] as const).map((t) => (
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
          <Pick label="步时" value={step} options={withCur(duo ? o.moveSeconds.filter(Boolean) : o.moveSeconds, step).map((v) => [v, stepLabel(v)])} onChange={setStep} wide />
          {duo ? null : <><span class="cs-sub">加时</span>
          <Pick label="每步加时" value={inc} options={withCur(o.incrementSeconds, inc).map((v) => [v, v === 0 ? '不加' : shortDuration(v)])} onChange={setInc} wide /></>}
        </div>
        <span class="small muted cs-desc">{choice.desc}</span>
        <button class="cs-adv" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
          高级设置 <span aria-hidden="true">{advanced ? '⌄' : '›'}</span>
        </button>
        {advanced ? (
          <div class="stack" style={{ gap: '10px' }}>
            {duo ? null : <><div class="cs-row">
              <span class="cs-label">{choice.opening === 'none' ? '房主执色' : '房主先后手'}</span>
              <Pick label="房主执色" value={color} options={(['random', 'black', 'white'] as HostColor[]).map((c) => [c, colorName[c]])} onChange={setColor} wide />
            </div>
            <div class="cs-row">
              <span class="cs-label">悔棋次数</span>
              <Pick label="悔棋次数" value={undo} options={Array.from({ length: o.maxUndo + 1 }, (_, n) => [n, n ? `每局每队 ${n} 次` : '不能悔棋'] as [number, string])} onChange={setUndo} wide />
            </div></>}
            <div class="cs-row">
              <span class="cs-label">房间名</span>
              <input class="input grow" maxLength={ROOM_NAME_MAX} placeholder={`选填，最多 ${ROOM_NAME_MAX} 字`} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
            </div>
          </div>
        ) : null}
        <button class="btn btn-accent" style={{ minHeight: '50px' }} disabled={creating} onClick={submit}>
          {creating ? '正在创建…' : '创建房间'}
        </button>
        </>}
      </div>
    </div>
  );
}
