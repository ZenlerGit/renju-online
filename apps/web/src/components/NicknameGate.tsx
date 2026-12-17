import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { NICKNAME_MAX, sanitizeNickname } from '@renju/core';
import { hasChosenNickname, setNickname } from '../identity.ts';
import { useSite } from '../site.ts';

/** 平铺的斜向水印背景（SVG data URI） */
export function watermarkBg(text: string): string {
  const esc = text.replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='240' height='150'><text x='120' y='80' text-anchor='middle' transform='rotate(-24 120 75)' font-family='PingFang SC, Noto Sans SC, sans-serif' font-size='14' font-weight='600' letter-spacing='3' fill='%23B8AE9A' fill-opacity='0.35'>${esc}</text></svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg).replace(/%2523/g, '%23')}")`;
}

/** 起好名字时发出的事件（首页等它再弹欢迎框） */
export const NAMED_EVENT = 'renju:named';

/**
 * 第一次进入网页时起名：输入框是空的，必须自己填一个。设置过一次后浏览器会记住，以后不再弹出。
 * 首页：先显示首页，再在上面弹出起名框；房间链接：起好名字才进房（不然别人看到的是“棋手 xxxx”）。
 */
export function NicknameGate({ children }: { children: ComponentChildren }) {
  const [named, setNamed] = useState(hasChosenNickname());
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const site = useSite();
  if (named) return <>{children}</>;

  const inRoom = /^\/r\/(\d{6})/.exec(location.pathname)?.[1];
  const form = (
      <form
        class="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = sanitizeNickname(v);
          if (!clean) return setErr('请输入昵称');
          setNickname(clean);
          setNamed(true);
          window.dispatchEvent(new Event(NAMED_EVENT));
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
        {err ? <span class="tiny" style={{ color: 'var(--danger, #c0392b)' }}>{err}</span> : <span class="tiny muted">以后在首页右上角可以改昵称、换头像</span>}
        <button type="submit" class="btn btn-primary btn-block" disabled={!v.trim()}>
          {inRoom ? '进入房间' : '确定'}
        </button>
      </form>
  );
  if (!inRoom)
    return (
      <>
        {children}
        <div class="overlay nick-overlay" role="dialog" aria-modal="true" aria-label="起昵称">{form}</div>
      </>
    );
  return (
    <div class="page" style={{ justifyContent: 'center', alignItems: 'center', padding: '24px', backgroundImage: watermarkBg(site.texts.watermark), backgroundRepeat: 'repeat' }}>
      {form}
    </div>
  );
}
