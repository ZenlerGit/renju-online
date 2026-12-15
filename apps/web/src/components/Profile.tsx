import { useState } from 'preact/hooks';
import { AVATARS, NICKNAME_MAX, sanitizeNickname } from '@renju/core';
import { getAvatar, getForbiddenHints, getNickname, setAvatar, setForbiddenHints, setNickname } from '../identity.ts';
import { Presence } from './Presence.tsx';

/** 头像圆：选了头像显示头像，没选显示名字的第一个字 */
export function AvatarCircle({ avatar, name, size = 34, color = 'var(--accent)' }: { avatar?: string; name: string; size?: number; color?: string }) {
  return (
    <span
      class="avatar-circle"
      style={{ width: `${size}px`, height: `${size}px`, fontSize: avatar ? `${Math.round(size * 0.58)}px` : `${Math.round(size * 0.44)}px`, background: avatar ? '#fff7e6' : color }}
      aria-hidden="true"
    >
      {avatar || Array.from(name)[0] || '?'}
    </span>
  );
}

/** 首页右上角：自己的头像和昵称，点开改名、换头像 */
export function ProfileButton() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(getNickname());
  const [avatar, setAvatarState] = useState(getAvatar());
  return (
    <>
      <button class="profile-btn" onClick={() => setOpen(true)} aria-label={`我的资料：${name}，点击修改昵称和头像`}>
        <AvatarCircle avatar={avatar} name={name} size={32} />
        <span class="profile-name">{name}</span>
      </button>
      <Presence show={open}>
        {() => (
          <ProfileDialog
            name={name}
            avatar={avatar}
            onClose={() => setOpen(false)}
            onSave={(n, a) => {
              const clean = setNickname(n);
              if (clean) setName(clean);
              setAvatarState(setAvatar(a));
              setOpen(false);
            }}
          />
        )}
      </Presence>
    </>
  );
}

function ProfileDialog({ name, avatar, onSave, onClose }: { name: string; avatar: string; onSave: (name: string, avatar: string) => void; onClose: () => void }) {
  const [v, setV] = useState(name);
  const [a, setA] = useState(avatar);
  const [hints, setHints] = useState(getForbiddenHints());
  const ok = !!sanitizeNickname(v);
  return (
    <div class="overlay" onClick={onClose}>
      <form
        class="sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSave(v, a);
        }}
        role="dialog"
        aria-label="我的资料"
      >
        <div class="row" style={{ gap: '12px' }}>
          <AvatarCircle avatar={a} name={sanitizeNickname(v) ?? name} size={56} />
          <div class="stack grow" style={{ gap: '4px' }}>
            <label for="profile-nick" class="bold" style={{ fontSize: '17px' }}>
              我的资料
            </label>
            <span class="tiny muted">下棋和聊天时大家看到的名字和头像</span>
          </div>
        </div>
        <input id="profile-nick" class="input" maxLength={NICKNAME_MAX} placeholder="1–12 个字，可以重名" value={v} onInput={(e) => setV((e.currentTarget as HTMLInputElement).value)} />
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">头像</span>
          <div class="avatar-grid" role="radiogroup" aria-label="选择头像">
            <button type="button" role="radio" aria-checked={a === ''} class={`avatar-pick${a === '' ? ' on' : ''}`} onClick={() => setA('')} aria-label="默认：名字首字">
              <AvatarCircle name={sanitizeNickname(v) ?? name} size={38} />
            </button>
            {AVATARS.map((x) => (
              <button type="button" key={x} role="radio" aria-checked={a === x} class={`avatar-pick${a === x ? ' on' : ''}`} onClick={() => setA(x)} aria-label={`头像 ${x}`}>
                <AvatarCircle avatar={x} name="" size={38} />
              </button>
            ))}
          </div>
        </div>
        <label class="row small" style={{ gap: '8px' }}>
          <input
            type="checkbox"
            checked={hints}
            onChange={(e) => {
              const on = (e.currentTarget as HTMLInputElement).checked;
              setHints(on);
              setForbiddenHints(on);
            }}
          />
          有禁手的对局里，轮到我下黑棋时标出禁手点
        </label>
        <div class="row">
          <button type="button" class="btn grow" onClick={onClose}>
            取消
          </button>
          <button type="submit" class="btn btn-primary grow" disabled={!ok}>
            保存
          </button>
        </div>
      </form>
    </div>
  );
}
