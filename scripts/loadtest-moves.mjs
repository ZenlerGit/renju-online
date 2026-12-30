// 压测：两个真人连续落子，测每手“发出 move → 收到含这一手的快照”的往返时间和快照大小。
// 用法：node scripts/loadtest-moves.mjs [http://127.0.0.1:8787] [手数=150] [每手间隔ms=180]
import WebSocket from 'ws';

const BASE = process.argv[2] ?? 'http://127.0.0.1:8787';
const TOTAL = Number(process.argv[3] ?? 150);
const GAP = Number(process.argv[4] ?? 180);
const SIZE = 15;
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
const PROTOCOL_VERSION = 18;

const rid = () => 'lt-' + Math.random().toString(36).slice(2, 12);

function client(userId, nickname) {
  const ws = new WebSocket(WS_URL);
  const c = { ws, userId, last: null, waiters: [], wire: () => ws._socket?.bytesRead ?? 0 };
  ws.on('message', (data) => {
    const msg = JSON.parse(String(data));
    if (msg.t === 'room') {
      c.last = msg.room;
      for (const w of c.waiters.splice(0)) w(msg, data.length ?? Buffer.byteLength(String(data)));
    } else if (msg.t === 'error') console.warn(nickname, 'error', msg.code, msg.message);
  });
  c.open = new Promise((r) => ws.on('open', r)).then(() => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, userId, nickname })));
  c.send = (m) => ws.send(JSON.stringify(m));
  c.until = (pred) =>
    new Promise((resolve) => {
      const check = (msg, bytes) => (pred(msg.room) ? resolve({ room: msg.room, bytes }) : c.waiters.push(check));
      if (c.last && pred(c.last)) return resolve({ room: c.last, bytes: 0 });
      c.waiters.push(check);
    });
  return c;
}

// 选不会连五的空点
const board = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
function makesFive(x, y, s) {
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    let n = 1;
    for (const k of [1, -1]) for (let i = 1; ; i++) {
      const a = x + dx * i * k, b = y + dy * i * k;
      if (a < 0 || b < 0 || a >= SIZE || b >= SIZE || board[a][b] !== s) break;
      n++;
    }
    if (n >= 4) return true; // 连四也避开，保险
  }
  return false;
}
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
function pick(s) {
  for (let tries = 0; tries < 5000; tries++) {
    const x = Math.floor(rand() * SIZE), y = Math.floor(rand() * SIZE);
    if (!board[x][y] && !makesFive(x, y, s)) return { x, y };
  }
  throw new Error('找不到安全点');
}

const A = client(rid(), '甲');
const B = client(rid(), '乙');
await Promise.all([A.open, B.open]);
// 建房，房主是 A
const r2 = await fetch(BASE + '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: A.userId, config: { rule: 'freestyle', clock: { gameSeconds: 3600, moveSeconds: 120 } } }) });
const room = (await r2.json()).roomId;
A.send({ t: 'join', roomId: room });
await A.until(() => true);
B.send({ t: 'join', roomId: room });
await B.until((r) => r.spectators.length + r.seats.flat().filter(Boolean).length >= 2);
A.send({ t: 'sit', team: 0, seat: 0 });
B.send({ t: 'sit', team: 1, seat: 0 });
await A.until((r) => r.seats[0][0] && r.seats[1][0]);
A.send({ t: 'ready', ready: true });
B.send({ t: 'ready', ready: true });
await A.until((r) => r.status === 'playing' || (r.game && !r.game.result && r.game.moves));
await new Promise((r) => setTimeout(r, 300));
A.send({ t: 'start' });
await A.until((r) => r.game && !r.game.result && r.status === 'playing');

const rows = [];
for (let i = 0; i < TOTAL; i++) {
  const g = A.last.game;
  const turn = g.turn;
  const mover = turn.userId === A.userId ? A : B;
  const other = mover === A ? B : A;
  const stone = turn.stone === 'black' || turn.stone === 1 ? 1 : 2;
  const p = pick(stone);
  board[p.x][p.y] = stone;
  const n = g.moves.length + 1;
  const w0 = mover.wire();
  const t0 = performance.now();
  const waitSelf = mover.until((r) => r.game && r.game.moves.length >= n);
  const waitOther = other.until((r) => r.game && r.game.moves.length >= n);
  mover.send({ t: 'move', ...p });
  const self = await waitSelf;
  const t1 = performance.now();
  await waitOther;
  const t2 = performance.now();
  if (self.room.game.result) { console.log('对局结束于', n, self.room.game.result); break; }
  rows.push({ n, rtt: t1 - t0, other: t2 - t0, bytes: self.bytes, wire: mover.wire() - w0 });
  await new Promise((r) => setTimeout(r, GAP));
}

// resign 往返
const tr = performance.now();
A.send({ t: 'resign' });
const after = await A.until((r) => r.game?.result);
const resignMs = performance.now() - tr;

const bucket = (lo, hi) => rows.filter((r) => r.n >= lo && r.n <= hi);
const avg = (a, k) => (a.reduce((s, r) => s + r[k], 0) / (a.length || 1));
console.log(`压缩：${A.ws.extensions || '无'}`);
console.log('手数区间 | 平均往返ms | 最大往返ms | 对方收到ms | 快照字节 | 线路字节');
for (const [lo, hi] of [[1, 20], [21, 40], [41, 60], [61, 100], [101, 150]]) {
  const b = bucket(lo, hi);
  if (!b.length) continue;
  console.log(`${lo}-${hi} | ${avg(b, 'rtt').toFixed(2)} | ${Math.max(...b.map((r) => r.rtt)).toFixed(2)} | ${avg(b, 'other').toFixed(2)} | ${Math.round(avg(b, 'bytes'))} | ${Math.round(avg(b, 'wire'))}`);
}
for (const n of [20, 50, 100, 150]) {
  const r = rows.find((x) => x.n === n);
  if (r) console.log(`第 ${n} 手：往返 ${r.rtt.toFixed(2)} ms，快照 ${r.bytes} 字节，线路 ${r.wire} 字节`);
}
console.log(`认输往返 ${resignMs.toFixed(2)} ms，快照 ${after.bytes} 字节，结果`, JSON.stringify(after.room.game.result));
process.exit(0);
