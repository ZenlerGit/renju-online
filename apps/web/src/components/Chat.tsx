import { emotePicks } from '../props/packs.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useWallet } from '../economy/api.ts';
import { useSite } from '../site.ts';
import {
  CHAT_MAX_LENGTH,
  CHAT_MODE_NAMES,
  channelName,
  EMOTES,
  EMOTE_KINDS,
  lockedEmotes,
  type EmoteKind,
  writableChannels,
  type ChatChannel,
  type ChatMessage,
  type ChatMode,
  type ChatRole,
  type QuickPhrase,
  COMMON_PHRASE_GROUP,
} from '@renju/core';

interface Props {
  messages: readonly ChatMessage[];
  mode: ChatMode;
  role: ChatRole;
  playing: boolean;
  me: string;
  muted: boolean;
  /** 对局中棋手禁言：不能发、看不到聊天 */
  silenced?: boolean;
  /** 正在进行的对局 id：只有这局里发的消息按“观众 / 玩家”频道显示 */
  gameId: string | null;
  onSend: (channel: ChatChannel, text: string) => void;
  /** 房主才有：切换聊天模式（对局中也可以，只影响之后的消息） */
  onModeChange?: (mode: ChatMode) => void;
  /** 放在弹出面板里：不要卡片边框，列表更高 */
  bare?: boolean;
  /** 发表情（不传就不显示表情按钮） */
  onEmote?: (kind: EmoteKind) => void;
  /** 能 @ 的人：房间里其他人的昵称 */
  members: readonly string[];
  /** 我的昵称：别人 @ 到我的消息整条高亮 */
  myName: string;
}

const CHANNEL_COLOR: Record<ChatChannel, string> = {
  public: 'var(--muted)',
  players: 'var(--ink)',
  team0: 'var(--team-a)',
  team1: 'var(--team-b)',
};

function time(at: number): string {
  const d = new Date(at);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 按 @昵称 切开一条消息：奇数位是被 @ 的昵称。长的昵称先认，「@小明明」不会当成「@小明」 */
export function splitMentions(text: string, names: readonly string[]): string[] {
  const list = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) return [text];
  return text.split(new RegExp(`@(${list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`));
}

/** 聊天面板：消息列表 + 频道选择 + 输入框 + 快捷语。可见性由服务端过滤，这里只负责展示。 */
export function ChatPanel({ messages, mode, role, playing, me, muted: mutedByHost, silenced, gameId, onSend, onModeChange, onEmote, bare, members, myName }: Props) {
  const site = useSite();
  const phrases = site.chat.phrases;
  const wallet = useWallet();
  const muted = mutedByHost || !!silenced;
  const channels = writableChannels(mode, role, playing);
  const [channel, setChannel] = useState<ChatChannel>(channels[0]!);
  const [text, setText] = useState('');
  /** 聊天记录 / 快捷语 / 表情：快捷语和表情各自单独展开，替换掉聊天记录，不往上顶 */
  const [view, setView] = useState<'chat' | 'quick' | 'emote'>('chat');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** 正在打字：新消息一律滚到底 */
  const typing = useRef(false);
  const toBottom = () => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  };
  const showTags = playing && mode !== 'single';

  // 可发言的频道变了（开局、结束）：回到第一个
  useEffect(() => {
    if (!channels.includes(channel)) setChannel(channels[0]!);
  }, [channels.join(',')]);

  // 打开时、从快捷语或表情回来时直接看到最新的
  useEffect(() => {
    if (view === 'chat' && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [view]);

  // 新消息滚到底部（用户往上翻看时不打扰）
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    if (typing.current || el.scrollHeight - el.scrollTop - el.clientHeight < 80 || messages[messages.length - 1]?.userId === me) el.scrollTop = el.scrollHeight;
  }, [messages.length, messages[messages.length - 1]?.id]);

  // 手机弹出键盘会把可视区域变小：打字时跟着滚到底
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const f = () => typing.current && toBottom();
    vv.addEventListener('resize', f);
    return () => vv.removeEventListener('resize', f);
  }, []);

  const submit = (t: string) => {
    const clean = t.trim();
    if (!clean) return;
    onSend(channel, clean);
    setText('');
  };
  /** 选了一句快捷语：点击直接发送，不用再放进输入框点发送 */
  const pickPhrase = (t: string) => {
    submit(t);
    setView('chat');
  };

  // 输入框末尾是 @ 加几个字：列出昵称这样开头的人，点一下补全
  const at = /@([^\s@]*)$/.exec(text);
  const candidates = at ? members.filter((n) => n.startsWith(at[1]!) && at.index + n.length + 2 <= CHAT_MAX_LENGTH) : [];
  const pickMention = (n: string) => {
    setText(`${text.slice(0, at!.index)}@${n} `);
    input.current?.focus();
  };

  return (
    <section class={bare ? 'stack' : 'card stack'} style={bare ? { gap: '8px' } : { margin: '0 16px 16px', padding: '12px', gap: '8px' }} aria-label="聊天">
      <div class="row" style={{ justifyContent: 'space-between' }}>
        {bare ? <span /> : (
          <span class="bold" style={{ fontSize: '14px' }}>
            聊天
          </span>
        )}
        {onModeChange ? (
          <select
            class="tiny"
            aria-label="聊天模式（房主）"
            style={{ border: '1px solid var(--line)', borderRadius: '8px', background: 'var(--chip)', padding: '2px 6px', color: 'var(--ink)' }}
            value={mode}
            onChange={(e) => onModeChange((e.currentTarget as HTMLSelectElement).value as ChatMode)}
          >
            {(Object.keys(CHAT_MODE_NAMES) as ChatMode[]).map((m) => (
              <option key={m} value={m}>
                {CHAT_MODE_NAMES[m]}
              </option>
            ))}
          </select>
        ) : null}
        {showTags ? (
          <span class="tiny muted">{mode === 'team' ? '队内频道只有本队看得到，赛后公开' : '对局中玩家看不到观众频道'}</span>
        ) : null}
      </div>

      {view === 'chat' ? (
        <div ref={list} class="stack" style={{ gap: '6px', maxHeight: bare ? '50dvh' : '240px', minHeight: bare ? '160px' : '80px', overflowY: 'auto', fontSize: '14px', lineHeight: 1.45 }}>
          {messages.length === 0 ? <span class="small muted">还没有消息，打个招呼吧</span> : null}
          {messages.map((m) => {
            const parts = m.userId === null ? [] : splitMentions(m.text, [...members, myName]);
            const toMe = m.userId !== me && parts.some((p, i) => i % 2 === 1 && p === myName);
            return m.userId === null ? (
              <div key={m.id} class="tiny" style={{ color: 'var(--faint)', textAlign: 'center' }}>
                {m.text} · {time(m.at)}
              </div>
            ) : (
              <div key={m.id} class={toMe ? 'chat-to-me' : undefined} style={{ wordBreak: 'break-word' }}>
                {showTags || m.channel !== 'public' ? (
                  <span class="tiny" style={{ color: CHANNEL_COLOR[m.channel], border: '1px solid currentColor', borderRadius: '6px', padding: '0 4px', marginRight: '4px' }}>
                    {channelName(m.channel, mode, playing && !!gameId && m.gameId === gameId)}
                  </span>
                ) : null}
                <span class="bold" style={{ color: m.userId === me ? 'var(--team-a)' : 'var(--ink)' }}>
                  {m.userId === me ? `${m.nickname}（我）` : m.nickname}
                </span>
                <span class="muted">：</span>
                <span class="chat-text">{parts.map((p, i) => (i % 2 ? <b key={i} class="chat-at">@{p}</b> : p))}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div class="chat-sub" style={{ minHeight: bare ? '160px' : '80px', maxHeight: bare ? '50dvh' : '240px' }}>
          <button type="button" class="chat-back" onClick={() => setView('chat')}>
            ‹ 回聊天
          </button>
          {view === 'emote' && onEmote ? (
            <div class="emote-grid" role="group" aria-label="发表情">
              {emotePicks().filter((k) => !lockedEmotes(site.economy, wallet?.owned ?? []).has(k.k)).map((k) => (
                <button key={k.k} type="button" class="emote-pick" disabled={muted} onClick={() => { setView('chat'); onEmote(k.k as EmoteKind); }}>
                  <span class="emote-pick-icon">{k.icon}</span>
                  {k.name}
                </button>
              ))}
            </div>
          ) : (
            <PhraseGroups phrases={phrases} disabled={muted} onPick={pickPhrase} />
          )}
        </div>
      )}

      {channels.length > 1 ? (
        <div class="row" style={{ gap: '6px' }} role="radiogroup" aria-label="发言频道">
          {channels.map((c) => (
            <button key={c} role="radio" aria-checked={c === channel} class={`chip btn-sm${c === channel ? ' on' : ''}`} style={{ minHeight: '30px' }} onClick={() => setChannel(c)}>
              {channelName(c, mode, playing)}
            </button>
          ))}
        </div>
      ) : null}

      {candidates.length ? (
        <div class="row" style={{ flexWrap: 'wrap', gap: '6px', maxHeight: '120px', overflowY: 'auto' }} role="group" aria-label="选要 @ 的人">
          {candidates.map((n) => (
            // 按下时不抢走输入框的焦点，手机键盘不收起
            <button key={n} type="button" class="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => pickMention(n)}>
              @{n}
            </button>
          ))}
        </div>
      ) : null}

      <form
        class="row"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <button type="button" class={`btn btn-sm${view === 'quick' ? ' on' : ''}`} style={{ minHeight: '40px' }} aria-expanded={view === 'quick'} onClick={() => setView(view === 'quick' ? 'chat' : 'quick')}>
          快捷语
        </button>
        {onEmote ? (
          <button type="button" class={`btn btn-sm${view === 'emote' ? ' on' : ''}`} style={{ minHeight: '40px', padding: '0 10px' }} aria-label="发表情" aria-expanded={view === 'emote'} onClick={() => setView(view === 'emote' ? 'chat' : 'emote')}>
            😄
          </button>
        ) : null}
        <input
          ref={input}
          class="input grow"
          style={{ height: '40px', fontSize: '15px' }}
          maxLength={CHAT_MAX_LENGTH}
          placeholder={silenced ? '对局中棋手不能聊天' : muted ? '你已被房主禁言' : `发到${channelName(channel, mode, playing)}频道`}
          aria-label="聊天内容"
          disabled={muted}
          value={text}
          onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
          onFocus={(e) => {
            typing.current = true;
            toBottom();
            // 键盘弹出动画结束后再滚一次，并把输入框露出来
            const input = e.currentTarget as HTMLInputElement;
            for (const ms of [120, 350]) window.setTimeout(() => { toBottom(); input.scrollIntoView({ block: 'nearest' }); }, ms);
          }}
          onBlur={() => { typing.current = false; }}
        />
        <button type="submit" class="btn btn-sm btn-primary" style={{ minHeight: '40px' }} disabled={muted || !text.trim()}>
          发送
        </button>
      </form>
    </section>
  );
}

/**
 * 快捷语（语音包）分组：「常用」直接平铺；其他分类收成按钮，点开看这一类，带「‹ 返回」。分类在后台「快捷短语」里填。
 */
export function PhraseGroups({ phrases, disabled, onPick, voiceOn = true }: { phrases: readonly QuickPhrase[]; disabled?: boolean; onPick: (text: string) => void; voiceOn?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const groupOf = (q: QuickPhrase) => q.group || COMMON_PHRASE_GROUP;
  const others = [...new Set(phrases.map(groupOf))].filter((g) => g !== COMMON_PHRASE_GROUP);
  const shown = phrases.filter((q) => groupOf(q) === (open ?? COMMON_PHRASE_GROUP));
  return (
    <div class="stack" style={{ gap: '8px' }}>
      {open ? (
        <button type="button" class="chat-back" onClick={() => setOpen(null)}>
          ‹ {open}
        </button>
      ) : null}
      <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
        {shown.map((q) => (
          <button key={q.text} type="button" class="chip btn-sm" style={{ minHeight: '32px' }} disabled={disabled} onClick={() => onPick(q.text)}>
            {q.voice && voiceOn ? <span aria-label="有语音">🔊 </span> : null}
            {q.text}
          </button>
        ))}
      </div>
      {!open && others.length ? (
        <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
          {others.map((g) => (
            <button key={g} type="button" class="phrase-group" onClick={() => setOpen(g)}>
              {g} ›
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
