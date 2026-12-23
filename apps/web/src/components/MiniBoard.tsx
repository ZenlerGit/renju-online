/** 小棋盘缩略图（首页房间卡片）：15 路，只画线和棋子 */
export function MiniBoard({ stones, size = 76 }: { stones: readonly { x: number; y: number; stone: 'black' | 'white' }[]; size?: number }) {
  const n = 15;
  const pad = 0.6;
  const view = n - 1 + pad * 2;
  const lines = Array.from({ length: n }, (_, i) => i + pad);
  return (
    <svg class="mini-board" width={size} height={size} viewBox={`0 0 ${view} ${view}`} aria-hidden="true">
      <rect width={view} height={view} fill="#d9b779" />
      <g stroke="#7a5a2e" stroke-width="0.06">
        {lines.map((v) => (
          <path key={v} d={`M${pad} ${v}H${n - 1 + pad}M${v} ${pad}V${n - 1 + pad}`} />
        ))}
      </g>
      {stones.map((s) => (
        <circle key={`${s.x},${s.y}`} cx={s.x + pad} cy={s.y + pad} r={0.44} fill={s.stone === 'black' ? '#1f1d1b' : '#fbfaf6'} stroke={s.stone === 'black' ? 'none' : '#8a7a5c'} stroke-width="0.06" />
      ))}
    </svg>
  );
}
