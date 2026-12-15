import { useEffect } from 'preact/hooks';
import { playResult } from '../sound.ts';

/**
 * 对局结束的结算动画（约 2 秒，点一下跳过）：
 * - 赢：金色“胜利”印章砸下来 + 彩纸从两侧喷出 + 光芒转动
 * - 输：灰色“惜败”印章轻轻落下，背景压暗
 * - 观众 / 和棋：获胜队颜色的大字 + 少量彩纸
 */
export function ResultFx({ mood, title, sub, color, onDone }: { mood: 'win' | 'lose' | 'neutral'; title: string; sub: string; color: string; onDone: () => void }) {
  useEffect(() => {
    playResult(mood === 'win' ? 'win' : mood === 'lose' ? 'lose' : 'draw');
    const t = window.setTimeout(onDone, mood === 'lose' ? 1800 : 2200);
    return () => window.clearTimeout(t);
  }, []);
  const n = mood === 'win' ? 46 : mood === 'neutral' ? 22 : 0;
  const colors = mood === 'win' ? ['#f5b301', '#e5242b', '#1f8a5b', '#2f6fdb', '#ff7ab6', '#ffd75e'] : [color, '#f5b301', '#ffffff'];
  const bits = Array.from({ length: n }, (_, i) => {
    const left = i % 2 === 0;
    const ang = (left ? -1 : 1) * (20 + Math.random() * 55);
    const dist = 160 + Math.random() * 260;
    const rad = (ang * Math.PI) / 180;
    return {
      key: i,
      style: {
        left: left ? '4%' : '96%',
        background: colors[i % colors.length],
        width: `${6 + Math.random() * 6}px`,
        height: `${8 + Math.random() * 8}px`,
        borderRadius: i % 3 === 0 ? '50%' : '2px',
        ['--dx' as string]: `${Math.abs(Math.sin(rad)) * dist * (left ? 1 : -1)}px`,
        ['--dy' as string]: `${-Math.cos(rad) * dist}px`,
        ['--rot' as string]: `${Math.random() * 720 - 360}deg`,
        animationDelay: `${0.25 + Math.random() * 0.25}s`,
        animationDuration: `${1.4 + Math.random() * 0.6}s`,
      },
    };
  });
  return (
    <div class={`rfx rfx-${mood}`} style={{ ['--team' as string]: color }} onClick={onDone} role="status" aria-live="assertive">
      <div class="rfx-dim" />
      {mood === 'win' ? <div class="rfx-rays" /> : null}
      <div class="rfx-stamp">
        <span class="rfx-title">{title}</span>
        <span class="rfx-sub">{sub}</span>
      </div>
      {bits.map((b) => (
        <i key={b.key} class="rfx-bit" style={b.style} />
      ))}
    </div>
  );
}
