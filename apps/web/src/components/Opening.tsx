import { useEffect, useState } from 'preact/hooks';
import { toCoord, type ClientMessage, type GameView, type OpeningAction, type OpeningStep, type Point, type Stone, type Turn } from '@renju/core';

/**
 * 开局阶段的输入：在棋盘上点出要摆的子 / 打点 / 选点，再点“确定”一次发出（两人规则里一次完成的操作，多人时也由一个人一次完成）。
 * 返回给棋盘的虚影、棋盘点击处理和下方的操作面板。
 */
export function useOpeningInput(game: GameView | null, turn: Turn | null, myTurn: boolean, send: (m: ClientMessage) => void, nameOf: (id: string) => string) {
  const step = turn?.opening;
  const [staged, setStaged] = useState<Point[]>([]);
  const [count, setCount] = useState(1);
  const [swap2, setSwap2] = useState<'white' | 'more' | null>(null);
  const stepKey = `${game?.id}#${game?.moves.length}#${step?.kind}#${turn?.userId}`;
  // 换了一步就清空
  useEffect(() => {
    setStaged([]);
    setSwap2(null);
    setCount(step?.kind === 'place' && step.needCount ? step.needCount[0] : 1);
  }, [stepKey]);

  if (!game || !turn || !step) return null;
  const n = game.moves.length;
  const stoneAt = (i: number): Stone => ((n + i) % 2 === 0 ? 'black' : 'white');
  const occupied = (p: Point) => game.moves.some((m) => m.x === p.x && m.y === p.y);
  const has = (p: Point) => staged.some((q) => q.x === p.x && q.y === p.y);

  /** 这一步最多能点几个点 */
  const maxPoints = step.kind === 'place' ? step.count : step.kind === 'swap2' ? (swap2 === 'white' ? 1 : swap2 === 'more' ? 2 : 0) : step.kind === 'offer' ? Math.max(...step.counts) : step.kind === 'pick' ? 1 : 0;

  const onPick = myTurn && maxPoints > 0
    ? (p: Point) => {
        if (step.kind === 'pick') {
          if (step.offers.some((o) => o.x === p.x && o.y === p.y)) setStaged([p]);
          return;
        }
        if (occupied(p)) return;
        if (has(p)) setStaged(staged.filter((q) => q.x !== p.x || q.y !== p.y));
        else if (staged.length < maxPoints) setStaged([...staged, p]);
        else if (maxPoints === 1) setStaged([p]);
      }
    : undefined;

  const ghosts =
    step.kind === 'pick'
      ? step.offers.map((o, i) => (staged.some((q) => q.x === o.x && q.y === o.y) ? { ...o, stone: 'black' as Stone, label: '5' } : { ...o, stone: null, label: String(i + 1) }))
      : step.kind === 'offer'
        ? staged.map((p, i) => ({ ...p, stone: null, label: String(i + 1) }))
        : staged.map((p, i) => ({ ...p, stone: stoneAt(i), label: String(n + i + 1) }));

  const ready = (() => {
    switch (step.kind) {
      case 'place':
        return staged.length === step.count;
      case 'swap2':
        return swap2 === 'white' ? staged.length === 1 : swap2 === 'more' ? staged.length === 2 : false;
      case 'offer':
        return step.counts.includes(staged.length);
      case 'pick':
        return staged.length === 1;
      default:
        return false;
    }
  })();

  const submit = (action: OpeningAction) => {
    send({ t: 'opening', action });
    setStaged([]);
  };
  const confirm = () => {
    switch (step.kind) {
      case 'place':
        return submit(step.needCount ? { type: 'place', points: staged, count } : { type: 'place', points: staged });
      case 'swap2':
        return swap2 && submit({ type: 'swap2', choice: swap2, points: staged });
      case 'offer':
        return submit({ type: 'offer', points: staged });
      case 'pick':
        return submit({ type: 'pick', point: staged[0]! });
    }
  };

  const who = myTurn ? '你' : nameOf(turn.userId);
  const panel = (
    <div class="card" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <span class="small">
        <b>开局</b> · {who}：{describe(step, n, myTurn)}
      </span>
      {myTurn && step.kind === 'color' ? (
        <div class="row" style={{ gap: '8px' }}>
          <button class="btn grow" onClick={() => submit({ type: 'color', stone: 'black' })}>
            我方执黑
          </button>
          <button class="btn grow" onClick={() => submit({ type: 'color', stone: 'white' })}>
            我方执白
          </button>
        </div>
      ) : null}
      {myTurn && step.kind === 'swap2' ? (
        <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
          <button class="btn btn-sm" onClick={() => submit({ type: 'swap2', choice: 'black' })}>
            执黑
          </button>
          <button class={`btn btn-sm${swap2 === 'white' ? ' btn-primary' : ''}`} onClick={() => (setSwap2('white'), setStaged([]))}>
            执白并下第 4 手
          </button>
          <button class={`btn btn-sm${swap2 === 'more' ? ' btn-primary' : ''}`} onClick={() => (setSwap2('more'), setStaged([]))}>
            再摆一白一黑，让对方选
          </button>
        </div>
      ) : null}
      {myTurn && step.kind === 'place' && step.needCount ? (
        <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
          <span class="small muted">第 5 手打点数：</span>
          {Array.from({ length: step.needCount[1] - step.needCount[0] + 1 }, (_, i) => step.needCount![0] + i).map((v) => (
            <button key={v} class={`chip${count === v ? ' on' : ''}`} onClick={() => setCount(v)}>
              {v}
            </button>
          ))}
        </div>
      ) : null}
      {myTurn && maxPoints > 0 ? (
        <div class="row" style={{ gap: '8px' }}>
          <span class="small muted grow">{staged.length ? `已选：${staged.map((p) => toCoord(p)).join('、')}` : '点棋盘选位置，再点一次取消'}</span>
          <button class="btn" disabled={!staged.length} onClick={() => setStaged([])}>
            清空
          </button>
          <button class="btn btn-primary" disabled={!ready} onClick={confirm}>
            确定
          </button>
        </div>
      ) : null}
    </div>
  );
  return { ghosts, onPick, panel };
}

const AREA_NAMES: Record<number, string> = { 1: '天元', 3: '中心 3×3 内', 5: '中心 5×5 内', 7: '中心 7×7 内', 9: '中心 9×9 内' };

/** 这一步要做什么（给所有人看） */
function describe(step: OpeningStep, n: number, mine: boolean): string {
  switch (step.kind) {
    case 'place': {
      if (step.count === 3) {
        const canon = step.area[0] !== undefined ? '（第 1 手天元，第 2 手中心 3×3 内，第 3 手中心 5×5 内）' : '（两黑一白，任意位置）';
        return `摆出前三手${canon}${step.needCount ? '，并声明第 5 手打点数' : ''}`;
      }
      const area = step.area[0] !== undefined ? AREA_NAMES[step.area[0]] ?? '' : '';
      return `下第 ${n + 1} 手${area ? `（${area}）` : ''}${step.needCount ? `，并声明第 5 手打点数（${step.needCount[0]}～${step.needCount[1]}）` : ''}`;
    }
    case 'color':
      return mine ? '选择你方执黑还是执白（可以交换）' : '选择执黑还是执白';
    case 'swap2':
      return '三选一：执黑 / 执白并下第 4 手 / 再摆一白一黑把选择权交回';
    case 'offer':
      return step.counts.length > 1
        ? `第 5 手：在中心 9×9 内下 1 手（之后对方可交换），或在任意位置提出 ${step.counts[1]} 个互不对称的打点`
        : step.counts[0] === 1
          ? '下第 5 手'
          : `提出 ${step.counts[0]} 个互不对称的第 5 手打点`;
    case 'pick':
      return '从打点中选一个作为第 5 手，然后下第 6 手';
  }
}
