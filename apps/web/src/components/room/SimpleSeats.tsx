import { Frame } from '../../economy/parts.tsx';
import { avatarImage, type SeatView, type TeamId } from '@renju/core';

/** 四角座位里的一个人 */
export interface CornerSeat {
  seat: SeatView | null;
  index: number;
  mine: boolean;
  host: boolean;
  /** 准备前：已准备 / 未准备；对局中：步时（步时不限不显示） */
  chip: { text: string; tone: 'ok' | 'wait' | 'step' | 'on' | 'last10' | 'off' } | null;
  active: boolean;
  /** 机器人在替他下 */
  auto?: boolean;
  say?: string;
  canRemove: boolean;
  /** 空位能不能加机器人 */
  canBot: boolean;
  /** 搅局这一手的角色：选 选好点，扰 放干扰点，? 猜 */
  role?: '选' | '?' | '扰';
}

export interface SeatRowProps {
  team: TeamId;
  stone: 'black' | 'white';
  side: string;
  /** 这一队的局时 */
  clock: string;
  clockActive: boolean;
  clockLow: boolean;
  seats: CornerSeat[];
  /** 下面一排（自己这队）：1v1 时局时在左、人在右 */
  bottom: boolean;
  onTap: (i: number) => void;
  onRemove: (i: number) => void;
  onBot: (i: number, el: HTMLElement) => void;
  /** 空位且能加人时点「+」：弹「加入座位 / 加机器人」 */
  onChoose: (i: number, el: HTMLElement) => void;
}

function Corner({ c, stone, right, onTap, onRemove, onChoose }: { c: CornerSeat; stone: 'black' | 'white'; right: boolean; onTap: () => void; onRemove: () => void; onChoose: (el: HTMLElement) => void }) {
  const st = c.seat;
  const name = !st ? '空位' : st.bot ? st.nickname.replace(/^机器人[·・]?/, '') : st.nickname;
  const img = st && !st.bot ? avatarImage(st.avatar) : null;
  return (
    <div class={`sc-corner${right ? ' right' : ''}${c.active ? ' active' : ''}`}>
      {c.say ? <span class="say say-side" key={c.say}>{c.say}</span> : null}
      <button type="button" class="sc-av-btn" onClick={(e) => (!st && c.canBot ? onChoose(e.currentTarget as HTMLElement) : onTap())} aria-label={`${c.index + 1} 号位：${st ? name : '空位，点一下坐这里'}`}>
        <span
          data-uid={st?.userId}
          class={`sv-circle sc-av${!st ? ' empty' : ''}${c.active ? ' active' : ''}${c.mine ? ' mine' : ''}`}
          style={st ? { background: st.bot ? '#4a453d' : st.avatar ? '#fff7e6' : stone === 'black' ? '#2b2a28' : '#c9b58c' } : undefined}
        >
          {!st ? '+' : st.bot ? '机' : img ? <img class="avatar-img" src={img} alt="" draggable={false} /> : st.avatar ? <span class="sv-emoji">{st.avatar}</span> : Array.from(st.nickname)[0]}
          <Frame id={st?.frame} />
          <i class={`sc-stone ${stone}`} aria-hidden="true" />
          {c.host ? <span class="sv-badge host">主</span> : null}
          {c.auto ? <span class="sv-badge auto">托管</span> : null}
          {c.role ? <i class={`duo-role${c.role === '选' ? ' star' : c.role === '扰' ? ' fake' : ''}`}>{c.role}</i> : null}
        </span>
      </button>
      <span class="sc-info">
        {st ? (
          <b>
            {name}
            {c.mine ? <em>我</em> : null}
          </b>
        ) : (
          <b class="sc-empty">{c.canBot ? '空位' : '等人加入'}</b>
        )}
        {c.chip ? <span class={`sc-chip ${c.chip.tone}`}>{c.chip.text}</span> : null}
      </span>
      {c.canRemove ? (
        <button type="button" class="sv-remove sc-remove" aria-label={`移除 ${c.index + 1} 号位的机器人`} onClick={onRemove}>
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

function Clock({ p }: { p: SeatRowProps }) {
  return (
    <span class={`sc-clock${p.clockActive ? ' on' : ''}${p.clockLow ? ' low' : ''}`} aria-label={`${p.side}剩余局时 ${p.clock}`}>
      <i class={`sc-stone ${p.stone}`} aria-hidden="true" />
      <b class="num">{p.clock}</b>
    </span>
  );
}

/**
 * 四角布局的一排座位，贴着棋盘上边或下边。
 * 1v1 人占一角、局时占另一角（上排人在左，下排人在右）；2v2 局时在两个队友中间；人更多就排成一排、局时在中间。
 */
export function SimpleSeatRow(p: SeatRowProps) {
  const corner = (c: CornerSeat, right: boolean) => (
    <Corner key={c.index} c={c} stone={p.stone} right={right} onTap={() => p.onTap(c.index)} onRemove={() => p.onRemove(c.index)} onChoose={(el) => p.onChoose(c.index, el)} />
  );
  const n = p.seats.length;
  return (
    <div class={`sc-row${p.bottom ? ' bottom' : ' top'}${n > 2 ? ' many' : ''}`} data-guide="teams">
      {n === 1 ? (
        p.bottom ? (
          <>
            <Clock p={p} />
            {corner(p.seats[0]!, true)}
          </>
        ) : (
          <>
            {corner(p.seats[0]!, false)}
            <Clock p={p} />
          </>
        )
      ) : (
        <>
          {p.seats.slice(0, Math.ceil(n / 2)).map((c) => corner(c, false))}
          <Clock p={p} />
          {p.seats.slice(Math.ceil(n / 2)).map((c) => corner(c, true))}
        </>
      )}
    </div>
  );
}
