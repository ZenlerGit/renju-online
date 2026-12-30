import { useMemo, useState } from 'preact/hooks';
import qrcode from 'qrcode-generator';
import { configSummary, DUO_NAMES, ruleChoiceOf, versusLabel, type GameConfig } from '@renju/core';

export const inviteUrl = (roomId: string) => `${location.origin}/r/${roomId}`;

/** 邀请标题：复制的文案第一行、微信卡片标题（document.title）、海报上的字都用这一句 */
/** 分享标题：重点放前面，「五子棋 2v2 有禁手 · 房间 123456」 */
export const inviteTitle = (roomId: string, config: GameConfig) => `五子棋 ${config.duo ? DUO_NAMES[config.duo] : `${versusLabel(config)} ${ruleChoiceOf(config).name}`} · 房间 ${roomId}`;
export const inviteText = (roomId: string, config: GameConfig) => `${inviteTitle(roomId, config)}\n点开直接加入：${inviteUrl(roomId)}`;

export const inWeChat = () => /MicroMessenger/i.test(navigator.userAgent);

/** 在安卓 App（android-shell）里打开：新版 App 的 UA 带 RenjuApp，旧版带原生引擎的 App 有 RenjuEngine */
export const inAndroidApp = () => /\bRenjuApp\b/.test(navigator.userAgent) || 'RenjuEngine' in globalThis;

/** 复制到剪贴板；不支持 clipboard API 的内置浏览器退回到 execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

// ---------- 海报 ----------

interface PosterTheme {
  name: string;
  bg: string;
  ink: string;
  sub: string;
  grid: string | null;
  black: string;
  white: string;
}

const THEMES: PosterTheme[] = [
  { name: '棋盘木色', bg: '#E9C98E', ink: '#3A2A10', sub: '#6B4E1E', grid: 'rgba(107,78,30,0.28)', black: '#1C1B19', white: '#FBF8F1' },
  { name: '墨夜金', bg: '#17161A', ink: '#E8D3A2', sub: '#B9A57A', grid: null, black: '#3A3940', white: '#F4EFE3' },
  { name: '极简黑白', bg: '#FFFFFF', ink: '#1C1B19', sub: '#6B665C', grid: null, black: '#1C1B19', white: '#F0ECE3' },
  { name: '松石绿', bg: '#2F5D4A', ink: '#F5F2EB', sub: '#CFE3D8', grid: 'rgba(245,242,235,0.12)', black: '#1C1B19', white: '#F5F2EB' },
];

const PW = 540;
const PH = 864;

/** 画一张邀请海报（PNG data URL）。二维码就是房间链接本身。 */
function drawPoster(theme: PosterTheme, roomId: string, config: GameConfig): string {
  const c = document.createElement('canvas');
  c.width = PW;
  c.height = PH;
  const g = c.getContext('2d')!;
  const font = (size: number, weight = 700) => `${weight} ${size}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
  g.fillStyle = theme.bg;
  g.fillRect(0, 0, PW, PH);
  if (theme.grid) {
    g.strokeStyle = theme.grid;
    g.lineWidth = 2;
    for (let i = 54; i < PW; i += 54) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, PH);
      g.stroke();
    }
    for (let i = 54; i < PH; i += 54) {
      g.beginPath();
      g.moveTo(0, i);
      g.lineTo(PW, i);
      g.stroke();
    }
  }
  // 几颗装饰棋子
  const stone = (x: number, y: number, color: string) => {
    g.beginPath();
    g.arc(x, y, 24, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    if (color === theme.white && theme.bg === '#FFFFFF') {
      g.strokeStyle = '#D6CFC0';
      g.lineWidth = 2;
      g.stroke();
    }
  };
  stone(PW - 66, 324, theme.black);
  stone(PW - 120, 378, theme.white);
  stone(PW - 66, 432, theme.white);
  stone(PW - 174, 324, theme.black);

  // 最显眼的：“五子棋 2v3”
  g.fillStyle = theme.ink;
  g.textBaseline = 'alphabetic';
  g.font = font(56, 900);
  g.fillText('群弈五子棋', 40, 150);
  g.font = font(150, 900);
  g.fillText(versusLabel(config), 36, 340);

  // 小字：房间号、规则、局时
  g.fillStyle = theme.sub;
  g.font = font(26, 500);
  g.fillText(`房间 ${roomId}`, 42, 420);
  g.fillText(configSummary(config), 42, 460);

  // 二维码卡片
  const q = qrcode(0, 'M');
  q.addData(inviteUrl(roomId));
  q.make();
  const n = q.getModuleCount();
  const box = 220;
  const cx = 40;
  const cy = PH - 40 - box - 20;
  g.fillStyle = '#FFFFFF';
  g.beginPath();
  // 旧版内置浏览器没有 roundRect，就画直角
  if (g.roundRect) g.roundRect(cx - 4, cy, PW - 2 * (cx - 4), box + 20, 22);
  else g.rect(cx - 4, cy, PW - 2 * (cx - 4), box + 20);
  g.fill();
  const cell = Math.floor((box - 16) / n);
  const qx = cx + 10;
  const qy = cy + 10 + Math.floor((box - cell * n) / 2);
  g.fillStyle = '#1C1B19';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect(qx + k * cell, qy + r * cell, cell, cell);
  g.fillStyle = '#1C1B19';
  g.font = font(30, 700);
  g.fillText('长按识别二维码', qx + box + 6, cy + 100);
  g.fillStyle = '#6B665C';
  g.font = font(24, 500);
  g.fillText('直接进入房间', qx + box + 6, cy + 142);
  // 水印：底部居中一行
  g.fillStyle = theme.sub;
  g.globalAlpha = 0.75;
  g.font = font(20, 700);
  g.textAlign = 'center';
  g.fillText('赫 兹 出 品 · 必 属 精 品', PW / 2, PH - 11);
  g.textAlign = 'left';
  g.globalAlpha = 1;
  return c.toDataURL('image/png');
}

function dataUrlToFile(url: string, name: string): File {
  const [head, body] = url.split(',');
  const mime = /data:([^;]+)/.exec(head!)?.[1] ?? 'image/png';
  const bin = atob(body!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: mime });
}

const ShareIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3v12M7 8l5-5 5 5" />
    <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  </svg>
);

/**
 * 分享弹窗：海报（可左右换样式）、浅色“复制链接”（文案 + 链接）、深色“分享”。
 * 浏览器里“分享”调起系统分享，发出去是海报图片；微信里改为引导：右上角发送给朋友，或长按海报发图。
 */
export function InviteDialog({ roomId, config, onClose }: { roomId: string; config: GameConfig; onClose: () => void }) {
  const [theme, setTheme] = useState(0);
  const [note, setNote] = useState('');
  const [guide, setGuide] = useState(false);
  /** 系统分享没打开时的替代办法：files = 不能发图片但能分享链接 */
  const [fallback, setFallback] = useState<null | 'none' | 'files'>(null);
  const posters = useMemo(() => THEMES.map((t) => drawPoster(t, roomId, config)), [roomId, config.teamSizes[0], config.teamSizes[1], config.rule, config.opening, config.clock.gameSeconds]);
  const poster = posters[theme]!;

  /**
   * 调起系统分享。有些手机浏览器（不少国产浏览器）接口存在但调用后什么都不做、或不支持发图片，
   * 所以：点了马上给提示；面板没真正打开（页面没被遮住、很快就“成功”或报错）就显示替代办法。
   */
  const runShare = async (data: ShareData, ifFails: 'none' | 'files') => {
    setNote('正在打开系统分享…');
    setFallback(null);
    const t0 = Date.now();
    let left = false;
    const onLeave = () => {
      left = true;
    };
    window.addEventListener('blur', onLeave);
    document.addEventListener('visibilitychange', onLeave);
    // 1.5 秒后还没离开页面、也没结果：多半没弹出面板
    let settled = false;
    const watchdog = window.setTimeout(() => {
      if (!settled && !left) setFallback(ifFails);
    }, 1500);
    try {
      await navigator.share(data);
      settled = true;
      const opened = left || Date.now() - t0 > 700;
      setNote('');
      if (!opened) setFallback(ifFails);
    } catch (e) {
      settled = true;
      const name = (e as DOMException)?.name;
      const userCancelled = name === 'AbortError' && (left || Date.now() - t0 > 700);
      setNote('');
      if (!userCancelled) setFallback(ifFails);
    } finally {
      window.clearTimeout(watchdog);
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onLeave);
    }
  };

  const share = () => {
    if (inWeChat()) {
      setGuide(true);
      return;
    }
    if (typeof navigator.share !== 'function') {
      setNote('');
      setFallback('none');
      return;
    }
    const file = dataUrlToFile(poster, `wuziqi-${roomId}.png`);
    const text = inviteText(roomId, config);
    let canFiles = false;
    try {
      canFiles = !!navigator.canShare?.({ files: [file] });
    } catch {
      canFiles = false;
    }
    if (canFiles) void runShare({ files: [file], title: inviteTitle(roomId, config), text }, 'files');
    else void runShare({ title: inviteTitle(roomId, config), text, url: inviteUrl(roomId) }, 'none');
  };

  if (guide) return <WeChatGuide poster={poster} onClose={() => setGuide(false)} />;

  const arrow = (dir: -1 | 1) => (
    <button
      class="icon-btn"
      style={{ margin: 0, flex: 'none' }}
      aria-label={dir < 0 ? '上一张海报' : '下一张海报'}
      onClick={() => setTheme((theme + dir + THEMES.length) % THEMES.length)}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
      </svg>
    </button>
  );

  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog" style={{ width: 'min(360px, 92vw)', gap: '12px', padding: '16px 14px' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="邀请好友" data-guide="share-dialog">
        <div class="row">
          <span class="bold grow" style={{ fontSize: '17px', textAlign: 'left' }}>
            邀请好友
          </span>
          <button class="icon-btn" style={{ marginRight: '-10px' }} aria-label="关闭" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div class="row" style={{ gap: '2px', justifyContent: 'center' }}>
          {arrow(-1)}
          <img class="selectable" src={poster} alt={`邀请海报（${THEMES[theme]!.name}）：${inviteTitle(roomId, config)}，长按识别二维码进入`} style={{ width: 'min(220px, 58vw)', aspectRatio: `${PW} / ${PH}`, borderRadius: '12px', boxShadow: '0 2px 10px rgba(0,0,0,0.12)' }} />
          {arrow(1)}
        </div>
        <div class="row" style={{ justifyContent: 'center', gap: '6px' }} aria-hidden="true">
          {THEMES.map((_, i) => (
            <span key={i} style={{ width: '6px', height: '6px', borderRadius: '50%', background: i === theme ? 'var(--ink)' : 'var(--line-strong)' }} />
          ))}
        </div>
        <button class="btn" data-guide="share-copy" onClick={async () => setNote((await copyText(inviteText(roomId, config))) ? '已复制，粘贴给好友就行' : '复制失败，请长按海报保存后发送')}>
          复制链接
        </button>
        <button class="btn btn-primary" style={{ minHeight: '50px' }} onClick={share} data-guide="share-send">
          <ShareIcon />
          分享
        </button>
        <span class="tiny" style={{ color: 'var(--ok)', minHeight: '16px' }} aria-live="polite">
          {note}
        </span>
        {fallback ? (
          <div class="stack small" style={{ gap: '6px', textAlign: 'left', padding: '10px 12px', borderRadius: '10px', background: 'var(--warn-bg)', color: 'var(--warn)' }} role="status">
            <span class="bold">这个浏览器没能打开系统分享，可以这样发：</span>
            <span>· 长按上面的海报，选“发送给朋友”或“保存图片”，再发到群里</span>
            <span>· 或点“复制链接”，粘贴到微信群</span>
            {fallback === 'files' ? (
              <button class="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => void runShare({ title: inviteTitle(roomId, config), text: inviteText(roomId, config), url: inviteUrl(roomId) }, 'none')}>
                改为只分享链接
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 微信里点“分享”：屏幕变暗，箭头指向右上角；下面放海报，长按可以直接发图 */
function WeChatGuide({ poster, onClose }: { poster: string; onClose: () => void }) {
  return (
    <div class="overlay" style={{ background: 'rgba(10,10,10,0.82)', flexDirection: 'column', alignItems: 'center', color: '#fff' }} onClick={onClose} role="dialog" aria-label="在微信里分享">
      <svg width="90" height="110" viewBox="0 0 90 110" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ alignSelf: 'flex-end', marginRight: '18px', marginTop: '6px' }}>
        <path d="M10 104C20 60 40 30 78 10" />
        <path d="M58 8l20 2-4 19" />
      </svg>
      <span class="bold" style={{ fontSize: '19px', marginTop: '4px' }}>
        点右上角 ··· 发送给朋友或群
      </span>
      <span style={{ fontSize: '15px', marginTop: '8px', color: '#ddd' }}>也可以长按下方海报，发送图片</span>
      <img class="selectable" src={poster} alt="邀请海报，长按可以发送或识别二维码" style={{ width: 'min(230px, 60vw)', marginTop: '22px', borderRadius: '12px' }} onClick={(e) => e.stopPropagation()} />
      <span class="small" style={{ marginTop: '16px', color: '#bbb' }}>
        点任意处关闭
      </span>
    </div>
  );
}
