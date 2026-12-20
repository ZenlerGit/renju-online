import type WebSocket from 'ws';
import { positionFromMoves, type BotJob } from '@renju/core';
import { localMove } from '@renju/engine';

/** 测试里的客户端替机器人算棋：和浏览器一样回 botResult（测试里都用简易算法） */
export function answerBotJob(ws: WebSocket, job: BotJob): void {
  const move = localMove(positionFromMoves(job.rule, job.moves), job.level);
  if (move) ws.send(JSON.stringify({ t: 'botResult', id: job.id, x: move.x, y: move.y }));
}
