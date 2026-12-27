import { useEffect, useState } from 'preact/hooks';
import { isDefaultNickname, NICKNAME_MAX, sanitizeNickname } from '@renju/core';
import { checkAccount, ensureAccount, getAvatar } from '../identity.ts';
import { saveProfile, useNamed } from './Profile.tsx';

/** 最多等服务器这么久，断网也能起名 */
const WAIT_MS = 3000;

/**
 * 没写过名字就弹起名框，写过一次浏览器记住，不再弹。
 * 弹之前先问服务器：这个浏览器以前写过名字的，直接拿回来。
 */
export function NicknameGate({ inRoom, onNamed }: { inRoom?: string; /** 自己在这里起好了名字（从服务器拿回来的不算） */ onNamed?: () => void }) {
  const named = useNamed();
  const [asked, setAsked] = useState(false);
  const [v, setV] = useState('');
  useEffect(() => {
    if (named) return;
    const done = () => setAsked(true);
    void ensureAccount().then(checkAccount).then(done, done);
    const t = setTimeout(done, WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  if (named || !asked) return null;
  const clean = sanitizeNickname(v);
  const taken = !!clean && isDefaultNickname(clean);
  return (
    <div class="overlay nick-overlay" role="dialog" aria-modal="true" aria-label="起昵称">
      <form
        class="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!clean || taken) return;
          saveProfile(clean, getAvatar());
          onNamed?.();
        }}
      >
        <label for="first-nick" class="bold" style={{ fontSize: '18px' }}>
          给自己起个昵称
        </label>
        <span class="small muted">{inRoom ? `起好名字就能在房间 ${inRoom} 里下棋、聊天` : '下棋和聊天时大家看到的名字'}</span>
        <input id="first-nick" class="input" maxLength={NICKNAME_MAX} placeholder="1–12 个字" autoFocus value={v} onInput={(e) => setV(e.currentTarget.value)} />
        <span class="tiny muted">{taken ? '换一个名字' : '以后点自己的名字可以改'}</span>
        <button type="submit" class="btn btn-primary btn-block" disabled={!clean || taken}>
          确定
        </button>
      </form>
    </div>
  );
}
