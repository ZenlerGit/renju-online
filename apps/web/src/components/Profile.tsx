import { useState } from 'preact/hooks';
import { AVATARS, NICKNAME_MAX, avatarImage, sanitizeNickname } from '@renju/core';
import { ensureAccount, getAvatar, getNickname, setAvatar, setNickname, syncProfile } from '../identity.ts';
import { Presence } from './Presence.tsx';

/** 头像圆：选了头像显示头像，没选显示名字的第一个字 */
export function AvatarCircle({ avatar, name, size = 34, color = 'var(--accent)' }: { avatar?: string; name: string; size?: number; color?: string }) {
  return (
    <span
      class="avatar-circle"
      style={{ width: `${size}px`, height: `${size}px`, fontSize: avatar ? `${Math.round(size * 0.58)}px` : `${Math.round(size * 0.44)}px`, background: avatar ? '#fff7e6' : color }}
      aria-hidden="true"
    >
      {avatarImage(avatar) ? <img class="avatar-img" src={avatarImage(avatar)!} alt="" draggable={false} /> : avatar || Array.from(name)[0] || '?'}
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
              const cleanAvatar = setAvatar(a);
              setAvatarState(cleanAvatar);
              void ensureAccount().then((key) => {
                if (key) void syncProfile(clean ?? undefined, cleanAvatar);
              });
              setOpen(false);
            }}
          />
        )}
      </Presence>
    </>
  );
}

export function ProfileDialog({ name, avatar, onSave, onClose }: { name: string; avatar: string; onSave: (name: string, avatar: string) => void; onClose: () => void }) {
  const [v, setV] = useState(name);
  const [a, setA] = useState(avatar);
  const [up, setUp] = useState<'idle' | 'busy' | string>('idle');
  const ok = !!sanitizeNickname(v) && up !== 'busy';
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setUp('busy');
    try {
      setA(await uploadAvatar(file));
      setUp('idle');
    } catch (e) {
      setUp(e instanceof Error ? e.message : '上传失败，换一张试试');
    }
  };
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
            {avatarImage(a) ? (
              <button type="button" role="radio" aria-checked={true} class="avatar-pick on" aria-label="我上传的头像">
                <AvatarCircle avatar={a} name="" size={38} />
              </button>
            ) : null}
            <label class={`avatar-pick avatar-upload${up === 'busy' ? ' busy' : ''}`} aria-label="上传图片做头像">
              <input type="file" accept="image/*" onChange={(e) => { const i = e.currentTarget as HTMLInputElement; void pickFile(i.files?.[0]); i.value = ''; }} />
              <span>{up === 'busy' ? '…' : '+'}</span>
              <span class="avatar-upload-text">{up === 'busy' ? '上传中' : '上传'}</span>
            </label>
          </div>
          {up !== 'idle' && up !== 'busy' ? <span class="tiny" style={{ color: '#b42318' }}>{up}</span> : <span class="tiny muted">上传的图片会裁成正方形，房间里所有人都能看到</span>}
        </div>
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

/** 选的图片：居中裁成正方形，缩成 128×128，优先 webp，再上传；返回头像值（u:xxx） */
async function uploadAvatar(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('只能选图片');
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('这张图片打不开，换一张试试');
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 128, 128);
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
  bmp.close();
  let data = c.toDataURL('image/webp', 0.82);
  if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.85);
  const r = await fetch('/api/rooms/avatar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data }) });
  const j = (await r.json().catch(() => ({}))) as { avatar?: string; message?: string };
  if (!r.ok || !j.avatar) throw new Error(j.message ?? '上传失败，换一张试试');
  return j.avatar;
}
