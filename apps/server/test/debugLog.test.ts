import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { debugLog, debugLogTail, setDebugLogFile } from '../src/debugAnalyze.ts';

it('日志写满以后丢掉较旧的一半，新的照样写得进去', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'renju-log-')), 'debug.log');
  setDebugLogFile(file);
  writeFileSync(file, Array.from({ length: 60_000 }, (_, i) => `第${i}行${'x'.repeat(90)}`).join('\n') + '\n');
  await debugLog({ kind: 'note', data: '新的一条' }, 'UA');
  expect(statSync(file).size).toBeLessThan(4_000_000);
  expect(readFileSync(file, 'utf8')).toMatch(/^第\d+行x+\n/);
  expect((await debugLogTail(1))[0]).toContain('新的一条');
});
