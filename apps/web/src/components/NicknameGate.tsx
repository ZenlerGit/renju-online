import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { NICKNAME_MAX, sanitizeNickname } from '@renju/core';
import { hasChosenNickname, setNickname } from '../identity.ts';

/** 起好名字时发出的事件（首页等它再弹欢迎框） */
export const NAMED_EVENT = 'renju:named';

/** 起昵称的弹窗：输入框是空的，必须自己填一个。设置过一次后浏览器会记住，以后不再弹出。 */
export function NickDialog({ inRoom, onDone }: { inRoom?: string; onDone: () => void }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  return (
    <div class="overlay nick-overlay" role="dialog" aria-modal="true" aria-label="起昵称">
      <form
        class="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = sanitizeNickname(v);
          if (!clean) return setErr('请输入昵称');
          setNickname(clean);
          window.dispatchEvent(new Event(NAMED_EVENT));
          onDone();
        }}
      >
        <label for="first-nick" class="bold" style={{ fontSize: '18px' }}>
          给自己起个昵称
        </label>
        <span class="small muted">{inRoom ? `起好名字就能在房间 ${inRoom} 里下棋、聊天` : '下棋和聊天时大家看到的名字'}</span>
        <input
          id="first-nick"
          class="input"
          maxLength={NICKNAME_MAX}
          placeholder="1–12 个字"
          autoFocus
          value={v}
          onInput={(e) => {
            setV((e.currentTarget as HTMLInputElement).value);
            setErr('');
          }}
        />
        {err ? <span class="tiny" style={{ color: 'var(--danger, #c0392b)' }}>{err}</span> : <span class="tiny muted">以后在首页右上角可以改昵称、换头像</span>}
        <button type="submit" class="btn btn-primary btn-block" disabled={!v.trim()}>
          确定
        </button>
      </form>
    </div>
  );
}

/** 首页：先显示首页，没起过名字就在上面弹出起名框（房间页自己弹，见 Room.tsx） */
export function NicknameGate({ children }: { children: ComponentChildren }) {
  const [named, setNamed] = useState(hasChosenNickname());
  return (
    <>
      {children}
      {named ? null : <NickDialog onDone={() => setNamed(true)} />}
    </>
  );
}
