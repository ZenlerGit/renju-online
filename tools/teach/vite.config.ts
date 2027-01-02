import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';
import type { Lesson, Live, Puzzle, TeachState } from './types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
/** 题和讲解在仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content） */
const content = process.env.RENJU_CONTENT ?? resolve(repo, '../renju-content');
const lessonsDir = resolve(content, 'sanshou/lessons');
const liveFile = resolve(here, 'live.json');
const queueFile = resolve(here, 'queue.json');

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;

const puzzles = new Map(
  readJson<{ puzzles: Puzzle[] }>(resolve(content, 'sanshou/puzzles.json')).puzzles.map((p) => [p.id, p]),
);

function findPuzzle(id: string): Puzzle {
  const p = puzzles.get(id);
  if (!p) throw new Error(`题库里没有 ${id}`);
  return p;
}

function readState(): TeachState {
  const queue = readJson<string[]>(queueFile).map(findPuzzle);
  const live: Live = existsSync(liveFile) ? readJson<Live>(liveFile) : { id: queue[0]!.id, note: null, beat: 0, moves: [] };
  const puzzle = findPuzzle(live.id);
  const lessonFile = resolve(lessonsDir, `${puzzle.id}.json`);
  const lesson: Lesson = existsSync(lessonFile) ? readJson<Lesson>(lessonFile) : { id: puzzle.id, notes: [] };
  return { queue, puzzle, lesson, live };
}

/** 讲解、当前局面都是本地 JSON 文件：文件一变就推给页面，页面上的操作写回 live.json */
function teach(): Plugin {
  return {
    name: 'teach',
    configureServer(server) {
      mkdirSync(lessonsDir, { recursive: true });
      server.watcher.add([lessonsDir, liveFile, queueFile]);
      const push = (file: string) => {
        const f = resolve(file);
        if (f !== liveFile && f !== queueFile && dirname(f) !== lessonsDir) return;
        try {
          server.ws.send('teach:state', readState());
        } catch (e) {
          server.config.logger.error(`讲题数据读不了：${String(e)}`);
        }
      };
      server.watcher.on('add', push);
      server.watcher.on('change', push);
      server.watcher.on('unlink', push);
      server.ws.on('teach:hello', (_, client) => client.send('teach:state', readState()));
      server.ws.on('teach:live', (live: Live) => {
        findPuzzle(live.id);
        writeFileSync(liveFile, `${JSON.stringify(live)}\n`);
        push(liveFile);
      });
    },
  };
}

export default defineConfig({
  root: here,
  plugins: [preact(), teach()],
  server: { host: '127.0.0.1', port: 5190, strictPort: true, fs: { allow: [repo] } },
});
