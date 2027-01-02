// 内置贴图画在小画布上（白色，颜色由粒子着色）；图片贴图加载好后替换
const cache = new Map<string, HTMLCanvasElement | HTMLImageElement>();

function draw(name: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.translate(32, 32);
  g.fillStyle = '#fff';
  if (name === 'petal') {
    g.beginPath();
    g.moveTo(0, -28);
    g.bezierCurveTo(26, -18, 22, 18, 0, 28);
    g.bezierCurveTo(-22, 18, -26, -18, 0, -28);
    g.fill();
  } else if (name === 'star') {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? 6 : 30;
      const a = (i * Math.PI) / 4;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.fill();
  } else if (name === 'strip') {
    g.fillRect(-14, -30, 28, 60);
  } else if (name === 'ring') {
    g.lineWidth = 6;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.arc(0, 0, 26, 0, Math.PI * 2);
    g.stroke();
  } else {
    const r = g.createRadialGradient(0, 0, 0, 0, 0, 30);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.4, 'rgba(255,255,255,0.6)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(-32, -32, 64, 64);
  }
  return c;
}

/** 取贴图源；图片地址先返回圆点，加载完成后 onLoad 回调并换成图片 */
export function getTexture(name: string, onLoad?: () => void): HTMLCanvasElement | HTMLImageElement {
  const hit = cache.get(name);
  if (hit) return hit;
  if (/^(data:|https:|\/)/.test(name)) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      cache.set(name, img);
      onLoad?.();
    };
    img.src = name;
    return getTexture('dot');
  }
  const c = draw(name);
  cache.set(name, c);
  return c;
}
