import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const q = new URLSearchParams(location.search), W = +q.get('w') || 864, H = +q.get('h') || 1920, SUB = +q.get('sub') || 6;
export const FPS = 30, DUR = 4.2;
const INK = 0x1c1b19, CREAM = 0xfbf8f1, AMBER = 0xf0a23a;
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), rr = (a, b) => a + (b - a) * rnd();
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), seg = (t, a, b) => clamp((t - a) / (b - a)), mix = (a, b, k) => a + (b - a) * k;
const smooth = (x) => x * x * (3 - 2 * x), out3 = (x) => 1 - (1 - x) ** 3, back = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
/** 最后一颗落下、换成平面标志、出文字的时间 */
const LAST = 2.2, FLAT0 = 2.62, FLAT1 = 2.86, TEXT = 2.66;

const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
r.setSize(W, H, false); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x120f0c); scene.fog = new THREE.Fog(0x2a1509, 60, 190);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.32;
const cam = new THREE.PerspectiveCamera(50, W / H, 0.5, 4000);
const sun = new THREE.SpotLight(0xffe0b0, 52000, 0, 0.62, 0.7, 2); sun.position.set(-62, 105, 48); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.camera.near = 40; sun.shadow.camera.far = 240; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = 5; scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0xffd9b0, 0.4); rim.position.set(60, 40, -80); scene.add(rim);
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
const glowT = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const add = (color, o = {}) => new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, ...o });
const lay = (g, mat, p, y) => { const m = new THREE.Mesh(g, mat); m.rotation.x = -Math.PI / 2; m.position.set(p.x, y, p.z); scene.add(m); return m; };
const plane = new THREE.PlaneGeometry(2, 2), spark = new THREE.BoxGeometry(0.34, 0.34, 1);
/** 落子的特效：闪一下、两圈冲击波、火花四溅 */
function burst(p, at, color, big) {
  const c = new THREE.Color(color), k = big ? 2.3 : 1, flash = lay(plane, add(c.clone().multiplyScalar(2.2), { map: glowT }), p, 0.3), rings = [0, 1].map(() => lay(G.ring, add(c.clone().multiplyScalar(1.8)), p, 0.2)), n = big ? 34 : 13;
  const sp = [...Array(n)].map((_, i) => { const m = new THREE.Mesh(spark, add(c.clone().multiplyScalar(3))); scene.add(m); return { m, a: (i / n) * 6.28 + rr(-0.2, 0.2), v: rr(26, 62) * (big ? 1.5 : 1), up: rr(14, 46) * (big ? 1.25 : 1), l: rr(0.28, 0.5) }; });
  acts.push((t) => {
    const u = seg(t, at, at + 0.26), on = t >= at; flash.visible = on && u < 1; flash.scale.setScalar(k * mix(7, 17, out3(u))); flash.material.opacity = (1 - u) ** 2;
    rings.forEach((m, i) => { const v = seg(t, at + i * 0.05, at + 0.38 + i * 0.1); m.visible = v > 0 && v < 1; m.scale.setScalar(k * mix(4, 17 - i * 5, out3(v))); m.material.opacity = (1 - v) * 0.85; });
    for (const x of sp) { const d = t - at, v = d / x.l; x.m.visible = d > 0 && v < 1; if (!x.m.visible) continue; const at_ = (q) => new THREE.Vector3(p.x + Math.cos(x.a) * (4 + x.v * q), 1.5 + x.up * q - 105 * q * q, p.z + Math.sin(x.a) * (4 + x.v * q)); const a = at_(d); x.m.position.copy(a); x.m.lookAt(at_(d + 0.02)); x.m.scale.set(1 - v, 1 - v, 3.4 * (1 - v * 0.6)); x.m.material.opacity = 1 - v * v; }
  });
}
/** 四个人各站一边，按顺序轮流：[谁, 什么时候, 落哪几颗] */
const BEATS = [[0, 0.3, [[41.5, 41.5]]], [1, 0.62, [[75.5, 50]]], [2, 0.9, [[24.5, 50], [41.5, 50]]], [3, 1.15, [[67, 58.5], [58.5, 67]]], [0, 1.37, [[41.5, 33], [33, 50], [41.5, 58.5], [41.5, 67]]], [1, 1.57, [[84, 41.5], [75.5, 41.5], [67, 41.5], [58.5, 41.5]]], [2, 1.75, [[16, 67], [16, 58.5], [16, 50], [16, 41.5], [16, 33]]], [3, 1.92, [[67, 67], [75.5, 67]]], [1, LAST, [[84, 67]]]];
const SIZE = 2.9, men = [[0, -46.5], [46.5, 0], [0, 46.5], [-46.5, 0]].map(([x, z], i) => { const m = person(i % 2 ? M.amberCloth : M.creamCloth, [1, 2, 3, 0][i]); m.g.position.set(x, 0, z); m.yaw = Math.atan2(-x, -z); m.home = new THREE.Vector3(x, 0, z); m.beats = BEATS.filter((b) => b[0] === i).map((b) => b[1]); return m; });
men.forEach((m, i) => { const held = mesh(G.stone, i % 2 ? M.amber : M.cream); scene.add(held); acts.push((t) => {
  let arm = 0.55, lean = 0, hop = Math.abs(Math.sin(t * 9 + i)) * 0.35, h = 0;
  for (const at of m.beats) { const up = smooth(seg(t, at - 0.36, at - 0.17)), k = seg(t, at - 0.15, at - 0.02), back_ = smooth(seg(t, at + 0.08, at + 0.3)); if (t < at - 0.36 || back_ >= 1) continue; arm = mix(mix(mix(0.55, 3.0, up), 0.75, k * k), 0.55, back_); lean = mix(mix(0, -0.16, up), 0.5, k * k) * (1 - back_); hop = Math.sin(seg(t, at - 0.3, at) * Math.PI) * 3.2; h = up * (k <= 0 ? 1 : 0); }
  const go = seg(t, LAST + 0.06 + i * 0.03, LAST + 0.3 + i * 0.03), cheer = 0; m.arms.forEach((a, j) => a.rotation.set(-arm, 0, (j ? 1 : -1) * -0.12)); m.b.rotation.x = lean; m.h.rotation.x = lean * 0.3; m.g.position.y = hop + go * go * 26; m.g.rotation.y = m.yaw + go * 7; m.g.scale.setScalar(Math.max(0.001, SIZE * (1 - go ** 3))); m.g.visible = go < 1;
  held.visible = h > 0.05; held.scale.set(4.1, 1.9, 4.1).multiplyScalar(h); held.position.set(0, 9.6 * SIZE + hop, 0).add(m.home);
}); });
for (const [who, at0, list] of BEATS) list.forEach(([sx, sy], n) => {
  const at = at0 + n * 0.03, last = at0 === LAST, p = P(sx, sy), from = men[who].home.clone().setY(9.6 * SIZE + 3), o = mesh(G.stone, who % 2 ? M.amber : M.cream); scene.add(o); burst(p, at, who % 2 ? 0xffb03a : 0xffe6b8, last);
  acts.push((t) => { const k = seg(t, at - 0.14, at), sq = seg(t, at, at + 0.2), s = 4.1 * mix(0.8, 1, k); o.visible = k > 0; o.position.lerpVectors(from, p, k); o.position.y = mix(from.y, 1.8, k * k) + Math.sin(k * Math.PI) * 5; const j = 1 + Math.sin(sq * Math.PI) * 0.22; o.scale.set(s * j, (s * 0.46) / j, s * j); o.rotation.x = (1 - k) * 3; });
});
const ring = new THREE.Mesh(new THREE.RingGeometry(5.45, 7.15, 72), new THREE.MeshBasicMaterial({ color: 0xff6b4f, fog: false })); ring.rotation.x = -Math.PI / 2; ring.position.copy(P(84, 67)).setY(0.4); scene.add(ring); acts.push((t) => { const u = seg(t, LAST + 0.1, LAST + 0.32); ring.scale.setScalar(u ? mix(2.2, 1, out3(u)) : 0.001); });
// 光尘
const dustG = new THREE.BufferGeometry(), dp = [...Array(260)].map(() => [rr(-55, 55), rr(1, 34), rr(-55, 60), rr(0, 6)]); dustG.setAttribute('position', new THREE.Float32BufferAttribute(dp.flatMap((p) => p.slice(0, 3)), 3)); { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,220,150,1)'); g.addColorStop(1, 'rgba(255,200,120,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); const m = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }); const o = new THREE.Points(dustG, m); scene.add(o); acts.push((t) => { const a = dustG.attributes.position; dp.forEach((p, i) => a.setXYZ(i, p[0] + Math.sin(t * 0.6 + p[3]) * 1.5, p[1] + t * 0.8, p[2])); a.needsUpdate = true; m.opacity = 0.55 * (1 - seg(t, 2.1, 2.6)); }); }

const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { k: { value: 1 } }, vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float k;varying vec3 p;void main(){float h=normalize(p).y;vec3 c=mix(vec3(.15,.058,.022),vec3(.022,.014,.02),smoothstep(0.,.7,h));gl_FragColor=vec4(mix(vec3(.007,.005,.004),c,k),1.);}' })); sky.renderOrder = -1; scene.add(sky); acts.push((t) => { const k = 1 - seg(t, 1.7, 2.5); sky.material.uniforms.k.value = k; scene.fog.color.setRGB(mix(0.007, 0.15, k), mix(0.005, 0.058, k), mix(0.004, 0.022, k)); });
// ---- 镜头：绕着一个移动的目标，θ 是方位、φ 是和正上方的夹角、span 是目标处画面能看到的高度 ----
const SPAN = 100 / 0.66 * (H / W), DROP = 13;
const K = [ // t, 目标 x y z, span, θ, φ, fov
  [0.0, -2, 13, -30, 66, 14, 72, 50], [0.3, -3, 10, -20, 84, 2, 66, 50], [0.62, 12, 8, -2, 112, -62, 62, 50], [0.9, 2, 6, 10, 118, -118, 59, 48], [1.2, -4, 4, 4, 124, -172, 56, 46], [1.72, 0, 2, 2, 146, -252, 45, 41], [2.25, 0, 0, 7, 205, -328, 20, 30], [2.62, 0, 0, DROP, SPAN, -360, 0, 8], [9, 0, 0, DROP, SPAN, -360, 0, 8]];
const curve = (n, t) => { let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const d = (a, b) => (K[b][n] - K[a][n]) / (K[b][0] - K[a][0]); const sl = (j) => { if (j === 0 || j >= K.length - 1) return 0; const a = d(j - 1, j), b = d(j, j + 1); return a * b <= 0 ? 0 : (2 * a * b) / (a + b); }; const h = K[i + 1][0] - K[i][0], u = clamp((t - K[i][0]) / h), m0 = (i === 0 ? d(0, 1) : sl(i)) * h, m1 = sl(i + 1) * h, u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * K[i][n] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * K[i + 1][n] + (u3 - u2) * m1; };
function camera(t) {
  const [tx, ty, tz, span, th, ph, fov] = [1, 2, 3, 4, 5, 6, 7].map((n) => curve(n, t)), a = (th * Math.PI) / 180, b = (ph * Math.PI) / 180, R = span / 2 / Math.tan((fov * Math.PI) / 360);
  let q = 0; for (const [, at, l] of BEATS) if (t > at) q += (at === LAST ? 2.6 : 0.5 + l.length * 0.12) * Math.exp(-(t - at) * 13) * Math.sin((t - at) * 95); q *= 1 - seg(t, 2.5, 2.62);
  cam.fov = fov; cam.position.set(tx + R * Math.sin(b) * Math.sin(a), ty + R * Math.cos(b), tz + R * Math.sin(b) * Math.cos(a)); cam.up.set(-Math.cos(b) * Math.sin(a), Math.sin(b), -Math.cos(b) * Math.cos(a)); cam.lookAt(tx, ty + q, tz + q * 0.6); sky.position.copy(cam.position); sky.scale.setScalar(R + 600); cam.near = Math.max(0.3, R * 0.02); cam.far = R + 900; cam.updateProjectionMatrix(); scene.fog.near = R + 25; scene.fog.far = R + 125;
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
  const a = out3(seg(t, TEXT, TEXT + 0.35)); cx.globalAlpha = a; cx.fillStyle = '#FBF8F1'; cx.font = `900 ${92 * U}px NS`; cx.letterSpacing = `${10 * U}px`; cx.fillText('群弈五子棋', W / 2 + 5 * U, y0 + 190 * U + (1 - a) * 70 * U);
  const b = out3(seg(t, TEXT + 0.2, TEXT + 0.6)), y = y0 + 282 * U + (1 - b) * 60 * U; cx.globalAlpha = b; cx.fillStyle = '#C9A46A'; cx.font = `500 ${37 * U}px NS`; cx.letterSpacing = `${7 * U}px`; cx.fillText('赫兹出品 · 必属精品', W / 2 + 3 * U, y); const w = 74 * U * b, gap = 232 * U; cx.fillRect(W / 2 - gap - w, y - 14 * U, w, 2 * U); cx.fillRect(W / 2 + gap, y - 14 * U, w, 2 * U); cx.globalAlpha = 1;
}
window.near = () => { const o = []; for (let i = 0; i < 75; i++) { const t = i / 30; for (const f of acts) f(t); camera(t); scene.updateMatrixWorld(); let best = 99, w = ''; const v = new THREE.Vector3(), bs = new THREE.Vector3(); scene.traverse((m) => { if (!m.isMesh || !m.geometry.boundingSphere && !m.geometry.computeBoundingSphere() && 0) return; if (![G.body, G.ball, G.stone, G.arm, G.hat, G.bun].includes(m.geometry)) return; let p = m; while (p) { if (!p.visible) return; p = p.parent; } m.getWorldPosition(v); m.getWorldScale(bs); if (bs.x < 0.01) return; const r = m.geometry === G.hat ? 2.4 : m.geometry === G.body ? 2 : m.geometry === G.arm ? 1.6 : bs.x; const vy = m.geometry === G.body ? Math.min(5, Math.max(0, cam.position.y)) : v.y; const d = Math.hypot(v.x - cam.position.x, vy - cam.position.y, v.z - cam.position.z) - r; if (d < best) { best = d; w = [v.x, v.y, v.z].map((n) => n.toFixed(0)).join(); } }); if (best < 1.6) o.push(t.toFixed(2) + ':' + best.toFixed(1) + '@' + w + ' cam ' + cam.position.toArray().map((n) => n.toFixed(1)).join()); } return o; };
window.TOTAL = Math.round(DUR * FPS);
window.draw = (t, sub = SUB) => {
  r.setRenderTarget(rtA); r.setClearColor(0, 0); r.clear(); r.autoClear = true; if (t < FLAT1) for (let i = 0; i < sub; i++) { const tt = Math.max(0, t + ((i + 0.5) / sub - 0.5) * (0.5 / FPS)); for (const f of acts) f(tt); camera(tt); sun.intensity = mix(52000, 40000, seg(tt, 2, 2.6)); r.setRenderTarget(rtS); r.render(scene, cam); addM.uniforms.k.value = 1 / sub; quad.material = addM; r.autoClear = false; r.setRenderTarget(rtA); r.render(qs, qc); r.autoClear = true; }
  outM.uniforms.vg.value = 1 - seg(t, 2.1, 2.6) * 0.5; quad.material = outM; r.setRenderTarget(null); r.render(qs, qc); cx.globalAlpha = 1; cx.drawImage(r.domElement, 0, 0); flat(t); const f = 1 - smooth(seg(t, 0, 0.1)); if (f > 0) { cx.globalAlpha = f; cx.fillStyle = '#1C1B19'; cx.fillRect(0, 0, W, H); cx.globalAlpha = 1; }
};
window.shot = (t, sub, type = 'image/jpeg') => { window.draw(t, sub); return cv.toDataURL(type, 0.95); };
window.ready = true;
