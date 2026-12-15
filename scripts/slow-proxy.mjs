// 弱网模拟：TCP 代理，限制下行带宽并加单程延迟。
// 用法：node scripts/slow-proxy.mjs [监听端口=8799] [目标端口=8787] [下行 kbps=64] [单程延迟ms=150]
import net from 'node:net';

const [LISTEN = 8799, TARGET = 8787, KBPS = 64, DELAY = 150] = process.argv.slice(2).map(Number);
const bytesPerMs = (KBPS * 1000) / 8 / 1000;

net
  .createServer((client) => {
    const upstream = net.connect(TARGET, '127.0.0.1');
    // 上行：只加延迟
    client.on('data', (d) => setTimeout(() => upstream.write(d), DELAY));
    // 下行：按带宽排队，再加延迟
    let free = 0;
    upstream.on('data', (d) => {
      const now = Date.now();
      free = Math.max(free, now) + d.length / bytesPerMs;
      setTimeout(() => client.write(d), free - now + DELAY);
    });
    const end = () => { client.destroy(); upstream.destroy(); };
    client.on('error', end).on('close', end);
    upstream.on('error', end).on('close', end);
  })
  .listen(LISTEN, '127.0.0.1', () => console.log(`弱网代理 ${LISTEN} → ${TARGET}，下行 ${KBPS} kbps，单程 ${DELAY} ms`));
