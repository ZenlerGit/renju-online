import { render } from 'preact';
import './styles.css';
import { loadSite } from './site.ts';
import { preloadWhenIdle } from './engine/files.ts';
import { ensureAccount } from './identity.ts';

const boardSkins = new Set(['pine', 'jade', 'sunset', 'midnight']);
const applyBoardSkin = (value: string | null) => {
  document.documentElement.dataset.skin = boardSkins.has(value ?? '') ? value! : 'pine';
};
applyBoardSkin(localStorage.getItem('renju.board-skin'));
window.addEventListener('storage', (event) => {
  if (event.key === 'renju.board-skin') applyBoardSkin(event.newValue);
});
// 自己没选过主题：用后台定的默认主题（取到站点配置后换上）
if (!localStorage.getItem('renju.board-skin')) void loadSite().then((s) => !localStorage.getItem('renju.board-skin') && applyBoardSkin(s.defaults.view.skin));

// 静默注册游客账号，拿设备钥匙（不弹窗、不阻塞渲染）
if (!/^\/(manage|debug)\b/.test(location.pathname)) void ensureAccount();
/** 残局页：做题要快，不在后台补下引擎、不接着跑整盘分析（三手胜做题时自己按需下引擎） */
const quietPage = /^\/(endgame|vcf)\/?$/.test(location.pathname);
// AI 在玩家自己的设备上算：页面加载完、空闲以后在后台把引擎和全部权重下好，不提示
if (!quietPage) preloadWhenIdle();
import { Home } from './pages/Home.tsx';
import { RoomPage } from './pages/Room.tsx';
import { NicknameGate } from './components/NicknameGate.tsx';
import { ActiveRoomFloat } from './components/ActiveRoomFloat.tsx';
import { AnalysisBadge } from './components/AnalysisBadge.tsx';
import { resumeGameAnalysis, runningJob } from './engine/gameAnalysis.ts';
import { debugLoadTiming, debugProbe, enableDebug } from './engine/debug.ts';
import { EngineDebug } from './components/EngineDebug.tsx';
import { lazy, Suspense } from 'preact/compat';
import { Route, Router, Switch, useLocation } from 'wouter-preact';
import { useNavLocation } from './nav.ts';

/**
 * 全站一个路由（wouter-preact），站内换页不刷新，跳转和返回都走 nav.ts。
 * 进入房间用整页打开（location.href / 普通链接），保证微信里「···转发」出去的就是房间链接
 * （iPhone 微信转发的是最初打开的网址）。后台、复盘、残局、调试台的代码单独打包，用到才下载。
 */
const AdminPage = lazy(() => import('./pages/Admin.tsx').then((m) => m.AdminPage));
const StudyPage = lazy(() => import('./pages/StudyPage.tsx').then((m) => m.StudyPage));
const EndgamePage = lazy(() => import('./pages/EndgamePage.tsx').then((m) => m.EndgamePage));
const RoomDebugPage = lazy(() => import('./pages/RoomDebug.tsx').then((m) => m.RoomDebugPage));

/** 返回房间的悬浮窗：后台、调试台、房间页不显示 */
function Float() {
  const [path] = useLocation();
  return /^\/(manage|debug|r\/)/.test(path) ? null : <ActiveRoomFloat />;
}

function App() {
  return (
    <Router hook={useNavLocation}>
      <Suspense fallback={null}>
        <Switch>
          {/* 管理后台：不经过昵称门 */}
          <Route path="/manage" component={AdminPage} />
          {/* 复盘推演：自己导入、摆变化、AI 分析；不用起昵称 */}
          <Route path="/study" component={StudyPage} />
          {/* 残局：VCF、三手胜、PK */}
          <Route path="/endgame" component={EndgamePage} />
          <Route path="/vcf" component={EndgamePage} />
          {/* 房间布局调试台：本地随便开；线上要先登录 /manage 后台（页面里检查） */}
          <Route path="/debug/room" component={RoomDebugPage} />
          {/* 房间：先进房间看到页面，没起过名字在房间里弹起名框（Room.tsx） */}
          <Route path={/^\/r\/(?<id>\d{6})\/?$/}>{(p: { id: string }) => <RoomPage roomId={p.id} />}</Route>
          <Route>
            <NicknameGate>
              <Home />
            </NicknameGate>
          </Route>
        </Switch>
      </Suspense>
      <Float />
    </Router>
  );
}

const root = document.getElementById('app')!;

// 整盘分析挂在整个网页上：接着算上次没算完的；右上角的小标单独画在 body 上，哪个页面都在
if (!/^\/(manage|debug)\b/.test(location.pathname)) {
  if (!quietPage) resumeGameAnalysis();
  const badge = document.createElement('div');
  document.body.appendChild(badge);
  render(<AnalysisBadge />, badge);
  // 后台开了「调试模式」才出调试面板、才往服务器发日志
  void loadSite().then((s) => {
    if (!s.bots.debugMode) return;
    enableDebug(true);
    // 先测这次打开的速度，测完再做会下载文件的引擎检查，免得互相干扰
    void debugLoadTiming(() => !!runningJob()).then(() => debugProbe());
    const dbg = document.createElement('div');
    document.body.appendChild(dbg);
    render(<EngineDebug />, dbg);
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
        body: JSON.stringify({ userId: userId && /^[\w-]{8,64}$/.test(userId) ? userId : undefined, nickname: nickname ?? undefined, path: location.pathname, client }),
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    /* 隐私模式忽略 */
  }
}
