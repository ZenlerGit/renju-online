import { setMode, type Mode } from '../mode.ts';
import './modeSwitch.css';

/** 切模式前的说明：切到完整模式列出多了什么，切到简易模式列出少了什么。只改这台设备的显示 */
const GAIN: [string, string, string][] = [
  ['M5 20V10M12 20V4M19 20v-7', '战绩', '对战和残局记录'],
  ['M4 4h16v16H4zM4 12h16M12 4v16', '复盘推演', '摆棋、识谱、AI 分析整盘'],
  ['M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.3l6-.7z', '残局挑战', 'VCF 闯关、VCT 残局、好友 PK'],
  ['M6 4h12v16H6zM9 8h6M9 12h6M9 16h4', '更多规则', '禁手、开局规则、步时加时、最多 4v4'],
  ['M8 5l-5 7 5 7M16 5l5 7-5 7', '局后摆棋', '对局后在房间里接着摆'],
];
const LOSE: [string, string, string][] = [
  ['M5 12h.01M12 12h.01M19 12h.01', '按钮更少', '悔棋、求和、认输收进「⋯」'],
  ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', '只下无禁手', '不用记禁手和开局规则'],
  ['M4 7h16M4 12h16M4 17h10', '先收起来', '战绩、复盘推演、残局、禁手和开局规则、局后摆棋'],
];

export function ModeSwitchDialog({ to, onClose }: { to: Mode; onClose: () => void }) {
  const full = to === 'full';
  const rows = full ? GAIN : LOSE;
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet ms-sheet" role="dialog" aria-modal="true" aria-label={full ? '切到完整模式' : '切到简易模式'} onClick={(e) => e.stopPropagation()}>
        <span class="ms-title">{full ? '切到完整模式' : '简易模式 切过去吗？'}</span>
        <span class="ms-sub">{full ? '多了这些，界面会多几个按钮：' : '界面更简洁，适合刚上手；但会少一些功能'}</span>
        <div class="ms-rows">
          {rows.map(([d, t, sub]) => (
            <div key={t} class="ms-row">
              <span class="ms-ic" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2f5d4a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d={d} /></svg>
              </span>
              <span>
                <b>{t}</b>
                <small>{sub}</small>
              </span>
            </div>
          ))}
        </div>
        <span class="ms-foot">{full ? '随时可以在右上角设置里切回简易模式。' : '你的战绩和棋谱都还在，切回完整模式就能看到。'}</span>
        <div class="ms-btns">
          <button class="ms-no" onClick={onClose}>先不了</button>
          <button
            class="ms-go"
            onClick={() => {
              setMode(to);
              onClose();
            }}
          >
            {full ? '切到完整模式' : '切到简易模式'}
          </button>
        </div>
      </div>
    </div>
  );
}
