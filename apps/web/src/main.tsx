import { render } from 'preact';
import './styles.css';
import { initPageFx } from './pageFx.ts';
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

initPageFx();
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

/**
 * 路由只看网址路径。进入房间用整页跳转（location.href），
 * 保证微信里“···转发”出去的就是房间链接（iPhone 微信转发的是最初打开的网址）。
 */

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
if (/^\/manage\/?$/.test(location.pathname)) {
  // 管理后台：不经过昵称门，代码单独打包，前台用户不会下载
  void import('./pages/Admin.tsx').then(({ AdminPage }) => render(<AdminPage />, root));
} else if (/^\/study\/?$/.test(location.pathname)) {
  // 复盘推演：自己导入、摆变化、AI 分析；不用起昵称
  void import('./pages/StudyPage.tsx').then(({ StudyPage }) => render(<><StudyPage /><ActiveRoomFloat /></>, root));
} else if (/^\/(endgame|vcf)\/?$/.test(location.pathname)) {
  // 残局：VCF 挑战、练习、试下与 PK 预览
  void import('./pages/EndgamePage.tsx').then(({ EndgamePage }) => render(<><EndgamePage /><ActiveRoomFloat /></>, root));
} else if (/^\/debug\/room\/?$/.test(location.pathname)) {
  // 房间布局调试台：本地随便开；线上要先登录 /manage 后台（页面里检查）
  void import('./pages/RoomDebug.tsx').then(({ RoomDebugPage }) => render(<RoomDebugPage />, root));
} else if (/^\/r\/(\d{6})\/?$/.test(location.pathname)) {
  // 房间：先进房间看到页面，没起过名字在房间里弹起名框（Room.tsx）
  render(<RoomPage roomId={/^\/r\/(\d{6})/.exec(location.pathname)![1]!} />, root);
} else {
  render(
    <>
      <NicknameGate>
        <Home />
      </NicknameGate>
      <ActiveRoomFloat />
    </>,
    root,
  );
}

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
