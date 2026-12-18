import { render } from 'preact';
import './styles.css';
import { initPageFx } from './pageFx.ts';
import { loadSite } from './site.ts';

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
import { Home } from './pages/Home.tsx';
import { RoomPage } from './pages/Room.tsx';
import { NicknameGate } from './components/NicknameGate.tsx';

/**
 * 路由只看网址路径。进入房间用整页跳转（location.href），
 * 保证微信里“···转发”出去的就是房间链接（iPhone 微信转发的是最初打开的网址）。
 */
function App() {
  const m = /^\/r\/(\d{6})\/?$/.exec(location.pathname);
  if (m) return <RoomPage roomId={m[1]!} />;
  return <Home />;
}

const root = document.getElementById('app')!;
if (/^\/manage\/?$/.test(location.pathname)) {
  // 管理后台：不经过昵称门，代码单独打包，前台用户不会下载
  void import('./pages/Admin.tsx').then(({ AdminPage }) => render(<AdminPage />, root));
} else if (/^\/g\/([\w-]{8,64})\/?$/.test(location.pathname)) {
  // 分享的一盘棋：只读，谁打开都是游客，不经过昵称门
  const gameId = /^\/g\/([\w-]{8,64})/.exec(location.pathname)![1]!;
  void import('./pages/GamePage.tsx').then(({ GamePage }) => render(<GamePage gameId={gameId} />, root));
} else if (/^\/study\/?$/.test(location.pathname)) {
  // 复盘推演：自己导入、摆变化、AI 分析；不用起昵称
  void import('./pages/StudyPage.tsx').then(({ StudyPage }) => render(<StudyPage />, root));
} else {
  render(
    <NicknameGate>
      <App />
    </NicknameGate>,
    root,
  );
}
