import { render } from 'preact';
import './styles.css';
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

render(
  <NicknameGate>
    <App />
  </NicknameGate>,
  document.getElementById('app')!);
