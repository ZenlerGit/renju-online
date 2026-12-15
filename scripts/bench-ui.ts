// 前端压测：Node 用 ws 把两人下到 N 手，再让无头 Edge（手机视口、CPU 降速）以执黑一方进房，
// 量“点棋盘 → 出预览圈”“点确定 → 新子画出来”“点认输 → 弹窗出来”的耗时、收到快照到画完的耗时、预览圈闪烁时的帧率。
// 先启动：服务（8787，带已构建的前端）和 msedge --headless=new --remote-debugging-port=9333。
// 用法：node --experimental-strip-types scripts/bench-ui.ts [手数列表=20,50,100] [CPU降速=6]
import WebSocket from 'ws';
import { Board, getRule, PROTOCOL_VERSION } from '../packages/core/src/index.ts';

const BASE = 'http://127.0.0.1:8787';
const CDP = 'http://127.0.0.1:9333';
const COUNTS = (process.argv[2] ?? '20,50,100').split(',').map(Number);
const THROTTLE = Number(process.argv[3] ?? 6);
const rule = getRule('renju');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rid = () => 'ui-' + Math.random().toString(36).slice(2, 12);

type Room = any;
function client(userId: string, nickname: string) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/ws');
  const c = { ws, userId, last: null as Room, waiters: [] as ((r: Room) => boolean)[] };
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.t !== 'room') return;
    c.last = m.room;
    c.waiters = c.waiters.filter((w) => !w(m.room));
  });
  const open = new Promise((r) => ws.on('open', r)).then(() => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, userId, nickname })));
  const send = (m: object) => ws.send(JSON.stringify(m));
  const until = (p: (r: Room) => unknown) =>
    new Promise<Room>((res) => {
      if (c.last && p(c.last)) return res(c.last);
      c.waiters.push((r) => (p(r) ? (res(r), true) : false));
    });
  return Object.assign(c, { open, send, until });
}

let seed = 99;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
/** 选一个不禁手、不成五的点（棋子集中在中间，像实战） */
function pick(b: Board, stone: 'black' | 'white', n: number) {
  for (let t = 0; t < 3000; t++) {
    const span = n < 60 ? 9 : n < 110 ? 11 : 15;
    const off = (15 - span) >> 1;
    const x = off + Math.floor(rand() * span), y = off + Math.floor(rand() * span);
    if (!b.isEmpty(x, y) || rule.forbidden(b, x, y, stone)) continue;
    b.place(x, y, stone);
    const win = rule.isWin(b, x, y, stone);
    b.remove(x, y);
    if (!win) return { x, y };
  }
  throw new Error('没有安全点');
}

async function setupGame(n: number) {
  const A = client(rid(), '黑方'), B = client(rid(), '白方');
  await Promise.all([A.open, B.open]);
  const res = await fetch(BASE + '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: A.userId, config: { rule: 'renju', clock: { gameSeconds: 3600, moveSeconds: 300 } } }) });
  const roomId = (await res.json()).roomId as string;
  A.send({ t: 'join', roomId });
  await A.until(() => true);
  B.send({ t: 'join', roomId });
  await B.until(() => true);
  A.send({ t: 'sit', team: 0, seat: 0 });
  B.send({ t: 'sit', team: 1, seat: 0 });
  await A.until((r) => r.seats[0][0] && r.seats[1][0]);
  A.send({ t: 'ready', ready: true });
  B.send({ t: 'ready', ready: true });
  await A.until((r) => r.status === 'playing');
  const b = new Board();
  // 谁执黑看服务端（先手队可能随机）；浏览器扮演执黑的一方
  const blackId = A.last.game.turn.userId;
  const [blk, wht] = blackId === A.userId ? [A, B] : [B, A];
  for (let i = 0; i < n; i++) {
    const g = A.last.game;
    const mover = g.turn.userId === A.userId ? A : B;
    const p = pick(b, g.turn.stone, i + 1);
    b.place(p.x, p.y, g.turn.stone);
    mover.send({ t: 'move', ...p });
    await A.until((r) => r.game.moves.length > i);
    await sleep(170); // 服务端每连接 5 秒 30 条消息的限流
  }
  if (A.last.game.turn.userId !== blk.userId) throw new Error('N 手后应轮到黑方');
  blk.ws.close();
  return { roomId, A: blk, B: wht, board: b };
}

// ---------- CDP ----------
let msgId = 0;
async function cdpPage() {
  const list = (await (await fetch(CDP + '/json/list')).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const page = list.find((t) => t.type === 'page')!;
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((r) => ws.on('open', r));
  const pending = new Map<number, (v: any) => void>();
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)!(m.error ? Promise.reject(new Error(m.error.message)) : m.result);
      pending.delete(m.id);
    }
  });
  const call = (method: string, params: object = {}) =>
    new Promise<any>((res) => {
      const id = ++msgId;
      pending.set(id, res);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expr: string) => {
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  return { call, evaluate, close: () => ws.close() };
}

// 注入到页面：记录 ws 收到快照的时刻、长任务、事件到画出来的时间
const PROBE = `
(() => {
  const P = (window.__probe = { msgs: [], longtasks: [] });
  const OrigWS = window.WebSocket;
  window.WebSocket = class extends OrigWS {
    constructor(...a) {
      super(...a);
      this.addEventListener('message', (e) => P.msgs.push({ at: performance.now(), bytes: String(e.data).length, room: String(e.data).startsWith('{"t":"room"') }));
    }
  };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.longtasks.push({ at: e.startTime, ms: e.duration }); }).observe({ type: 'longtask', buffered: true }); } catch {}
  // 点击：从事件产生（含排队）到满足条件后的下一帧
  P.afterClick = (sel, cond, timeout = 20000) => new Promise((res) => {
    let ts = null;
    const onDown = (e) => { ts ??= e.timeStamp; };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('click', onDown, true);
    const t0 = performance.now();
    const loop = () => {
      if (ts !== null && cond()) {
        requestAnimationFrame(() => setTimeout(() => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('click', onDown, true); res(performance.now() - ts); }, 0));
        return;
      }
      if (performance.now() - t0 > timeout) return res(-1);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  P.fps = (ms) => new Promise((res) => {
    let n = 0; const t0 = performance.now(); const lt0 = P.longtasks.length;
    const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res({ fps: n / (ms / 1000), longtasks: P.longtasks.slice(lt0).length, longMs: P.longtasks.slice(lt0).reduce((s, x) => s + x.ms, 0) }); };
    requestAnimationFrame(f);
  });
  // 收到快照 → 棋盘手数变成 n 后的下一帧
  P.snapshotToPaint = (n) => new Promise((res) => {
    const start = P.msgs.length;
    const loop = () => {
      const lbl = document.querySelector('svg.board')?.getAttribute('aria-label') ?? '';
      const m = P.msgs.slice(start).find((x) => x.room);
      if (m && lbl.includes('已下 ' + n + ' 手')) return requestAnimationFrame(() => setTimeout(() => res({ ms: performance.now() - m.at, bytes: m.bytes }), 0));
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
})();
`;

async function main() {
  const page = await cdpPage();
  await page.call('Page.enable');
  await page.call('Runtime.enable');
  await page.call('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 3, mobile: true });
  await page.call('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
  const rows: string[] = [];
  for (const n of COUNTS) {
    const { roomId, A, B, board } = await setupGame(n);
    await page.call('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.call('Page.navigate', { url: BASE + '/' });
    await sleep(800);
    await page.evaluate(`(() => { localStorage.clear(); const s = (k, v) => localStorage.setItem(k, v);
      s('renju.userId', ${JSON.stringify(A.userId)}); s('renju.nickname', '黑方'); s('renju.named', '1'); s('renju.muted', '1');
      for (const g of ['room', 'tap', 'home', 'game', 'play']) s('renju.guide.' + g + '.v1', '1'); })()`);
    await page.call('Page.navigate', { url: `${BASE}/r/${roomId}` });
    await page.evaluate(`new Promise((r) => { const f = () => (document.querySelector('svg.board')?.getAttribute('aria-label') ?? '').includes('已下 ${n} 手') ? r(1) : setTimeout(f, 50); f(); })`);
    await sleep(1500);
    await page.call('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
    await sleep(500);

    const idle = await page.evaluate('__probe.fps(3000)');
    // 第一下：点一个合法空点，出预览圈
    const p = pick(board, 'black', n + 1);
    const rect = await page.evaluate(`(() => { const r = document.querySelector('svg.board').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }; })()`);
    const scale = rect.w / (22 * 2 + 24 * 14);
    const cx = rect.l + (22 + p.x * 24) * scale, cy = rect.t + (22 + p.y * 24) * scale;
    const tapPromise = page.evaluate(`__probe.afterClick(null, () => !!document.querySelector('.board-preview'))`);
    await sleep(50);
    await tap(page, cx, cy);
    const tapMs = await tapPromise;
    await sleep(300);
    const pulsing = await page.evaluate('__probe.fps(3000)');
    // 第二下：点“确定”
    const btn = await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '确定'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const confirmPromise = page.evaluate(`__probe.afterClick(null, () => (document.querySelector('svg.board')?.getAttribute('aria-label') ?? '').includes('已下 ${n + 1} 手'))`);
    await sleep(50);
    await tap(page, btn.x, btn.y);
    const confirmMs = await confirmPromise;
    board.place(p.x, p.y, 'black');
    // 对方（Node）下一手，量“收到快照 → 画完”
    await sleep(400);
    const q = pick(board, 'white', n + 2);
    board.place(q.x, q.y, 'white');
    const snapPromise = page.evaluate(`__probe.snapshotToPaint(${n + 2})`);
    await sleep(50);
    B.send({ t: 'move', ...q });
    const snap = await snapPromise;
    await sleep(600);
    // 点“认输”：只是本地打开确认弹窗
    const rb = await page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '认输'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const resignPromise = page.evaluate(`__probe.afterClick(null, () => [...document.querySelectorAll('.dialog button')].some((x) => x.textContent.includes('认输')))`);
    await sleep(50);
    await tap(page, rb.x, rb.y);
    const resignMs = await resignPromise;
    const lt = await page.evaluate('__probe.longtasks.length');
    rows.push(`${n} 手 | 点棋盘→预览 ${tapMs.toFixed(0)} ms | 点确定→新子画出 ${confirmMs.toFixed(0)} ms | 点认输→弹窗 ${resignMs.toFixed(0)} ms | 收到快照→画完 ${snap.ms.toFixed(0)} ms（${snap.bytes} 字节）| 空闲帧率 ${idle.fps.toFixed(0)}（长任务 ${idle.longtasks} 个 ${idle.longMs.toFixed(0)}ms）| 预览闪烁帧率 ${pulsing.fps.toFixed(0)}（长任务 ${pulsing.longtasks} 个 ${pulsing.longMs.toFixed(0)}ms）| 长任务累计 ${lt}`);
    console.log(rows[rows.length - 1]);
    B.ws.close();
  }
  await page.call('Emulation.setCPUThrottlingRate', { rate: 1 });
  page.close();
  console.log(`\nCPU 降速 ${THROTTLE} 倍，视口 375×812@3x`);
  for (const r of rows) console.log(r);
  process.exit(0);
}

async function tap(page: Awaited<ReturnType<typeof cdpPage>>, x: number, y: number) {
  await page.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, pointerType: 'mouse' });
  await page.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, pointerType: 'mouse' });
}

void main();
