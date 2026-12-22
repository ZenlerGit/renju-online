import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { VOICE_MAX_BYTES, normalizeSiteConfig } from '@renju/core';
import type { Store } from '../db.ts';
import { debugLogClear, debugLogTail } from '../debugAnalyze.ts';
import { clientIp, readJson, router, send, type Ctx } from '../http.ts';
import { currentSite, currentSiteVersion, setCurrentSite, summarizeChange, validateSiteConfig } from '../site.ts';

/** 后台：站点配置的读写、修改记录、退回，快捷语语音，调试日志 */

/** 按文件头认音频：mp3 / ogg / wav / m4a */
export function audioKind(b: Buffer): 'mp3' | 'ogg' | 'wav' | 'm4a' | null {
  if (b.length < 12) return null;
  if (b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'mp3';
  if (b.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (b.toString('ascii', 4, 8) === 'ftyp') return 'm4a';
  return null;
}

function saveSite(c: Ctx, store: Store, raw: unknown, prefix?: string): Response {
  const check = validateSiteConfig(raw);
  if (!check.ok) return send(c, 400, { error: check.error });
  const before = currentSite();
  const summary = summarizeChange(before, check.config);
  const { version, logId } = store.saveSiteConfig(check.config, `后台 ${clientIp(c)}`, prefix ? `${prefix}：${summary}` : summary);
  setCurrentSite(check.config, version);
  return send(c, 200, { ok: true, version, logId, config: check.config });
}

export function siteRoutes(store: Store, voiceDir: string) {
  const r = router();

  r.get('/api/manage/site', (c) => {
    return send(c, 200, { config: currentSite(), version: currentSiteVersion() });
  });

  r.put('/api/manage/site', async (c) => {
    const body = await readJson(c, 512 * 1024);
    const raw = body && typeof body === 'object' && 'config' in body ? (body as { config: unknown }).config : body;
    return saveSite(c, store, raw);
  });

  r.post('/api/manage/room-layout', async (c) => {
    // 调试台「发布」：{ layout, opening }；「恢复默认」：{ layout: null }；带 simple: true 时存成简易模式的布局
    const body = (await readJson(c, 128 * 1024)) as { layout?: unknown; opening?: unknown; simple?: boolean } | null;
    const roomLayout = body && body.layout ? { layout: body.layout, opening: body.opening ?? null } : null;
    const site = currentSite();
    return saveSite(c, store, body?.simple ? { ...site, simple: { ...site.simple, roomLayout } } : { ...site, roomLayout });
  });

  // 快捷语语音：传上来存成文件，返回文件名；配到哪句话上要在“快捷短语”里保存才生效
  r.post('/api/manage/voice', async (c) => {
    const body = (await readJson(c, Math.ceil(VOICE_MAX_BYTES * 1.4) + 200)) as { data?: unknown };
    const d = typeof body.data === 'string' ? /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(body.data) : null;
    const bytes = d ? Buffer.from(d[1]!, 'base64') : null;
    const ext = bytes ? audioKind(bytes) : null;
    if (!bytes || !ext) {
      return send(c, 400, { error: '只支持 mp3、ogg、wav、m4a 格式的音频' });
    }
    if (bytes.length > VOICE_MAX_BYTES) {
      return send(c, 400, { error: '语音文件太大了，最多 700 KB（导出成 mp3 一般只有几十 KB）' });
    }
    const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
    await mkdir(voiceDir, { recursive: true });
    await writeFile(join(voiceDir, name), bytes);
    return send(c, 200, { voice: name });
  });

  r.get('/api/manage/log', (c) => {
    return send(c, 200, { log: store.listSiteLog(50) });
  });

  r.get('/api/manage/log/:id{[0-9]+}', (c) => {
    const row = store.getSiteLog(Number(c.req.param('id')));
    if (!row) return send(c, 404, { error: '找不到这条记录' });
    else return send(c, 200, { ...row, config: normalizeSiteConfig(row.json), json: undefined });
  });

  r.post('/api/manage/revert/:id{[0-9]+}', (c) => {
    const row = store.getSiteLog(Number(c.req.param('id')));
    if (!row) {
      return send(c, 404, { error: '找不到这条记录' });
    }
    return saveSite(c, store, normalizeSiteConfig(row.json), `退回到 #${row.id}`);
  });

  r.get('/api/manage/debug/log', async (c) => {
    return send(c, 200, { lines: await debugLogTail(300), on: currentSite().bots.debugMode });
  });

  r.post('/api/manage/debug/clear', async (c) => {
    await debugLogClear();
    return send(c, 200, { ok: true });
  });

  return r;
}
