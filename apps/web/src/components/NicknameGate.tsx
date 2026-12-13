import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { NICKNAME_MAX, sanitizeNickname } from '@renju/core';
import { hasChosenNickname, setNickname } from '../identity.ts';

/**
 * 第一次进入网页时先起名：没设置过昵称的人看不到页面内容（也不会连进房间），
 * 输入框是空的，必须自己填一个。设置过一次后浏览器会记住，以后不再弹出。
 */
export function NicknameGate({ children }: { children: ComponentChildren }) {
  const [named, setNamed] = useState(hasChosenNickname());
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  if (named) return <>{children}</>;

  const inRoom = /^\/r\/(\d{6})/.exec(location.pathname)?.[1];
  return (
    <div class="page" style={{ justifyContent: 'center', alignItems: 'center', padding: '24px' }}>
      <form
        class="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = sanitizeNickname(v);
          if (!clean) return setErr('请输入昵称');
          setNickname(clean);
          setNamed(true);
        }}
      >
        <label for="first-nick" class="bold" style={{ fontSize: '18px' }}>
          给自己起个昵称
        </label>
        <span class="small muted">{inRoom ? `起好名字就进入房间 ${inRoom}` : '下棋和聊天时大家看到的名字'}</span>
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
        {err ? <span class="tiny" style={{ color: 'var(--danger, #c0392b)' }}>{err}</span> : <span class="tiny muted">以后可以在房间里点“我的昵称”修改</span>}
        <button type="submit" class="btn btn-primary btn-block" disabled={!v.trim()}>
          {inRoom ? '进入房间' : '确定'}
        </button>
      </form>
    </div>
  );
}
