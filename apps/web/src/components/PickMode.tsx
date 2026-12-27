import { useRef, useState } from 'preact/hooks';
import type { PickPresets } from '@renju/core';
import { applyPickPreset, usePrefs } from '../prefs.ts';
import { useSite } from '../site.ts';
import { useNamed } from './Profile.tsx';

const KEY = 'renju.pick';

/** 这台设备选过游玩方式（或跳过）就不再问 */
function picked(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
}

/** 打开网页时还没名字、刚刚起好：该选游玩方式了。选完或跳过调第二个 */
export function usePicking(): [boolean, () => void] {
  const named = useNamed();
  const before = useRef(named);
  const [done, setDone] = useState(picked);
  return [
    named && !before.current && !done,
    () => {
      try {
        localStorage.setItem(KEY, '1');
      } catch {}
      setDone(true);
    },
  ];
}

const CHOICES: { id: keyof PickPresets; icon: string; name: string; text: string }[] = [
  { id: 'quiet', icon: '🍵', name: '安静下棋', text: '没有特效、弹幕和语音，下棋时看不到观众聊天' },
  { id: 'lively', icon: '🎉', name: '热闹娱乐', text: '落子有特效，能看到道具、表情和弹幕，快捷语有语音' },
];

/** 新玩家起好名字后问一次：选了把后台这一套开关写到本机，跳过就保持默认 */
export function PickMode({ onDone }: { onDone: () => void }) {
  const site = useSite();
  const prefs = usePrefs(site);
  return (
    <div class="overlay nick-overlay" role="dialog" aria-modal="true" aria-label="选游玩方式">
      <div class="dialog pick-dialog">
        <button type="button" class="pick-skip" onClick={onDone}>
          跳过
        </button>
        <span class="bold" style={{ fontSize: '20px' }}>你想怎么玩？</span>
        {CHOICES.map((c) => (
          <button
            key={c.id}
            type="button"
            class={`pick-btn ${c.id}`}
            onClick={() => {
              applyPickPreset(site.pickPresets[c.id]);
              onDone();
            }}
          >
            <span class="pick-icon" aria-hidden="true">{c.icon}</span>
            <span class="pick-words">
              <b>{c.name}</b>
              <span>{c.text}</span>
            </span>
          </button>
        ))}
        {prefs.shown('fxMove') ? <span class="small muted">以后在设置里能改</span> : null}
      </div>
    </div>
  );
}

/** 房间以外的页面用；房间页自己弹，选完再出引导，见 Room.tsx */
export function PickModeGate() {
  const [picking, done] = usePicking();
  return picking ? <PickMode onDone={done} /> : null;
}
