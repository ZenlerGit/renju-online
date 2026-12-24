/**
 * 一个人试 2 打 2：开 4 个并排的 Edge 窗口，每个是不同的账号，建好搅局房，全部进房入座。
 *   node scripts/four-windows.mjs [对战|闯关] [端口，默认 5391]
 * 窗口还开着时再运行一次，就在原来的窗口里换一间新房。
 * 每个窗口用自己的网址（p1.localhost、p2.localhost…），浏览器按网址分开存账号。
 * 用单独的 Edge 资料夹，不动平时用的 Edge。
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NAMES = ['甲', '乙', '丙', '丁'];
const MODES = { 对战: 'stir', 闯关: 'pick3' };
const [modeName = '对战', port = '5391'] = process.argv.slice(2);
const duo = MODES[modeName];
if (!duo) fail(`没有「${modeName}」，可选：${Object.keys(MODES).join('、')}`);
const url = (i) => `http://p${i + 1}.localhost:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fail(text) {
  console.error(text);
  process.exit(1);
}

await fetch(`http://localhost:${port}/api/site`).then((r) => r.ok || fail('服务没起来'), () => fail(`连不上 http://localhost:${port}，先把服务跑起来`));
const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((d) => join(d ?? '', 'Microsoft/Edge/Application/msedge.exe')).find(existsSync) ?? fail('没找到 Edge');
const profile = join(tmpdir(), 'renju-four-windows');
const portFile = join(profile, 'DevToolsActivePort');

/** 浏览器里开着的页面；浏览器没开就是 null */
async function pages() {
  if (!existsSync(portFile)) return null;
  const debug = readFileSync(portFile, 'utf8').split('\n')[0];
  return fetch(`http://127.0.0.1:${debug}/json/list`).then((r) => r.json(), () => null);
}
async function pageOf(i) {
  return (await pages())?.find((p) => p.type === 'page' && p.url.startsWith(url(i)));
}
/** 给一个页面发一条调试命令 */
function call(page, method, params) {
  return new Promise((ok, no) => {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    ws.onerror = () => no(new Error('连不上窗口'));
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== 1) return;
      ws.close();
      if (m.error || m.result.exceptionDetails) no(new Error(m.error?.message ?? m.result.exceptionDetails.exception.description));
      else ok(m.result);
    };
  });
}
const run = async (page, expression) => (await call(page, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;

if (!(await pages())) rmSync(portFile, { force: true });
const windows = [];
for (let i = 0; i < 4; i++) {
  let page = await pageOf(i);
  if (!page) {
    // 第一个窗口启动浏览器，其余由它弹出
    if (i) await call(windows[0], 'Runtime.evaluate', { expression: `open('${url(i)}/', '_blank', 'popup,noopener')`, userGesture: true });
    else spawn(edge, [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', ...(process.env.HEADLESS ? ['--headless=new'] : []), `--app=${url(i)}/`], { detached: true, stdio: 'ignore' }).unref();
    let ready = false;
    for (let n = 0; !ready && n < 100; n++) {
      await sleep(200);
      page = await pageOf(i);
      ready = !!page && (await run(page, 'document.readyState').catch(() => '')) === 'complete';
    }
    if (!ready) fail(`第 ${i + 1} 个窗口没开出来`);
  }
  // 放久了的窗口会被 Edge 休眠，先叫醒
  await call(page, 'Page.setWebLifecycleState', { state: 'active' });
  await call(page, 'Page.bringToFront', {});
  windows.push(page);
}

const room = await run(windows[0], `(async () => {
  while (!localStorage.getItem('renju.deviceKey')) await new Promise((r) => setTimeout(r, 100));
  const r = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: localStorage.getItem('renju.userId'), config: { duo: '${duo}', clock: { gameSeconds: 1800, moveSeconds: 60 } } }) });
  return (await r.json()).roomId ?? null;
})()`);
if (!room) fail('建房失败');

for (const [i, page] of windows.entries()) {
  const { windowId } = await call(page, 'Browser.getWindowForTarget', {});
  const [w, h] = await run(page, '[screen.availWidth, screen.availHeight]');
  await call(page, 'Browser.setWindowBounds', { windowId, bounds: { left: Math.round((i * w) / 4), top: 0, width: Math.round(w / 4), height: h } });
  // 起好名字、跳过新手引导；一个个进，按顺序入座：甲乙一方，丙丁一方
  await run(page, `for (const [k, v] of Object.entries({ nickname: '${NAMES[i]}', named: '1', pick: '1', 'guide.home.v1': '1', 'guide.room.v1': '1' })) localStorage.setItem('renju.' + k, v);
    location.href = '/r/${room}'; 0`);
  await sleep(1500);
}
console.log(`房间 ${room}（搅局${modeName}）：${duo === 'pick3' ? '甲乙一起打机器人，丙丁观战' : '甲乙一方，丙丁一方'}。坐着的都点「准备」就开始。`);
