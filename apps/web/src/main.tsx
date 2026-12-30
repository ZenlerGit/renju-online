import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './styles.css';
import { loadSite, loadSiteExtra, useSite } from './site.ts';
import { checkAccount, ensureAccount, getLogin } from './identity.ts';
import { checkLogin } from './account.ts';
import { startSync } from './store/sync.ts';
import { trackedMode } from './track.ts';
import { readSplashTrace, webSplash } from './splash.ts';
import { installAppShare } from './appShare.ts';

// 安卓 App 里分享走系统分享面板：先装好 navigator.share，各处分享按钮照常用
installAppShare();

// 棋盘主题先按本机存的显示（没存过用暖木），取到站点配置后由 usePrefSync 按模式和后台默认值换上
document.documentElement.dataset.skin = localStorage.getItem('renju.board-skin') ?? 'pine';

webSplash();

// 静默注册游客账号，拿设备钥匙（不弹窗、不阻塞渲染）；登录了的看登录还算不算数，再同步
if (!/^\/(manage|debug)\b/.test(location.pathname)) {
  if (getLogin()) void checkLogin().then((ok) => (ok ? startSync() : ensureAccount().then(() => location.reload())));
  else void checkAccount();
}
import { Home } from './pages/Home.tsx';
import { RoomPage } from './pages/Room.tsx';
import { NewPlayerGate } from './components/PickMode.tsx';
import { AppUpdateGate } from './components/AppUpdateGate.tsx';
import { AnalysisBadge } from './components/AnalysisBadge.tsx';
import { OpenBar } from './components/OpenBar.tsx';
import { resumeGameAnalysis, runningJob } from './engine/gameAnalysis.ts';
import { debugLoadTiming, debugNote, debugProbe, debugStart, deviceDebugOn, enableDebug } from './engine/debug.ts';
import { syncEngineDebugPanel } from './components/EngineDebug.tsx';
import { lazy, Suspense } from 'preact/compat';
import { Route, Router, Switch } from 'wouter-preact';
import { useNavLocation } from './nav.ts';
import { usePrefSync } from './prefs.ts';

/**
 * 全站一个路由（wouter-preact），站内换页不刷新，跳转和返回都走 nav.ts。
 * 进入房间用整页打开（location.href / 普通链接），保证微信里「···转发」出去的就是房间链接
 * （iPhone 微信转发的是最初打开的网址）。后台、复盘、残局、调试台的代码单独打包，用到才下载。
 */
const AdminPage = lazy(() => import('./pages/Admin.tsx').then((m) => m.AdminPage));
const StudyPage = lazy(() => import('./pages/StudyPage.tsx').then((m) => m.StudyPage));
const LearnPages = lazy(() => import('./learn/pages.tsx').then((m) => m.LearnPages));
const EndgamePage = lazy(() => import('./pages/EndgamePage.tsx').then((m) => m.EndgamePage));
const CustomPages = lazy(() => import('./custom/pages.tsx').then((m) => m.CustomPages));
const RoomDebugPage = lazy(() => import('./pages/RoomDebug.tsx').then((m) => m.RoomDebugPage));
const MatchPage = lazy(() => import('./match/MatchPage.tsx').then((m) => m.MatchPage));
const NewsPage = lazy(() => import('./pages/NewsPage.tsx').then((m) => m.NewsPage));

function App() {
  const site = useSite();
  usePrefSync(site);
  const [testBadge, setTestBadge] = useState(false);
  useEffect(() => void loadSiteExtra().then((x) => setTestBadge(x.testBadge === true)), []);
  return (
    <AppUpdateGate>
      {testBadge ? <div aria-label="测试站" style={{ position: 'fixed', top: '6px', left: '6px', zIndex: 9999, pointerEvents: 'none', background: '#dc2626', color: '#fff', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', padding: '2px 7px', borderRadius: '6px' }}>测试</div> : null}
    <Router hook={useNavLocation}>
      <Suspense fallback={null}>
        <Switch>
          {/* 管理后台 */}
          <Route path="/manage" component={AdminPage} />
          {/* 复盘推演：自己导入、摆变化、AI 分析 */}
          <Route path="/study" component={StudyPage} />
          {/* 学习：上课、练开局、名词、自己的谱 */}
          <Route path={/^\/learn\/.+$/} component={LearnPages} />
          {/* 残局：VCF、三手胜、PK */}
          <Route path="/endgame" component={EndgamePage} />
          <Route path="/vcf" component={EndgamePage} />
          {/* 自己出题：广场、出题、做题、批改 */}
          <Route path={/^\/(plaza|p\/(new|\d{8}(\/.*)?))\/?$/} component={CustomPages} />
          {/* 首页资讯：全部、一条的正文 */}
          <Route path={/^\/news(\/n-[0-9a-f]{12})?\/?$/} component={NewsPage} />
          {/* 匹配 */}
          <Route path="/match" component={MatchPage} />
          {/* 房间布局调试台：本地随便开；线上要先登录 /manage 后台（页面里检查） */}
          <Route path="/debug/room" component={RoomDebugPage} />
          {/* 房间 */}
          <Route path={/^\/r\/(?<id>\d{6})\/?$/}>{(p: { id: string }) => <RoomPage roomId={p.id} />}</Route>
          <Route>
            <Home />
          </Route>
        </Switch>
      </Suspense>
    </Router>
    {/* 房间页自己弹，见 Room.tsx */}
    {/^\/(manage|debug|r)\b/.test(location.pathname) ? null : <NewPlayerGate />}
    </AppUpdateGate>
  );
}

const root = document.getElementById('app')!;

// 手指长按不弹浏览器菜单；输入框、聊天消息正文、管理后台和 .selectable（要长按保存的海报、分享图）照旧，鼠标右键也照旧
document.addEventListener('contextmenu', (e) => {
  if ((e as PointerEvent).pointerType !== 'touch') return;
  if ((e.target as Element).closest?.('input, textarea, [contenteditable]:not([contenteditable="false"]), .chat-text, .selectable, .adm')) return;
  e.preventDefault();
});

/** 残局和自己出题：做题要快，不接着跑整盘分析 */
const quietPage = /^\/(endgame|vcf|plaza|p\/.*)\/?$/.test(location.pathname);
// 整盘分析挂在整个网页上：接着算上次没算完的；右上角的小标单独画在 body 上，哪个页面都在
if (!/^\/(manage|debug)\b/.test(location.pathname)) {
  if (!quietPage) resumeGameAnalysis();
  const badge = document.createElement('div');
  document.body.appendChild(badge);
  render(<AnalysisBadge />, badge);
  // 浏览器里「在 App 中打开」：放在页面最上面，不盖住页面
  const bar = document.createElement('div');
  document.body.insertBefore(bar, root);
  render(<OpenBar />, bar);
  // 后台开了「调试模式」、这台设备又在意见反馈里输过暗号：出调试条；调试条里开了的项才记、才发到服务器
  void loadSite().then((s) => {
    if (!s.bots.debugMode || !deviceDebugOn()) return;
    enableDebug(true);
    debugStart();
    readSplashTrace((t) => debugNote('splash', t));
    // 先测这次打开的速度，测完再做会下载文件的引擎检查，免得互相干扰
    void debugLoadTiming(() => !!runningJob()).then(() => debugProbe());
    syncEngineDebugPanel();
  });
}
render(<App />, root);

// 进站访问日志：每个浏览器会话上报一次（不统计管理后台和调试台）
if (!/^\/(manage|debug\/room)\/?/.test(location.pathname)) {
  try {
    const key = 'renju.visit.logged';
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1');
      const ua = navigator.userAgent;
      const client = /MicroMessenger/i.test(ua)
        ? 'wechat'
        : window.matchMedia?.('(display-mode: standalone)').matches
          ? 'pwa'
          : /; wv\)/i.test(ua)
            ? 'android'
            : 'web';
      const userId = localStorage.getItem('renju.userId');
      const nickname = localStorage.getItem('renju.nickname');
      void fetch('/api/rooms/visit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: userId && /^[\w-]{8,64}$/.test(userId) ? userId : undefined, nickname: nickname ?? undefined, path: location.pathname, client, uiMode: trackedMode() ?? undefined }),
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    /* 隐私模式忽略 */
  }
}
