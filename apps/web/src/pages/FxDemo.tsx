import { useEffect, useRef, useState } from 'preact/hooks';
import { createFxPlayer, type FxPlayer } from '../fx/player.ts';
import { parseRecipe } from '../fx/recipe.ts';
import firework from '../fx/recipes/firework.json';
import sakura from '../fx/recipes/sakura.json';
import snow from '../fx/recipes/snow.json';
import confetti from '../fx/recipes/confetti.json';

const PROPS = [
  { id: 'firework', name: '烟花', recipe: parseRecipe(firework) },
  { id: 'sakura', name: '樱花', recipe: parseRecipe(sakura) },
];

// 双击空白处放的节日配方
const FESTIVALS = [
  { id: 'snow', name: '雪花', recipe: parseRecipe(snow) },
  { id: 'confetti', name: '彩带', recipe: parseRecipe(confetti) },
  { id: 'firework', name: '烟花', recipe: PROPS[0]!.recipe },
];

/** 等待互动道具原型：对方回合才能点，轮到自己渐隐；不接商城、支付、账号 */
export function FxDemo() {
  const hostRef = useRef<HTMLDivElement>(null);
  const player = useRef<FxPlayer | null>(null);
  const timer = useRef(0);
  const [prop, setProp] = useState('firework');
  const [fest, setFest] = useState('snow');
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const [oppTurn, setOppTurn] = useState(true);
  const [info, setInfo] = useState('');

  useEffect(() => {
    const r = new URLSearchParams(location.search).get('r');
    const p = createFxPlayer(hostRef.current!, { renderer: r === 'canvas2d' ? 'canvas2d' : 'auto' });
    player.current = p;
    (window as unknown as { fxPlayer: FxPlayer }).fxPlayer = p;
    const t = setInterval(() => setInfo(`${p.kind} ${p.stats.fps}fps 档位${p.stats.quality} 粒子${p.stats.particles}`), 500);
    return () => { clearInterval(t); clearTimeout(timer.current); p.destroy(); };
  }, []);

  const setTurn = (opp: boolean) => {
    setOppTurn(opp);
    clearTimeout(timer.current);
    if (!opp) player.current?.fadeOut();
  };
  const startOpp = () => {
    setTurn(true);
    timer.current = window.setTimeout(() => setTurn(false), 8000);
  };
  const tap = (e: PointerEvent) => {
    if (!oppTurn) return;
    player.current?.play(PROPS.find((p) => p.id === prop)!.recipe, e.clientX, e.clientY);
  };

  // 双击：棋盘格和按钮上不触发，其余背景、顶栏、聊天区都算空白处
  const blankTap = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-board],button')) return;
    const l = lastTap.current;
    const now = e.timeStamp;
    if (now - l.t < 320 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 40) {
      lastTap.current = { t: 0, x: 0, y: 0 };
      if (oppTurn) player.current?.play(FESTIVALS.find((f) => f.id === fest)!.recipe, e.clientX, e.clientY);
    } else lastTap.current = { t: now, x: e.clientX, y: e.clientY };
  };

  return (
    <div onPointerDown={blankTap} style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#2b2118', color: '#fff', touchAction: 'manipulation' }}>
      <div style={{ padding: '8px 12px', fontSize: 13 }}>{oppTurn ? '对方思考中：点棋盘放特效' : '轮到你了'} · {info}</div>
      <div ref={hostRef} />
      <div
        data-board
        onPointerDown={tap}
        style={{ flex: 1, margin: 8, background: '#d9a85b', backgroundImage: 'linear-gradient(#0003 1px,transparent 1px),linear-gradient(90deg,#0003 1px,transparent 1px)', backgroundSize: '6.66% 6.66%', borderRadius: 6 }}
      />
      <div style={{ padding: '6px 12px', fontSize: 12, background: '#0004', margin: '0 8px' }}>聊天区（占位）：空白处双击放节日特效</div>
      <div style={{ display: 'flex', gap: 6, padding: '6px 8px 0', alignItems: 'center', fontSize: 13 }}>
        节日：
        {FESTIVALS.map((f) => (
          <button key={f.id} onClick={() => setFest(f.id)} style={{ padding: '6px 10px', outline: fest === f.id ? '2px solid #ffd76a' : 'none' }}>{f.name}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, padding: 8, alignItems: 'center' }}>
        {PROPS.map((p) => (
          <button key={p.id} disabled={!oppTurn} onClick={() => setProp(p.id)} style={{ padding: '8px 14px', opacity: oppTurn ? 1 : 0.4, outline: prop === p.id ? '2px solid #ffd76a' : 'none' }}>
            {p.name}
          </button>
        ))}
        <button onClick={startOpp} style={{ marginLeft: 'auto', padding: '8px 10px' }}>对方回合 8 秒</button>
        <button onClick={() => setTurn(!oppTurn)} style={{ padding: '8px 10px' }}>{oppTurn ? '轮到我' : '轮到对方'}</button>
      </div>
    </div>
  );
}
