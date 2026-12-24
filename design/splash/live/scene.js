import * as THREE from './three.module.min.js';
import { RoomEnvironment } from './RoomEnvironment.js';
const phone = matchMedia('(pointer: coarse)').matches, qs_ = new URLSearchParams(location.search), W = +qs_.get('w') || (phone ? 540 : 720), H = Math.round(W / 0.45), SUB = +qs_.get('sub') || 1;
export const FPS = 60;
/** 前 1.3 秒（四人落子、转一圈）都一样，后面三种快慢。时间单位秒：文字推标志、扭一下、收到左上角 */
export const SPEEDS = {
  fast: { name: '利落', dur: 4, slogan: 1.45, name0: 1.7, push: 0.5, twist: 2.35, home: 3.2, homeDur: 0.55 },
  mid: { name: '适中', dur: 5, slogan: 1.5, name0: 1.9, push: 0.72, twist: 2.8, home: 3.95, homeDur: 0.75 },
  slow: { name: '舒缓', dur: 6, slogan: 1.55, name0: 2.1, push: 0.95, twist: 3.3, home: 4.75, homeDur: 0.95 },
};
let V = SPEEDS.mid; export const setSpeed = (k) => { V = SPEEDS[k]; };
const INK = 0x1c1b19, CREAM = 0xfbf8f1, AMBER = 0xf0a23a;
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), rr = (a, b) => a + (b - a) * rnd();
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), seg = (t, a, b) => clamp((t - a) / (b - a)), mix = (a, b, k) => a + (b - a) * k;
const smooth = (x) => x * x * (3 - 2 * x), out3 = (x) => 1 - (1 - x) ** 3, back = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
/** 最后一个人落子、换成平面标志的时间 */
const LAST = 0.92, FLAT0 = 1.28, FLAT1 = 1.4;

const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
r.setSize(W, H, false); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x120f0c); scene.fog = new THREE.Fog(0x2a1509, 60, 190);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.32;
const cam = new THREE.PerspectiveCamera(50, W / H, 0.5, 4000);
const sun = new THREE.SpotLight(0xffe0b0, 52000, 0, 0.62, 0.7, 2); sun.position.set(-62, 105, 48); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.near = 40; sun.shadow.camera.far = 240; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = 5; scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0xffd9b0, 0.4); rim.position.set(60, 40, -80); scene.add(rim);
scene.add(new THREE.HemisphereLight(0xffe9cc, 0x4a2c14, 0.75));

// ---- 棋盘 ----
const rounded = (s, rad) => { const p = new THREE.Shape(), h = s / 2; p.moveTo(-h + rad, -h); p.lineTo(h - rad, -h); p.absarc(h - rad, -h + rad, rad, -Math.PI / 2, 0); p.lineTo(h, h - rad); p.absarc(h - rad, h - rad, rad, 0, Math.PI / 2); p.lineTo(-h + rad, h); p.absarc(-h + rad, h - rad, rad, Math.PI / 2, Math.PI); p.lineTo(-h, -h + rad); p.absarc(-h + rad, -h + rad, rad, Math.PI, Math.PI * 1.5); return p; };
const slab = (s, rad, h, mat, y) => { const g = new THREE.ExtrudeGeometry(rounded(s, rad), { depth: h, bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.5, bevelOffset: -0.5, bevelSegments: 4, curveSegments: 32 }); const m = new THREE.Mesh(g, mat); m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = m.castShadow = true; scene.add(m); return m; };
slab(100, 22, 7, new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.42, metalness: 0.1 }), -8.1);
slab(84, 14, 1.2, new THREE.MeshStandardMaterial({ color: 0x5c3a1e, roughness: 0.6 }), -1.75);
{
  const S = 4096, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), k = S / 84; x.fillStyle = '#573a22'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) { const y = rnd() * S, a = rr(4, 40), f = rr(0.0003, 0.0012), ph = rnd() * 9; x.strokeStyle = rnd() < 0.5 ? `rgba(40,20,6,${rr(0.04, 0.16)})` : `rgba(214,150,86,${rr(0.02, 0.09)})`; x.lineWidth = rr(1, 9); x.beginPath(); for (let u = 0; u <= S; u += 128) x.lineTo(u, y + Math.sin(u * f + ph) * a + Math.sin(u * f * 3.1 + ph) * a * 0.3); x.stroke(); }
  x.scale(k, k); x.translate(-8, -8); x.strokeStyle = '#d9b277'; x.lineWidth = 0.55; for (let i = 0; i < 9; i++) { const v = 16 + i * 8.5; x.beginPath(); x.moveTo(16, v); x.lineTo(84, v); x.moveTo(v, 16); x.lineTo(v, 84); x.stroke(); } x.lineWidth = 1.5; x.strokeRect(16, 16, 68, 68); x.fillStyle = '#d9b277'; for (const [a, b] of [[33, 33], [67, 33], [33, 67], [50, 50]]) { x.beginPath(); x.arc(a, b, 1.5, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; const g = new THREE.ShapeGeometry(rounded(83, 13.5), 32); const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 84 + 0.5, p.getY(i) / 84 + 0.5);
  const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.48, clearcoat: 0.35, clearcoatRoughness: 0.35 })); m.rotation.x = -Math.PI / 2; m.position.y = 0.0; m.receiveShadow = true; scene.add(m);
}
const floor = new THREE.Mesh(new THREE.CircleGeometry(700, 64), new THREE.MeshStandardMaterial({ color: 0x1b1612, roughness: 0.85 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -8.2; floor.receiveShadow = true; scene.add(floor);

// ---- 棋子和小人 ----
const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.72, ...o });
const stoneMat = (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2 });
const M = { cream: stoneMat(CREAM), amber: stoneMat(AMBER), black: stoneMat(0x1d1b1a), skin: [std(0xf3c9a0), std(0xe3ad7e), std(0xc68a5c), std(0xf8d8b8)], hair: [std(0x1c1613), std(0x3a2418), std(0x5a3520), std(0x8c8278)], eye: std(0x1a1210, { roughness: 0.3 }), blush: std(0xe98d74), wood: std(0x9c6b3a), top: std(0xdcae6c), foot: std(0x33261c), cloth: [0x3f7263, 0xb8543a, 0x3d5488, 0x7d4a68, 0x6f8a4a, 0xcf8a3c, 0x4a7f94, 0xa83f45].map((c) => std(c)), creamCloth: std(0xf6efe0), amberCloth: std(0xe89a2c), gold: std(0xc9a46a, { roughness: 0.4, metalness: 0.4 }) };
const G = { stone: new THREE.SphereGeometry(1, 48, 28), ball: new THREE.SphereGeometry(1, 24, 18), hair: new THREE.SphereGeometry(1.0, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56), arm: new THREE.CapsuleGeometry(0.42, 1.7, 6, 14), body: new THREE.LatheGeometry([[0, 0], [1.9, 0], [2.0, 0.3], [1.8, 1.6], [1.45, 3.2], [1.15, 4.4], [0.7, 5.0], [0, 5.15]].map(([a, b]) => new THREE.Vector2(a, b)), 32), belt: new THREE.TorusGeometry(1.62, 0.17, 10, 36), collar: new THREE.TorusGeometry(0.86, 0.26, 10, 28), bun: new THREE.SphereGeometry(0.55, 18, 14), hat: new THREE.ConeGeometry(2.3, 1.2, 28), box: new THREE.BoxGeometry(1, 1, 1), ring: new THREE.RingGeometry(0.86, 1, 48) };
G.arm.translate(0, -1.2, 0);
const mesh = (g, m, x = 0, y = 0, z = 0, s = 1) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); Array.isArray(s) ? o.scale.set(...s) : o.scale.setScalar(s); o.castShadow = o.receiveShadow = true; return o; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
function person(cloth, style = Math.floor(rnd() * 4)) {
  const g = new THREE.Group(), b = new THREE.Group(), skin = pick(M.skin), hair = pick(M.hair); g.add(b);
  b.add(mesh(G.body, cloth, 0, 0.25), mesh(G.collar, style % 2 ? M.gold : M.creamCloth, 0, 5.05)); const belt = mesh(G.belt, style % 2 ? M.foot : M.gold, 0, 2.7); belt.rotation.x = Math.PI / 2; b.add(belt);
  const feet = [-0.75, 0.75].map((x) => mesh(G.ball, M.foot, x, 0.25, 0.7, [0.62, 0.35, 0.95])); g.add(...feet); b.children.at(-2).rotation.x = Math.PI / 2;
  const h = new THREE.Group(); h.position.y = 6.75; b.add(h); h.add(mesh(G.ball, skin, 0, 0, 0, [1.6, 1.55, 1.5]));
  for (const s of [-1, 1]) { h.add(mesh(G.ball, M.eye, s * 0.55, 0.05, 1.42, [0.15, 0.23, 0.1]), mesh(G.ball, M.blush, s * 0.95, -0.35, 1.18, [0.26, 0.16, 0.08]), mesh(G.ball, skin, s * 1.55, -0.05, 0, 0.32)); }
  const cap = mesh(G.hair, hair, 0, 0.08, -0.1, [1.74, 1.7, 1.66]); cap.rotation.x = -0.36; h.add(cap); if (style === 1) h.add(mesh(G.bun, hair, 0, 1.75, -0.35)); if (style === 2) h.add(mesh(G.hat, M.top, 0, 1.6, 0)); if (style === 3) h.add(mesh(G.bun, hair, -1.25, 1.1, -0.5), mesh(G.bun, hair, 1.25, 1.1, -0.5));
  const arms = [-1, 1].map((s) => { const a = new THREE.Group(); a.position.set(s * 1.25, 4.65, 0); a.add(mesh(G.arm, cloth), mesh(G.ball, skin, 0, -2.45, 0, 0.48)); a.rotation.order = 'ZXY'; b.add(a); return a; });
  scene.add(g); return { g, b, h, arms, feet, ph: rnd() * 6.28 };
}
const P = (sx, sy) => new THREE.Vector3(sx - 50, 0, sy - 50);
const H_ = [33, 41.5, 50, 58.5, 67].flatMap((y) => [[16, y], [41.5, y]]).concat([[24.5, 50], [33, 50]]);
const Z_ = [[58.5, 41.5], [67, 41.5], [75.5, 41.5], [84, 41.5], [75.5, 50], [67, 58.5], [58.5, 67], [67, 67], [75.5, 67], [84, 67]];
const acts = [];
const glowT = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const add = (color, o = {}) => new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, ...o });
const lay = (g, mat, p, y) => { const m = new THREE.Mesh(g, mat); m.rotation.x = -Math.PI / 2; m.position.set(p.x, y, p.z); scene.add(m); return m; };
const plane = new THREE.PlaneGeometry(2, 2), spark = new THREE.BoxGeometry(0.34, 0.34, 1);
/** 落子的特效：闪一下、两圈冲击波、火花四溅 */
function burst(p, at, color, big, soft) {
  const c = new THREE.Color(color), k = big ? 2.3 : 1, flash = lay(plane, add(c.clone().multiplyScalar(2.2), { map: glowT }), p, 0.3), rings = [0, 1].map(() => lay(G.ring, add(c.clone().multiplyScalar(1.8)), p, 0.2)), n = big ? 34 : soft ? 5 : 15, dim = soft ? 0.4 : 1;
  const sp = [...Array(n)].map((_, i) => { const m = new THREE.Mesh(spark, add(c.clone().multiplyScalar(3))); scene.add(m); return { m, a: (i / n) * 6.28 + rr(-0.2, 0.2), v: rr(26, 62) * (big ? 1.5 : 1), up: rr(14, 46) * (big ? 1.25 : 1), l: rr(0.28, 0.5) }; });
  acts.push((t) => {
    const u = seg(t, at, at + 0.26), on = t >= at; flash.visible = on && u < 1; flash.scale.setScalar(k * mix(7, 17, out3(u))); flash.material.opacity = (1 - u) ** 2 * dim;
    rings.forEach((m, i) => { const v = seg(t, at + i * 0.05, at + 0.38 + i * 0.1); m.visible = v > 0 && v < 1 && !(soft && i); m.scale.setScalar(k * mix(4, 17 - i * 5, out3(v))); m.material.opacity = (1 - v) * 0.85 * dim; });
    for (const x of sp) { const d = t - at, v = d / x.l; x.m.visible = d > 0 && v < 1; if (!x.m.visible) continue; const at_ = (q) => new THREE.Vector3(p.x + Math.cos(x.a) * (4 + x.v * q), 1.5 + x.up * q - 105 * q * q, p.z + Math.sin(x.a) * (4 + x.v * q)); const a = at_(d); x.m.position.copy(a); x.m.lookAt(at_(d + 0.02)); x.m.scale.set(1 - v, 1 - v, 3.4 * (1 - v * 0.6)); x.m.material.opacity = 1 - v * v; }
  });
}
/** 四个人各站一边，按顺序轮流：[谁, 什么时候, 落哪几颗] */
const BEATS = [[0, 0.2, [[41.5, 41.5], [41.5, 33], [33, 50], [16, 33], [16, 41.5], [24.5, 50]]], [1, 0.45, [[75.5, 50], [67, 41.5], [75.5, 41.5], [84, 41.5], [58.5, 41.5]]], [2, 0.69, [[41.5, 58.5], [41.5, 50], [41.5, 67], [16, 67], [16, 58.5], [16, 50]]], [3, LAST, [[67, 58.5], [58.5, 67], [67, 67], [75.5, 67], [84, 67]]]];
const SIZE = 2.9, men = [[0, -46.5], [46.5, 0], [0, 46.5], [-46.5, 0]].map(([x, z], i) => { const m = person(i % 2 ? M.amberCloth : M.creamCloth, [1, 2, 3, 0][i]); m.g.position.set(x, 0, z); m.yaw = Math.atan2(-x, -z); m.home = new THREE.Vector3(x, 0, z); m.beats = BEATS.filter((b) => b[0] === i).map((b) => b[1]); return m; });
men.forEach((m, i) => { const held = mesh(G.stone, i % 2 ? M.amber : M.cream); scene.add(held); acts.push((t) => {
  let arm = 0.55, lean = 0, hop = Math.abs(Math.sin(t * 9 + i)) * 0.35, h = 0;
  for (const at of m.beats) { const up = smooth(seg(t, at - 0.36, at - 0.17)), k = seg(t, at - 0.15, at - 0.02), back_ = smooth(seg(t, at + 0.08, at + 0.3)); if (t < at - 0.36 || back_ >= 1) continue; arm = mix(mix(mix(0.55, 3.0, up), 0.75, k * k), 0.55, back_); lean = mix(mix(0, -0.16, up), 0.5, k * k) * (1 - back_); hop = Math.sin(seg(t, at - 0.3, at) * Math.PI) * 3.2; h = up * (k <= 0 ? 1 : 0); }
  const go = seg(t, LAST + 0.1 + i * 0.02, LAST + 0.32 + i * 0.02), cheer = 0; m.arms.forEach((a, j) => a.rotation.set(-arm, 0, (j ? 1 : -1) * -0.12)); m.b.rotation.x = lean; m.h.rotation.x = lean * 0.3; m.g.position.y = hop + go * go * 26; m.g.rotation.y = m.yaw + go * 7; m.g.scale.setScalar(Math.max(0.001, SIZE * (1 - go ** 3))); m.g.visible = go < 1;
  held.visible = h > 0.05; held.scale.set(4.1, 1.9, 4.1).multiplyScalar(h); held.position.set(0, 9.6 * SIZE + hop, 0).add(m.home);
}); });
for (const [who, at0, list] of BEATS) list.forEach(([sx, sy], n) => {
  const at = at0 + n * 0.024, last = at0 === LAST && n === list.length - 1, p = P(sx, sy), from = men[who].home.clone().setY(9.6 * SIZE + 3), o = mesh(G.stone, who % 2 ? M.amber : M.cream); scene.add(o); burst(p, at, who % 2 ? 0xffb03a : 0xffe6b8, last, n > 0 && !last);
  acts.push((t) => { const k = seg(t, at - 0.14, at), sq = seg(t, at, at + 0.2), s = 4.1 * mix(0.8, 1, k); o.visible = k > 0; o.position.lerpVectors(from, p, k); o.position.y = mix(from.y, 1.8, k * k) + Math.sin(k * Math.PI) * 5; const j = 1 + Math.sin(sq * Math.PI) * 0.22; o.scale.set(s * j, (s * 0.46) / j, s * j); o.rotation.x = (1 - k) * 3; });
});
// 光尘
const dustG = new THREE.BufferGeometry(), dp = [...Array(260)].map(() => [rr(-55, 55), rr(1, 34), rr(-55, 60), rr(0, 6)]); dustG.setAttribute('position', new THREE.Float32BufferAttribute(dp.flatMap((p) => p.slice(0, 3)), 3)); { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,220,150,1)'); g.addColorStop(1, 'rgba(255,200,120,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); const m = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }); const o = new THREE.Points(dustG, m); scene.add(o); acts.push((t) => { const a = dustG.attributes.position; dp.forEach((p, i) => a.setXYZ(i, p[0] + Math.sin(t * 0.6 + p[3]) * 1.5, p[1] + t * 0.8, p[2])); a.needsUpdate = true; m.opacity = 0.55 * (1 - seg(t, 0.9, 1.25)); }); }

const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { k: { value: 1 } }, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float k;varying vec3 p;void main(){float h=normalize(p).y;vec3 c=mix(vec3(.15,.058,.022),vec3(.022,.014,.02),smoothstep(0.,.7,h));gl_FragColor=vec4(mix(vec3(.007,.005,.004),c,k),1.);}' })); sky.renderOrder = -1; scene.add(sky); acts.push((t) => { const k = 1 - seg(t, 0.75, 1.25); sky.material.uniforms.k.value = k; scene.fog.color.setRGB(mix(0.007, 0.15, k), mix(0.005, 0.058, k), mix(0.004, 0.022, k)); });
// ---- 镜头：绕着一个移动的目标，θ 是方位、φ 是和正上方的夹角、span 是目标处画面能看到的高度 ----
const SPAN = 100 / 0.66 * (H / W), DROP = 5;
const K = [ // t, 目标 x y z, span, θ, φ, fov
  [0.0, -2, 13, -30, 68, 4, 72, 50], [0.2, -3, 9, -20, 92, -6, 66, 50], [0.45, 10, 7, -2, 122, -80, 61, 50], [0.69, 2, 5, 6, 130, -165, 57, 48], [0.92, -3, 3, 2, 142, -250, 50, 44], [1.12, 0, 1, 3, 215, -318, 24, 30], [1.28, 0, 0, DROP, SPAN, -360, 0, 8], [9, 0, 0, DROP, SPAN, -360, 0, 8]];
const curve = (n, t) => { let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const d = (a, b) => (K[b][n] - K[a][n]) / (K[b][0] - K[a][0]); const sl = (j) => { if (j === 0 || j >= K.length - 1) return 0; const a = d(j - 1, j), b = d(j, j + 1); return a * b <= 0 ? 0 : (2 * a * b) / (a + b); }; const h = K[i + 1][0] - K[i][0], u = clamp((t - K[i][0]) / h), m0 = (i === 0 ? d(0, 1) : sl(i)) * h, m1 = sl(i + 1) * h, u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * K[i][n] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * K[i + 1][n] + (u3 - u2) * m1; };
function camera(t) {
  const [tx, ty, tz, span, th, ph, fov] = [1, 2, 3, 4, 5, 6, 7].map((n) => curve(n, t)), a = (th * Math.PI) / 180, b = (ph * Math.PI) / 180, R = span / 2 / Math.tan((fov * Math.PI) / 360);
  let q = 0; for (const [, at, l] of BEATS) if (t > at) q += (at === LAST ? 2.2 : 1) * Math.exp(-(t - at) * 13) * Math.sin((t - at) * 95); q *= 1 - seg(t, 1.16, 1.26);
  cam.fov = fov; cam.position.set(tx + R * Math.sin(b) * Math.sin(a), ty + R * Math.cos(b), tz + R * Math.sin(b) * Math.cos(a)); cam.up.set(-Math.cos(b) * Math.sin(a), Math.sin(b), -Math.cos(b) * Math.cos(a)); cam.lookAt(tx, ty + q, tz + q * 0.6); sky.position.copy(cam.position); sky.scale.setScalar(R + 600); cam.near = Math.max(0.3, R * 0.02); cam.far = R + 900; cam.updateProjectionMatrix(); scene.fog.near = R + 25; scene.fog.far = R + 125;
}

// ---- 多次曝光叠成运动模糊，再调色 ----
const rtS = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }), rtA = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qs = new THREE.Scene(), qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false; qs.add(quad);
const vs = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
const addM = new THREE.ShaderMaterial({ uniforms: { m: { value: rtS.texture }, k: { value: 1 / SUB } }, vertexShader: vs, fragmentShader: 'uniform sampler2D m;uniform float k;varying vec2 v;void main(){gl_FragColor=vec4(min(texture2D(m,v).rgb,vec3(6.))*k,1.);}', blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false });
const outM = new THREE.ShaderMaterial({ uniforms: { m: { value: rtA.texture }, vg: { value: 1 }, ex: { value: 1.05 } }, vertexShader: vs, depthTest: false, fragmentShader: `uniform sampler2D m;uniform float vg,ex;varying vec2 v;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){vec3 c=texture2D(m,v).rgb*ex;c=aces(c*.8);vec2 d=(v-.5)*vec2(1.,1.15);c*=mix(1.,1.-smoothstep(.25,.8,length(d))*.55,vg);c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));gl_FragColor=vec4(c,1.);}` });
const cv = document.getElementById('film'); cv.width = W; cv.height = H; const cx = cv.getContext('2d');
const FONT = 'NS, "PingFang SC", "Microsoft YaHei", sans-serif';
const icon = new Image(); icon.src = 'data:image/svg+xml,' + encodeURIComponent((await (await fetch('./hz-icon.svg')).text()).replace(/<circle[^>]*stroke="#FF6B4F"[^>]*\/>/, '')); await icon.decode(); await document.fonts.load('900 100px NS', '群弈五子棋赫兹出品必属精'); await document.fonts.load('700 40px NS', '赫兹出品 · 必属精品');
const px = W * 0.66, ix = (W - px) / 2, iy = H / 2 - DROP * (px / 100) - px / 2, U = W / 1080;
const bg = document.createElement('canvas'); bg.width = W; bg.height = H; { const x = bg.getContext('2d'), g = x.createRadialGradient(W / 2, iy + px / 2, 0, W / 2, iy + px / 2, H * 0.62); g.addColorStop(0, '#4a3826'); g.addColorStop(0.45, '#2a2019'); g.addColorStop(1, '#14110e'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
/** 主页左上角的标志和名字（网页像素，412 宽的手机）；开屏连状态栏一起盖住，所以往下多 34（各种手机状态栏的中间值）*/
const HU = W / 412, HOME_ICON = { x: 16 + 15, y: 21 + 15 + 34, s: 30 }, HOME_TEXT = { x: 54, size: 21, gap: 1 };
const io = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
function flat(t) {
  const show = smooth(seg(t, FLAT0, FLAT1)); if (!show) return;
  const S = io(seg(t, V.home, V.home + V.homeDur)), L = smooth(seg(t, V.name0, V.name0 + V.push)), cy0 = iy + px / 2, big = W * 0.2, fs = W * 0.112;
  cx.globalAlpha = show; cx.drawImage(bg, 0, 0); cx.letterSpacing = '0px';
  const name = [...'群弈五子棋'], cw = fs * 1.05, gap = W * 0.035, ax = (W - (big + gap + cw * 5)) / 2 + big / 2;
  // 名字从屏幕右边滑进来，碰到标志以后贴着它一路推到左边，标志边退边变小
  const touch = W / 2 + px / 2 + gap, nameX = mix(W * 1.02, ax + big / 2 + gap, L), P = clamp((touch - nameX) / (touch - ax - big / 2 - gap)), s0 = mix(px, big, P), x0 = P > 0 ? nameX - gap - s0 / 2 : W / 2;
  const x = mix(x0, HOME_ICON.x * HU, S), y = mix(cy0, HOME_ICON.y * HU, S), size = mix(s0, HOME_ICON.s * HU, S);
  // 整组扭一下：左右晃两下，越来越小
  const tw = t - V.twist, rot = tw > 0 ? 0.085 * Math.exp(-tw * 5.2) * Math.sin(tw * 19) * (1 - S) : 0, sc = 1 + (tw > 0 ? 0.07 * Math.exp(-tw * 6) * Math.sin(Math.min(tw * 9, Math.PI)) : 0);
  const twist = () => { cx.translate(W / 2, cy0); cx.rotate(rot); cx.scale(sc, sc); cx.translate(-W / 2, -cy0); };
  const words = (nameColor, sloganColor) => {
    cx.save(); twist(); cx.textAlign = 'center'; cx.fillStyle = nameColor; const f = mix(fs, HOME_TEXT.size * HU, S), step = mix(cw, (HOME_TEXT.size + HOME_TEXT.gap) * HU, S), left = mix(nameX, HOME_TEXT.x * HU, S); cx.font = `900 ${f}px ${FONT}`;
    if (L > 0) name.forEach((c, i) => { cx.globalAlpha = show; cx.fillText(c, left + step * i + f / 2, y + f * 0.36); }); cx.restore();
    const b = out3(seg(t, V.slogan, V.slogan + 0.4)), y2 = cy0 + px / 2 + 190 * U + (1 - b) * 40 * U, end = V.home + V.homeDur; cx.save(); cx.textAlign = 'center'; cx.globalAlpha = b * (1 - seg(t, end - 0.2, end)); cx.fillStyle = sloganColor; cx.font = `700 ${50 * U}px ${FONT}`; cx.letterSpacing = `${8 * U}px`; cx.fillText('赫兹出品 · 必属精品', W / 2 + 4 * U, y2); const lw = 70 * U * b, lg = 310 * U; cx.fillRect(W / 2 - lg - lw, y2 - 19 * U, lw, 3 * U); cx.fillRect(W / 2 + lg, y2 - 19 * U, lw, 3 * U); cx.restore();
  };
  words('#FBF8F1', '#E0BC80');
  // 底色从标志处一圈扩开，变成主页的米白，圈里的字换成深色
  const wipe = seg(t, V.home - 0.02, V.home + V.homeDur * 0.7); if (wipe > 0) { cx.save(); cx.globalAlpha = 1; cx.beginPath(); cx.arc(x, y, H * 1.05 * wipe ** 1.6, 0, 7); cx.clip(); cx.fillStyle = '#F5F2EB'; cx.fillRect(0, 0, W, H); words('#1C1B19', '#8C6834'); cx.restore(); }
  cx.save(); twist(); cx.translate(x, y); cx.globalAlpha = show; cx.shadowColor = `rgba(0,0,0,${0.45 * (1 - S)})`; cx.shadowBlur = 60 * U; cx.shadowOffsetY = 20 * U; cx.drawImage(icon, -size / 2, -size / 2, size, size); cx.shadowColor = 'transparent';
  // 扭的时候红圈才套上最后一颗子，亮一下
  const q = seg(tw, -0.02, 0.18); if (q > 0) { const rx = 0.34 * size, ry = 0.17 * size; cx.globalAlpha = q; cx.strokeStyle = '#FF6B4F'; cx.lineWidth = 0.017 * size * mix(2.4, 1, q); cx.beginPath(); cx.arc(rx, ry, 0.063 * size * mix(3.4, 1, out3(q)), 0, 7); cx.stroke(); const fl = 1 - seg(tw, 0, 0.45); if (fl > 0) { const rad = size * 0.42, g = cx.createRadialGradient(rx, ry, 0, rx, ry, rad); g.addColorStop(0, 'rgba(255,240,200,.95)'); g.addColorStop(0.3, 'rgba(255,150,90,.5)'); g.addColorStop(1, 'rgba(255,110,79,0)'); cx.globalAlpha = fl; cx.fillStyle = g; cx.fillRect(rx - rad, ry - rad, rad * 2, rad * 2); } }
  cx.restore(); cx.globalAlpha = 1;
}
export const draw = (t, sub = SUB) => {
  r.setRenderTarget(rtA); r.setClearColor(0, 0); r.clear(); r.autoClear = true; if (t < FLAT1) for (let i = 0; i < sub; i++) { const tt = Math.max(0, t + ((i + 0.5) / sub - 0.5) * (0.5 / 30)); for (const f of acts) f(tt); camera(tt); sun.intensity = mix(52000, 40000, seg(tt, 0.9, 1.25)); r.setRenderTarget(rtS); r.render(scene, cam); addM.uniforms.k.value = 1 / sub; quad.material = addM; r.autoClear = false; r.setRenderTarget(rtA); r.render(qs, qc); r.autoClear = true; }
  outM.uniforms.vg.value = 1 - seg(t, 0.9, 1.25) * 0.5; quad.material = outM; r.setRenderTarget(null); r.render(qs, qc); cx.globalAlpha = 1; cx.drawImage(r.domElement, 0, 0); flat(t); const f = 1 - smooth(seg(t, 0, 0.07)); if (f > 0) { cx.globalAlpha = f; cx.fillStyle = '#1C1B19'; cx.fillRect(0, 0, W, H); cx.globalAlpha = 1; }
};
window.shot = (t, k, sub) => { setSpeed(k); draw(t, sub); return cv.toDataURL("image/jpeg", 0.9); };
/** 落子的时间，给声音用 */
export const HITS = BEATS.map((b) => b[1]);
// 先画几张，把着色器编译好，放的时候才不卡
let warm = 0; for (let t = 0; t <= V.dur; t += t < 1.5 ? 0.1 : 0.05) { draw(t); if (++warm % 6 === 0) await new Promise((k) => { requestAnimationFrame(k); setTimeout(k, 40); }); }
window.ready = true;
