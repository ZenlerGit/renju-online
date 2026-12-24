// 导出成片：node render.mjs <输出目录>。App 用的三条（三种落子声）和网页用的一条（没声音、标志落点不留状态栏）
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { once } from 'node:events'; import puppeteer from 'puppeteer-core';
import { TIMBRES, track } from './sound.js';
const out = process.argv[2], FPS = 30, SR = 48000, T = { '.js': 'text/javascript', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const srv = http.createServer((q, s) => { const f = '.' + new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html'); fs.readFile(f, (e, b) => (e ? s.writeHead(404).end() : s.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }).end(b))); }).listen(0, '127.0.0.1'); await once(srv, 'listening');
const run = async (args) => { const [code] = await once(spawn('ffmpeg', ['-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] }), 'close'); if (code) throw new Error('ffmpeg ' + code); };
const VIDEO = ['-vf', 'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-maxrate', '3M', '-bufsize', '3M', '-profile:v', 'high', '-level', '4.0', '-color_range', 'tv', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart'];
const b = await puppeteer.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu'] });
try {
  for (const [name, top] of [['app', 34], ['web', 0]]) {
    const p = await b.newPage(); await p.goto(`http://127.0.0.1:${srv.address().port}/?w=864&sub=14&top=${top}`); await p.waitForFunction('window.pageReady || window.pageError', { timeout: 90000 }); const err = await p.evaluate('window.pageError'); if (err) throw new Error(err);
    const { V, HITS } = await p.evaluate(async () => { const m = await import('./scene.js'); return { V: m.V, HITS: m.HITS }; }), dir = path.join(out, name); fs.mkdirSync(dir, { recursive: true }); const n = Math.round(V.dur * FPS);
    for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}.jpg`), Buffer.from((await p.evaluate((t) => window.shot(t, 14), i / FPS)).split(',')[1], 'base64'));
    const frames = ['-framerate', String(FPS), '-i', path.join(dir, '%03d.jpg')];
    if (name === 'web') await run([...frames, ...VIDEO, path.join(out, 'web.mp4')]);
    else for (const k of Object.keys(TIMBRES)) { const raw = path.join(out, k + '.f32'); fs.writeFileSync(raw, Buffer.from(track(k, SR, HITS, V.twist, V.dur).buffer)); await run([...frames, '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', raw, ...VIDEO, '-c:a', 'aac', '-b:a', '96k', '-t', String(V.dur), path.join(out, k + '.mp4')]); }
    await p.close();
  }
} finally { await b.close(); srv.close(); }
