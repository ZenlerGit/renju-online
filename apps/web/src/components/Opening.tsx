import { useEffect, useState } from 'preact/hooks';
import { pickNextPoints, toCoord, type ClientMessage, type GameView, type OpeningAction, type OpeningStep, type Point, type Stone, type Turn } from '@renju/core';
import { DEFAULT_OPENING_LAYOUT, type OpeningLayoutConfig } from './room/roomLayout.ts';

/**
 * 开局阶段的输入：浮在棋盘内，不占用棋盘外的任何垂直空间。
 * - 选色阶段（「交换」/「不交换」）：居中聚拢、尺寸加大，位置和大小可在 /debug/room 调节；
 * - 其它开局阶段（摆子 / 打点 / Swap2 三选一）：停靠左下 / 右下角，可一键收起防止挡角落。
 */
export function useOpeningInput(
  game: GameView | null,
  turn: Turn | null,
  myTurn: boolean,
  send: (m: ClientMessage) => void,
  nameOf: (id: string) => string,
  layout?: OpeningLayoutConfig,
  oneTap?: boolean,
) {
  const step = turn?.opening;
  const [staged, setStaged] = useState<Point[]>([]);
  const [count, setCount] = useState(1);
  const [swap2, setSwap2] = useState<'white' | 'more' | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const stepKey = `${game?.id}#${game?.moves.length}#${step?.kind}#${turn?.userId}`;
  useEffect(() => {
    setStaged([]);
    setSwap2(null);
    setCollapsed(false);
    setCount(step?.kind === 'place' && step.needCount ? step.needCount[0] : 1);
  }, [stepKey]);

  if (!game || !turn || !step) return null;
  const n = game.moves.length;
  const stoneAt = (i: number): Stone => ((n + i) % 2 === 0 ? 'black' : 'white');
  const occupied = (p: Point) => game.moves.some((m) => m.x === p.x && m.y === p.y);
  const has = (p: Point) => staged.some((q) => q.x === p.x && q.y === p.y);
  const swapPos = layout?.swap ?? DEFAULT_OPENING_LAYOUT.swap!;

  // 只需要落/选一子且不选打点数时，直接跟着普通落子手势（单机落子直接下；默认点一下预览、再点同一格落子），不弹确定按钮
  const quickPlace = step.kind === 'place' && step.count === 1 && !step.needCount;
  const quickPick = step.kind === 'pick';
  const quickSubmit = quickPlace || quickPick;

  const submit = (action: OpeningAction) => {
    send({ t: 'opening', action });
    setStaged([]);
  };

  /** 下一颗只能下的点（边角开局、指定开局），棋盘上用绿圈标出；轮到我时才算 */
  const allowed = !myTurn || step.kind !== 'place' ? undefined : step.picks ? pickNextPoints(step.picks, staged) : step.allowed;

  const maxPoints = step.kind === 'place' ? step.count : step.kind === 'swap2' ? (swap2 === 'white' ? 1 : swap2 === 'more' ? 2 : 0) : step.kind === 'offer' ? Math.max(...step.counts) : step.kind === 'pick' ? 1 : 0;

  const onPick = myTurn && maxPoints > 0
    ? (p: Point) => {
        if (step.kind === 'pick') {
          if (!step.offers.some((o) => o.x === p.x && o.y === p.y)) return;
          if (oneTap || has(p)) submit({ type: 'pick', point: p });
          else setStaged([p]);
          return;
        }
        if (occupied(p)) return;
        if (step.kind === 'place' && step.picks && has(p)) {
          // 指定开局按顺序摆：拿掉一颗，它后面的也一起拿掉
          setStaged(staged.slice(0, staged.findIndex((q) => q.x === p.x && q.y === p.y)));
          return;
        }
        if (allowed && !allowed.some((q) => q.x === p.x && q.y === p.y)) return;
        if (quickPlace) {
          if (oneTap || has(p)) submit({ type: 'place', points: [p] });
          else setStaged([p]);
          return;
        }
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
  const hint = `${who}：${shortDescribe(step, n, myTurn)}`;
  const targetLabel = step.kind === 'place' ? `${staged.length}/${step.count}` : step.kind === 'offer' ? `${staged.length}/${step.counts.join('或')}` : step.kind === 'swap2' && swap2 ? `${staged.length}/${swap2 === 'white' ? 1 : 2}` : step.kind === 'pick' ? `${staged.length}/1` : '';
  const cornerRisk = step.kind === 'swap2' || step.kind === 'offer' || (step.kind === 'place' && step.area[0] === undefined);

  const btnsPos = layout?.openingBtns ?? DEFAULT_OPENING_LAYOUT.openingBtns!;
  const btnsStyle = {
    left: `${btnsPos.x}%`,
    top: `${btnsPos.y}%`,
    transform: `translate(-50%, -50%) scale(${btnsPos.scale})`,
  };

  // 按决定方当前实际执色计算：交换 = 换成对方颜色，不交换 = 保持当前颜色（修正塔拉山口第2/4手、索索夫第4手后执黑方点“不交换”反而被换色的 bug）
  const myColor: Stone = game.colors[turn.team];
  const swapColor: Stone = myColor === 'black' ? 'white' : 'black';
  const swapStyle = {
    left: `${swapPos.x}%`,
    top: `${swapPos.y}%`,
    transform: `translate(-50%, -50%) scale(${swapPos.scale})`,
  };

  const panel = myTurn && !quickSubmit ? (
    step.kind === 'color' ? (
      <div class="of-swap-row" style={swapStyle} role="region" aria-label="是否交换">
        <button type="button" class="of-swap-btn swap" onClick={() => submit({ type: 'color', stone: swapColor })}>
          交换
        </button>
        <button type="button" class="of-swap-btn keep" onClick={() => submit({ type: 'color', stone: myColor })}>
          不交换
        </button>
      </div>
    ) : (
      <div class={`opening-float${collapsed ? ' min' : ''}`} style={btnsStyle} role="region" aria-label="开局操作">
        {collapsed ? (
          <button type="button" class="of-pill of-toggle" onClick={() => setCollapsed(false)}>
            开局操作{targetLabel ? ` ${targetLabel}` : ''} · 展开
          </button>
        ) : (
          <>
            <div class="of-left">
              {cornerRisk ? (
                <button type="button" class="of-pill of-toggle" onClick={() => setCollapsed(true)} aria-label="收起开局操作">
                  收起
                </button>
              ) : null}
              {step.kind === 'swap2' ? (
                <div class="of-stack">
                  <button type="button" class={`of-pill of-btn${swap2 === 'white' ? ' on' : ''}`} onClick={() => (setSwap2('white'), setStaged([]))}>
                    不交换+第4手
                  </button>
                  <button type="button" class={`of-pill of-btn${swap2 === 'more' ? ' on' : ''}`} onClick={() => (setSwap2('more'), setStaged([]))}>
                    再摆2子交回
                  </button>
                </div>
              ) : null}
              {step.kind === 'place' && step.needCount ? (
                <div class="of-counts" aria-label="第 5 手打点数">
                  <span class="of-ct-lbl">打点</span>
                  {Array.from({ length: step.needCount[1] - step.needCount[0] + 1 }, (_, i) => step.needCount![0] + i).map((v) => (
                    <button key={v} type="button" class={`of-ct${count === v ? ' on' : ''}`} onClick={() => setCount(v)}>
                      {v}
                    </button>
                  ))}
                </div>
              ) : null}
              {maxPoints > 0 ? (
                <button type="button" class="of-pill of-btn" disabled={!staged.length} onClick={() => setStaged([])}>
                  清空{targetLabel ? ` ${targetLabel}` : ''}
                </button>
              ) : null}
            </div>
            <div class="of-right">
              {step.kind === 'swap2' && !swap2 ? (
                <button type="button" class="of-pill of-btn primary" onClick={() => submit({ type: 'swap2', choice: 'black' })}>
                  交换
                </button>
              ) : null}
              {maxPoints > 0 ? (
                <button type="button" class="of-pill of-btn primary" disabled={!ready} onClick={confirm}>
                  确定{step.kind === 'place' && step.needCount ? `(${count}点)` : staged.length === 1 ? `(${toCoord(staged[0]!)})` : ''}
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    )
  ) : null;

  return { ghosts, onPick, panel, hint, allowed };
}

const AREA_NAMES: Record<number, string> = { 1: '天元', 3: '3×3内', 5: '5×5内', 7: '7×7内', 9: '9×9内' };

function shortDescribe(step: OpeningStep, n: number, mine: boolean): string {
  switch (step.kind) {
    case 'place': {
      if (step.picks) return '摆前三手（绿圈的点）';
      if (step.allowed) return `下第 ${n + 1} 手（绿圈的点）`;
      if (step.count === 3) {
        const canon = step.area[0] !== undefined ? '天元/3×3/5×5' : '任意位置';
        return `摆前三手(${canon})${step.needCount ? '并选打点数' : ''}`;
      }
      const area = step.area[0] !== undefined ? AREA_NAMES[step.area[0]] ?? '' : '';
      return `下第 ${n + 1} 手${area ? `(${area})` : ''}${step.needCount ? `·选打点${step.needCount[0]}~${step.needCount[1]}` : ''}`;
    }
    case 'color':
      return mine ? '选择交换或不交换' : '考虑是否交换';
    case 'swap2':
      return '交换 / 不交换+第4手 / 再摆2子';
    case 'offer':
      return step.counts.length > 1
        ? `9×9内下1手 或 打${step.counts[1]}点`
        : step.counts[0] === 1
          ? '下第 5 手'
          : `打 ${step.counts[0]} 个点`;
    case 'pick':
      return '选一个第 5 手打点';
  }
}
