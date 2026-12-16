import type { ChatMode, TeamId } from './config.ts';

/**
 * 聊天频道与可见性。
 *
 * - 一个频道（single）：所有人在“公共”频道说话。
 * - 观众与玩家分开（split）：对局中观众在“观众”频道（玩家看不到，防止场外指导），
 *   玩家在“玩家”频道（观众也能看）。
 * - 加上队内频道（team）：在 split 基础上，每队有自己的频道，只有本队看得到，赛后公开。
 *
 * 限制只在对局进行中生效：准备阶段大家都在公共频道，对局结束后所有消息公开。
 */
export type ChatChannel = 'public' | 'players' | 'team0' | 'team1';

/** 在当前对局里的身份 */
export type ChatRole = 'spectator' | TeamId;

export interface ChatMessage {
  id: number;
  channel: ChatChannel;
  /** 系统消息为 null */
  userId: string | null;
  nickname: string;
  text: string;
  at: number;
  /** 发送时正在进行的对局 id，用于“赛后公开” */
  gameId: string | null;
  /** 发送时的聊天模式。对局中切换模式只影响之后的消息，已发的消息按发送时的模式决定谁能看 */
  mode?: ChatMode;
}

export const CHAT_MODE_NAMES: Record<ChatMode, string> = {
  single: '一个频道',
  split: '观众与玩家分开',
  team: '加上队内频道',
};

export const CHAT_MAX_LENGTH = 200;
/** 后进来的人能看到最近多少条 */
export const CHAT_HISTORY = 50;

export const QUICK_PHRASES = ['你好，请多指教', '好棋！', '稍等一下', '我掉线了，马上回来', '下得不错', '再来一局？', '谢谢，辛苦了', '不必理会'] as const;

/** 快捷语语音文件名：服务端 voices 目录里的文件（内容哈希 + 扩展名） */
export const VOICE_FILE_RE = /^[0-9a-f]{16}\.(?:mp3|ogg|wav|m4a)$/;
/** 语音文件的地址（放在 /api/rooms/ 下，线上 nginx 只把几个固定前缀转给本服务） */
export function voiceUrl(file: string): string {
  return `/api/rooms/voice/${file}`;
}
/** 后台上传的语音最大字节数 */
export const VOICE_MAX_BYTES = 700 * 1024; // 转成 base64 后要在线上 nginx 默认的 1 MB 请求上限以内

export function teamChannel(team: TeamId): ChatChannel {
  return team === 0 ? 'team0' : 'team1';
}

/** 频道显示名（split / team 模式下 public 是“观众”频道） */
export function channelName(channel: ChatChannel, mode: ChatMode, playing: boolean): string {
  switch (channel) {
    case 'public':
      return playing && mode !== 'single' ? '观众' : '公共';
    case 'players':
      return '玩家';
    case 'team0':
      return '甲队';
    case 'team1':
      return '乙队';
  }
}

/** 现在能在哪些频道发言。playing 为 false 时只有公共频道。 */
export function writableChannels(mode: ChatMode, role: ChatRole, playing: boolean): ChatChannel[] {
  if (!playing || mode === 'single') return ['public'];
  if (role === 'spectator') return ['public'];
  return mode === 'team' ? ['players', teamChannel(role)] : ['players'];
}

/**
 * 某条消息现在能不能给这个人看。
 * currentGameId：正在进行的对局（没有则为 null）。不是这局对局中发的消息一律公开。
 */
export function canReadChat(msg: Pick<ChatMessage, 'channel' | 'gameId' | 'mode'>, currentMode: ChatMode, role: ChatRole, currentGameId: string | null): boolean {
  if (!currentGameId || msg.gameId !== currentGameId) return true;
  const mode = msg.mode ?? currentMode;
  switch (msg.channel) {
    case 'public':
      return mode === 'single' || role === 'spectator';
    case 'players':
      return true;
    case 'team0':
      return role === 0;
    case 'team1':
      return role === 1;
  }
}

/** 清理聊天内容：去掉控制字符（保留换行转为空格），限制长度。空内容返回 null。 */
export function sanitizeChat(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = Array.from(raw.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, CHAT_MAX_LENGTH).join('');
  return s.length > 0 ? s : null;
}
