import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const q = new URLSearchParams(location.search), W = +q.get('w') || 1080, H = +q.get('h') || 2400, SUB = +q.get('sub') || 6;
export const FPS = 30, DUR = 7.8;
const INK = 0x1c1b19, CREAM = 0xfbf8f1, AMBER = 0xf0a23a;
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), rr = (a, b) => a + (b - a) * rnd();
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), seg = (t, a, b) => clamp((t - a) / (b - a)), mix = (a, b, k) => a + (b - a) * k;
const smooth = (x) => x * x * (3 - 2 * x), out3 = (x) => 1 - (1 - x) ** 3, back = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
/** 变成标志的时间 */
const MORPH = 3.95, FLAT0 = 5.0, FLAT1 = 5.35, TEXT = 5.2;

const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
r.setSize(W, H, false); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x120f0c); scene.fog = new THREE.Fog(0x2a1509, 60, 190);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.32;
const cam = new THREE.PerspectiveCamera(50, W / H, 0.5, 4000);
const sun = new THREE.SpotLight(0xffe0b0, 52000, 0, 0.62, 0.7, 2); sun.position.set(-62, 105, 48); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.camera.near = 40; sun.shadow.camera.far = 240; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = 5; scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0x9ab4ff, 0.45); rim.position.set(60, 40, -80); scene.add(rim);
scene.add(new THREE.HemisphereLight(0xffe9cc, 0x4a2c14, 0.75));

// ---- 棋盘 ----
const rounded = (s, rad) => { const p = new THREE.Shape(), h = s / 2; p.moveTo(-h + rad, -h); p.lineTo(h - rad, -h); p.absarc(h - rad, -h + rad, rad, -Math.PI / 2, 0); p.lineTo(h, h - rad); p.absarc(h - rad, h - rad, rad, 0, Math.PI / 2); p.lineTo(-h + rad, h); p.absarc(-h + rad, h - rad, rad, Math.PI / 2, Math.PI); p.lineTo(-h, -h + rad); p.absarc(-h + rad, -h + rad, rad, Math.PI, Math.PI * 1.5); return p; };
const slab = (s, rad, h, mat, y) => { const g = new THREE.ExtrudeGeometry(rounded(s, rad), { depth: h, bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.5, bevelOffset: -0.5, bevelSegments: 4, curveSegments: 32 }); const m = new THREE.Mesh(g, mat); m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = m.castShadow = true; scene.add(m); return m; };
slab(100, 22, 7, new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.42, metalness: 0.1 }), -8.1);
slab(84, 14, 1.2, new THREE.MeshStandardMaterial({ color: 0x5c3a1e, roughness: 0.6 }), -1.75);
{
  const S = 8192, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), k = S / 84; x.fillStyle = '#573a22'; x.fillRect(0, 0, S, S);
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
const puffAt = (mat = M.gold) => { const p = new THREE.Mesh(G.ring, new THREE.MeshBasicMaterial({ color: 0xffd58a, transparent: true, depthWrite: false })); p.rotation.x = -Math.PI / 2; p.position.y = 0.06; scene.add(p); return p; };
/** 拼标志的人：举着棋子，拍到面前；最后自己缩成一颗棋子 */
function logoMan([sx, sy], mat, cloth, i, last) {
  const c = P(sx, sy), m = person(cloth), yaw = rr(-0.7, 0.7) + (c.x > -4 ? -0.5 : 0.5); m.g.position.copy(c); m.g.rotation.y = yaw;
  const small = mesh(G.stone, mat, 0, 0, 0, [2.0, 1.0, 2.0]), big = mesh(G.stone, mat, c.x, 0, c.z, 0.001), puff = puffAt(); scene.add(small, big);
  const land = c.clone().add(new THREE.Vector3(Math.sin(yaw) * 3.7, 0.95, Math.cos(yaw) * 3.7)); puff.position.set(land.x, 0.06, land.z);
  const near = clamp((40 - c.z) / 62), at = 0.35 + near * 2.0 + rr(-0.12, 0.3), go = MORPH + (last ? 0.62 : rnd() * 0.5);
  acts.push((t) => {
    const u = seg(t, at - 0.16, at), k = u * u, cheer = Math.max(0, Math.sin((t - at) * 9)) * seg(t, at + 0.12, at + 0.3) * 0.9, a = mix(2.95, 0.95, k), up = seg(t, at + 0.12, at + 0.4), aa = mix(a, 2.7, smooth(up));
    m.arms.forEach((x, j) => x.rotation.set(-aa, 0, (j ? 1 : -1) * mix(mix(-0.2, -0.35, k), 0.35, up)));
    m.b.rotation.x = mix(-0.06, 0.42, k) * (1 - smooth(up)); m.g.position.y = cheer; m.h.rotation.x = mix(-0.2, 0.25, k) * (1 - up); m.b.rotation.z = Math.sin(t * 5 + m.ph) * 0.03;
    const f = new THREE.Vector3(0, 8.35, 0.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(c); small.position.lerpVectors(f, land, k); small.position.y += Math.sin(k * Math.PI) * 1.2; small.rotation.x = 0;
    const pu = seg(t, at, at + 0.4); puff.scale.setScalar(2 + out3(pu) * 4.2); puff.material.opacity = (1 - pu) * 0.7 * (pu > 0);
    const v = seg(t, go, go + 0.26), w = seg(t, go + 0.16, go + 0.5); m.g.scale.set(1 + v * 0.55, Math.max(0.001, 1 - v * v * 0.97), 1 + v * 0.55); m.g.visible = v < 1; m.g.rotation.y = yaw + v * 5;
    small.scale.set(2, 1, 2).multiplyScalar(Math.max(0.001, 1 - v)); const s = w > 0 ? back(w) * 4.1 : 0.001; big.scale.set(s, s * 0.46, s); big.position.y = s * 0.44;
  });
}
H_.forEach((p, i) => logoMan(p, M.cream, M.creamCloth, i)); Z_.forEach((p, i) => logoMan(p, M.amber, M.amberCloth, i, i === 9));
const leave = (objs, base, go, y0 = 0) => (t) => { const v = seg(t, go, go + 0.36), s = Math.max(0.001, 1 - v * v * v * 1.0 + Math.sin(v * Math.PI) * 0.12); for (const o of objs) { o.scale.setScalar(s * base); o.visible = v < 1; } return v; };
/** 坐着对弈的一对 */
function pair(x, z, yaw, s = 0.92) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; scene.add(g); const table = new THREE.Group(); g.add(table); table.add(mesh(G.box, M.wood, 0, 0.8, 0, [3.6, 1.6, 3.6]), mesh(G.box, M.top, 0, 1.75, 0, [4.3, 0.35, 4.3]));
  for (let i = -2; i <= 2; i++) table.add(mesh(G.box, M.foot, i * 0.8, 1.94, 0, [0.06, 0.02, 3.6]), mesh(G.box, M.foot, 0, 1.94, i * 0.8, [3.6, 0.02, 0.06]));
  const ms = [0, 1].map((j) => { const m = person(pick(M.cloth)); g.add(m.g); m.g.position.z = j ? -4.3 : 4.3; m.g.rotation.y = j ? 0 : Math.PI; m.b.position.y = -1.3; m.feet.forEach((f) => (f.visible = false)); return m; });
  const stones = [...Array(9)].map((_, i) => { const o = mesh(G.stone, i % 2 ? M.cream : M.black, Math.round(rr(-2, 2)) * 0.8, 2.12, Math.round(rr(-2, 2)) * 0.8, 0.001); table.add(o); return o; });
  const off = rnd() * 0.6, go = MORPH - 0.25 + rnd() * 0.45, bye = leave([g], s, go);
  acts.push((t) => { bye(t); const n = (t + off) / 0.52, k = Math.floor(n), f = n - k; stones.forEach((o, i) => { const u = clamp((n - i + 3 - 0.55) * 5); o.scale.set(0.38, 0.19, 0.38).multiplyScalar(Math.max(0.001, u)); }); ms.forEach((m, j) => { const on = k % 2 === j, e = on ? Math.sin(clamp(f / 0.9) * Math.PI) : 0; m.arms[1].rotation.set(-mix(0.7, 1.45, e), 0, -0.25 * e); m.arms[0].rotation.set(-0.7, 0, 0.1); m.b.rotation.x = 0.1 + e * 0.22; m.h.rotation.set(0.24 - e * 0.05, Math.sin(t * 2 + m.ph) * 0.15, 0); }); });
}
/** 抱着棋子走来走去的 */
function walker(x0, z0, x1, z1, t0 = 0) {
  const m = person(pick(M.cloth)), s = mesh(G.stone, rnd() < 0.5 ? M.black : M.cream, 0, 3.7, 2.35, [1.55, 1.55, 0.8]); m.b.add(s); const yaw = Math.atan2(x1 - x0, z1 - z0), go = MORPH - 0.2 + rnd() * 0.5, bye = leave([m.g], 1, go);
  acts.push((t) => { bye(t); const u = (t + t0) / 5; m.g.position.set(mix(x0, x1, u), 0, mix(z0, z1, u)); const w = t * 13 + m.ph; m.g.rotation.y = yaw; m.b.position.y = Math.abs(Math.sin(w)) * 0.45; m.b.rotation.z = Math.sin(w) * 0.07; m.arms.forEach((a, j) => a.rotation.set(-1.15, 0, (j ? -1 : 1) * 0.35)); m.feet.forEach((f, j) => { f.position.z = 0.4 + Math.sin(w + j * Math.PI) * 1.0; f.position.y = 0.25 + Math.max(0, Math.cos(w + j * Math.PI)) * 0.6; }); });
}
/** 边上看棋、挥手的 */
function fan(x, z) {
  const m = person(pick(M.cloth)), yaw = Math.atan2(-x, -z) + rr(-0.4, 0.4), sp = rr(6, 10), go = MORPH - 0.1 + rnd() * 0.5, bye = leave([m.g], rr(0.88, 1.05), go), mode = rnd();
  acts.push((t) => { bye(t); const j = Math.max(0, Math.sin(t * sp + m.ph)); m.g.position.set(x, 0.0 + (mode < 0.55 ? j * 0.9 : 0), z); m.g.rotation.y = yaw; m.arms.forEach((a, i) => a.rotation.set(mode < 0.55 ? -2.7 : i ? -2.6 : -0.3, 0, (i ? 1 : -1) * (0.25 + Math.sin(t * sp + i) * 0.22))); m.h.rotation.y = Math.sin(t * 1.7 + m.ph) * 0.3; });
}
pair(-21.5, -26, 0.3); pair(-21.5, 27.5, -0.5); pair(12.5, 25.5, 1.2); pair(25, -25, -0.4); pair(4.8, -27, 1.5, 0.85); pair(-21, 7.6, 1.57, 0.8); pair(30, 4.4, 0.2, 0.8); pair(5.6, 4.6, 0, 0.8);
walker(-30, -19, -12, -21); walker(12, -17, 30, -15); walker(27, 24, 9, 34); walker(-14, 33, -30, 22, 1); walker(15, -34, -6, -36); walker(-34, 34, -10, 36); walker(-4.7, 24, -4.4, 4); walker(5.2, 36, 5, 16); walker(-4.5, -10, -4.7, 8); walker(5, -20, 4.8, -4); walker(-14, -21, 12, -20); walker(-4.6, 40, -4.6, 30);
for (let i = 0; i < 30; i++) { const s = Math.floor(i / 7.5), u = -33 + ((i % 7.5) / 7.5) * 66 + rr(-1, 1); const e = 45.6; const [x, z] = [[u, -e], [e, u], [-u, e], [-e, -u]][s]; if (z > 40 && Math.abs(x + 4) < 9) continue; fan(x, z); }
// 棋盘上已经下好的黑白子
for (const [a, b] of [[24.5, 24.5], [33, 33], [58.5, 24.5], [50, 33], [24.5, 75.5], [50, 75.5], [75.5, 75.5], [33, 67], [58.5, 50], [41.5, 24.5], [75.5, 33], [84, 24.5]]) { const p = P(a, b), o = mesh(G.stone, rnd() < 0.55 ? M.black : M.cream, p.x, 0, p.z), at = rr(-0.4, 2.6), go = MORPH + rnd() * 0.5, puff = puffAt(); puff.position.set(p.x, 0.06, p.z); scene.add(o); acts.push((t) => { const u = seg(t, at - 0.34, at), v = seg(t, go, go + 0.3), s = 3.2 * Math.max(0.001, 1 - v * v); o.visible = u > 0 && v < 1; o.scale.set(s, s * 0.46, s); o.position.y = s * 0.44 + (1 - u * u) * 34; const pu = seg(t, at, at + 0.45); puff.scale.setScalar(3 + out3(pu) * 4); puff.material.opacity = (pu > 0) * (1 - pu) * 0.6; }); }
// 最后一颗的红圈
const ring = new THREE.Mesh(new THREE.RingGeometry(5.45, 7.15, 72), new THREE.MeshBasicMaterial({ color: 0xff6b4f })); ring.rotation.x = -Math.PI / 2; ring.position.copy(P(84, 67)).setY(0.12); scene.add(ring); acts.push((t) => { const u = seg(t, MORPH + 0.95, MORPH + 1.25); ring.scale.setScalar(u ? mix(1.7, 1, out3(u)) : 0.001); });
// 光尘
const dustG = new THREE.BufferGeometry(), dp = [...Array(260)].map(() => [rr(-55, 55), rr(1, 34), rr(-55, 60), rr(0, 6)]); dustG.setAttribute('position', new THREE.Float32BufferAttribute(dp.flatMap((p) => p.slice(0, 3)), 3)); { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,220,150,1)'); g.addColorStop(1, 'rgba(255,200,120,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); const m = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }); const o = new THREE.Points(dustG, m); scene.add(o); acts.push((t) => { const a = dustG.attributes.position; dp.forEach((p, i) => a.setXYZ(i, p[0] + Math.sin(t * 0.6 + p[3]) * 1.5, p[1] + t * 0.8, p[2])); a.needsUpdate = true; m.opacity = 0.55 * (1 - seg(t, 4, 4.9)); }); }

const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { k: { value: 1 } }, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float k;varying vec3 p;void main(){float h=normalize(p).y;vec3 c=mix(vec3(.15,.058,.022),vec3(.022,.014,.02),smoothstep(0.,.7,h));gl_FragColor=vec4(mix(vec3(.007,.005,.004),c,k),1.);}' })); sky.renderOrder = -1; scene.add(sky); acts.push((t) => { const k = 1 - seg(t, 3.4, 4.6); sky.material.uniforms.k.value = k; scene.fog.color.setRGB(mix(0.007, 0.15, k), mix(0.005, 0.058, k), mix(0.004, 0.022, k)); });
const lampM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3c).multiplyScalar(1.7) }), lampR = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a30).multiplyScalar(1.4) });
for (let i = 0; i < 46; i++) { const g = new THREE.Group(), a = rnd() * 6.28, d = rr(12, 95), x = Math.cos(a) * d, z = Math.sin(a) * d - 8, y = rr(17, 26) + d * 0.32, sc = rr(1.1, 1.9), go = 2.35 + rnd() * 0.5, ph = rnd() * 6; const b = new THREE.Mesh(G.ball, i % 3 ? lampM : lampR); b.scale.set(1.25, 1.05, 1.25); g.add(b, new THREE.Mesh(G.box, M.gold), new THREE.Mesh(G.box, M.gold), new THREE.Mesh(G.box, lampR)); g.children[1].scale.set(1, 0.22, 1); g.children[1].position.y = 1.1; g.children[2].scale.set(1, 0.22, 1); g.children[2].position.y = -1.1; g.children[3].scale.set(0.16, 1.3, 0.16); g.children[3].position.y = -1.8; scene.add(g); acts.push((t) => { g.position.set(x, y + Math.sin(t * 1.3 + ph) * 0.6 + seg(t, go, go + 0.7) ** 2 * 30, z); g.rotation.z = Math.sin(t * 1.6 + ph) * 0.12; g.scale.setScalar(sc * Math.max(0.001, 1 - seg(t, go, go + 0.7))); }); }
// ---- 镜头：绕着一个移动的目标，θ 是方位、φ 是和正上方的夹角、span 是目标处画面能看到的高度 ----
const SPAN = 100 / 0.66 * (H / W), DROP = 13;
const K = [ // t, 目标 x y z, span, θ, φ, fov
  [0.0, 0.3, 6.6, 27, 27, 5, 78, 58], [0.7, 0.3, 5.2, 10, 20, 1, 83, 60], [1.4, 0.3, 4.6, -8, 20, -3, 82, 62], [2.0, 1.5, 4.2, -12, 25, -34, 68, 60], [2.7, 3, 4, -3, 38, -118, 64, 55], [3.4, 4, 3, 2, 64, -215, 56, 49], [4.1, 2, 1, 5, 125, -300, 36, 42], [4.8, 0, 0, DROP - 1, SPAN * 0.93, -354, 7, 26], [5.15, 0, 0, DROP, SPAN, -360, 0, 8], [9, 0, 0, DROP, SPAN, -360, 0, 8]];
const curve = (n, t) => { let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const d = (a, b) => (K[b][n] - K[a][n]) / (K[b][0] - K[a][0]); const sl = (j) => { if (j === 0 || j >= K.length - 1) return 0; const a = d(j - 1, j), b = d(j, j + 1); return a * b <= 0 ? 0 : (2 * a * b) / (a + b); }; const h = K[i + 1][0] - K[i][0], u = clamp((t - K[i][0]) / h), m0 = (i === 0 ? d(0, 1) : sl(i)) * h, m1 = sl(i + 1) * h, u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * K[i][n] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * K[i + 1][n] + (u3 - u2) * m1; };
function camera(t) {
  const [tx, ty, tz, span, th, ph, fov] = [1, 2, 3, 4, 5, 6, 7].map((n) => curve(n, t)), a = (th * Math.PI) / 180, b = (ph * Math.PI) / 180, R = span / 2 / Math.tan((fov * Math.PI) / 360);
  cam.fov = fov; cam.position.set(tx + R * Math.sin(b) * Math.sin(a), ty + R * Math.cos(b), tz + R * Math.sin(b) * Math.cos(a)); cam.up.set(-Math.cos(b) * Math.sin(a), Math.sin(b), -Math.cos(b) * Math.cos(a)); cam.lookAt(tx, ty, tz); sky.position.copy(cam.position); sky.scale.setScalar(R + 600); cam.near = Math.max(0.3, R * 0.02); cam.far = R + 900; cam.updateProjectionMatrix(); scene.fog.near = R + 25; scene.fog.far = R + 125;
}

// ---- 多次曝光叠成运动模糊，再调色 ----
const rtS = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }), rtA = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType });
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qs = new THREE.Scene(), qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false; qs.add(quad);
const vs = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
const addM = new THREE.ShaderMaterial({ uniforms: { m: { value: rtS.texture }, k: { value: 1 / SUB } }, vertexShader: vs, fragmentShader: 'uniform sampler2D m;uniform float k;varying vec2 v;void main(){gl_FragColor=vec4(min(texture2D(m,v).rgb,vec3(6.))*k,1.);}', blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false });
const outM = new THREE.ShaderMaterial({ uniforms: { m: { value: rtA.texture }, vg: { value: 1 }, ex: { value: 1.05 } }, vertexShader: vs, depthTest: false, fragmentShader: `uniform sampler2D m;uniform float vg,ex;varying vec2 v;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){vec3 c=texture2D(m,v).rgb*ex;c=aces(c*.8);vec2 d=(v-.5)*vec2(1.,1.15);c*=mix(1.,1.-smoothstep(.25,.8,length(d))*.55,vg);c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));gl_FragColor=vec4(c,1.);}` });
const cv = document.getElementById('out'); cv.width = W; cv.height = H; cv.style.height = '100vh'; const cx = cv.getContext('2d');
const icon = new Image(); icon.src = '/hz-icon.svg'; await icon.decode(); await document.fonts.load('900 100px NS', '群弈五子棋赫兹出品必属精'); await document.fonts.load('500 40px NS', '赫兹出品 · 必属精品');
const px = W * 0.66, ix = (W - px) / 2, iy = H / 2 - DROP * (px / 100) - px / 2, U = W / 1080;
const bg = document.createElement('canvas'); bg.width = W; bg.height = H; { const x = bg.getContext('2d'), g = x.createRadialGradient(W / 2, iy + px / 2, 0, W / 2, iy + px / 2, H * 0.62); g.addColorStop(0, '#4a3826'); g.addColorStop(0.45, '#2a2019'); g.addColorStop(1, '#14110e'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
function flat(t) {
  const k = smooth(seg(t, FLAT0, FLAT1)); if (k > 0) { cx.globalAlpha = k; cx.drawImage(bg, 0, 0); cx.save(); cx.shadowColor = 'rgba(0,0,0,.45)'; cx.shadowBlur = 60 * U; cx.shadowOffsetY = 24 * U; cx.drawImage(icon, ix, iy, px, px); cx.restore(); }
  cx.textAlign = 'center'; const y0 = iy + px;
  const a = out3(seg(t, TEXT, TEXT + 0.6)); cx.globalAlpha = a; cx.fillStyle = '#FBF8F1'; cx.font = `900 ${92 * U}px NS`; cx.letterSpacing = `${10 * U}px`; cx.fillText('群弈五子棋', W / 2 + 5 * U, y0 + 190 * U + (1 - a) * 70 * U);
  const b = out3(seg(t, TEXT + 0.35, TEXT + 1.0)), y = y0 + 282 * U + (1 - b) * 60 * U; cx.globalAlpha = b; cx.fillStyle = '#C9A46A'; cx.font = `500 ${37 * U}px NS`; cx.letterSpacing = `${7 * U}px`; cx.fillText('赫兹出品 · 必属精品', W / 2 + 3 * U, y); const w = 74 * U * b, gap = 232 * U; cx.fillRect(W / 2 - gap - w, y - 14 * U, w, 2 * U); cx.fillRect(W / 2 + gap, y - 14 * U, w, 2 * U); cx.globalAlpha = 1;
}
window.near = () => { const o = []; for (let i = 0; i < 135; i++) { const t = i / 30; for (const f of acts) f(t); camera(t); scene.updateMatrixWorld(); let best = 99, w = ''; const v = new THREE.Vector3(), bs = new THREE.Vector3(); scene.traverse((m) => { if (!m.isMesh || !m.geometry.boundingSphere && !m.geometry.computeBoundingSphere() && 0) return; if (![G.body, G.ball, G.stone, G.arm, G.hat, G.bun].includes(m.geometry)) return; let p = m; while (p) { if (!p.visible) return; p = p.parent; } m.getWorldPosition(v); m.getWorldScale(bs); if (bs.x < 0.01) return; const r = m.geometry === G.hat ? 2.4 : m.geometry === G.body ? 2 : m.geometry === G.arm ? 1.6 : bs.x; const vy = m.geometry === G.body ? Math.min(5, Math.max(0, cam.position.y)) : v.y; const d = Math.hypot(v.x - cam.position.x, vy - cam.position.y, v.z - cam.position.z) - r; if (d < best) { best = d; w = [v.x, v.y, v.z].map((n) => n.toFixed(0)).join(); } }); if (best < 1.6) o.push(t.toFixed(2) + ':' + best.toFixed(1) + '@' + w + ' cam ' + cam.position.toArray().map((n) => n.toFixed(1)).join()); } return o; };
window.TOTAL = Math.round(DUR * FPS);
window.draw = (t, sub = SUB) => {
  r.setRenderTarget(rtA); r.setClearColor(0, 0); r.clear(); r.autoClear = true; if (t < FLAT1) for (let i = 0; i < sub; i++) { const tt = Math.max(0, t + ((i + 0.5) / sub - 0.5) * (0.5 / FPS)); for (const f of acts) f(tt); camera(tt); sun.intensity = mix(52000, 40000, seg(tt, 4, 5)); r.setRenderTarget(rtS); r.render(scene, cam); addM.uniforms.k.value = 1 / sub; quad.material = addM; r.autoClear = false; r.setRenderTarget(rtA); r.render(qs, qc); r.autoClear = true; }
  outM.uniforms.vg.value = 1 - seg(t, 4.2, 5) * 0.5; quad.material = outM; r.setRenderTarget(null); r.render(qs, qc); cx.globalAlpha = 1; cx.drawImage(r.domElement, 0, 0); flat(t); const f = 1 - smooth(seg(t, 0, 0.22)); if (f > 0) { cx.globalAlpha = f; cx.fillStyle = '#1C1B19'; cx.fillRect(0, 0, W, H); cx.globalAlpha = 1; }
};
window.shot = (t, sub, type = 'image/jpeg') => { window.draw(t, sub); return cv.toDataURL(type, 0.95); };
window.ready = true;
