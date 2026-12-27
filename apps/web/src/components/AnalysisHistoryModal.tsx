import { useMemo } from 'preact/hooks';
import { BOARD_SIZE, movesFromString, type Point } from '@renju/core';
import type { SavedAnalysisEntry } from '../engine/analysisHistory.ts';

function MiniBoard({ code, walls, lines = BOARD_SIZE }: { code: string; walls?: string; lines?: number }) {
  const moves = useMemo<Point[]>(() => {
    try {
      return movesFromString(code, lines);
    } catch {
      return [];
    }
  }, [code, lines]);
  const size = 76;
  const pad = 5;
  const step = (size - pad * 2) / (lines - 1);
  const at = (i: number) => pad + i * step;
  const last = moves[moves.length - 1];
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ display: 'block', flexShrink: 0, borderRadius: '6px', background: '#e8c488', boxShadow: 'inset 0 0 0 1px rgba(102, 68, 22, 0.25)' }}
      aria-hidden="true"
    >
      {Array.from({ length: lines }, (_, i) => (
        <g key={i}>
          <line x1={at(0)} y1={at(i)} x2={at(lines - 1)} y2={at(i)} stroke="rgba(78, 52, 20, 0.35)" stroke-width="0.55" />
          <line x1={at(i)} y1={at(0)} x2={at(i)} y2={at(lines - 1)} stroke="rgba(78, 52, 20, 0.35)" stroke-width="0.55" />
        </g>
      ))}
      {movesFromString(walls ?? '', lines).map((w) => (
        <circle key={`w${w.x}-${w.y}`} cx={at(w.x)} cy={at(w.y)} r={step * 0.36} fill="#fff" stroke="#d92d20" stroke-width="1.2" />
      ))}
      {moves.map((m, i) => {
        const isBlack = i % 2 === 0;
        const isLast = last && m.x === last.x && m.y === last.y;
        return (
          <g key={`${i}-${m.x}-${m.y}`}>
            <circle
              cx={at(m.x)}
              cy={at(m.y)}
              r={step * 0.44}
              fill={isBlack ? '#1d1b18' : '#fbfaf7'}
              stroke={isBlack ? 'none' : 'rgba(60, 46, 30, 0.45)'}
              stroke-width="0.5"
            />
            {isLast ? (
              <circle cx={at(m.x)} cy={at(m.y)} r={step * 0.18} fill="#e5242b" />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function AnalysisHistoryModal({
  entries,
  currentCanonId,
  onSelect,
  onDelete,
  onClose,
}: {
  entries: SavedAnalysisEntry[];
  currentCanonId: string | null;
  onSelect: (entry: SavedAnalysisEntry, isCurrentMatch: boolean) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const sorted = useMemo(() => {
    if (!currentCanonId) return entries;
    const hit = entries.find((e) => e.id === currentCanonId);
    if (!hit) return entries;
    return [hit, ...entries.filter((e) => e.id !== currentCanonId)];
  }, [entries, currentCanonId]);

  return (
    <div
      class="overlay"
      style={{ alignItems: 'center', justifyContent: 'center', padding: '16px' }}
      onClick={onClose}
    >
      <div
        class="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="我分析过的局面"
        style={{ width: 'min(420px, 100%)', maxHeight: '78vh', borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="row" style={{ alignItems: 'center', gap: '8px' }}>
          <span class="bold grow" style={{ fontSize: '16px' }}>我分析过的局面（{entries.length}）</span>
          <button type="button" class="btn btn-sm" onClick={onClose}>关闭</button>
        </div>
        {sorted.length === 0 ? (
          <div class="small muted" style={{ padding: '20px 0', textAlign: 'center' }}>
            还没有保存过整盘分析记录。完成一次整盘分析后会自动记在这里（仅存在你的设备上，最多 100 盘）。
          </div>
        ) : (
          <div class="stack" style={{ gap: '8px', overflowY: 'auto', paddingRight: '2px' }}>
            {sorted.map((entry) => {
              const matched = !!currentCanonId && entry.id === currentCanonId;
              return (
                <div
                  key={entry.id}
                  role="button"
                  tabIndex={0}
                  class="card row"
                  style={{
                    gap: '10px',
                    padding: '8px',
                    alignItems: 'center',
                    cursor: 'pointer',
                    background: matched ? 'rgba(22, 163, 74, 0.08)' : undefined,
                    border: matched ? '1.5px solid #16a34a' : undefined,
                  }}
                  onClick={() => onSelect(entry, matched)}
                >
                  <MiniBoard code={entry.code} walls={entry.walls} lines={entry.size} />
                  <div class="stack grow" style={{ gap: '3px', minWidth: 0 }}>
                    <div class="row" style={{ gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span class="bold small">{entry.rule === 'renju' ? '有禁手' : '无禁手'} · {entry.count} 手{entry.size ? ` · ${entry.size} 路` : ''}{entry.walls ? ' · 有禁点' : ''}</span>
                      {matched ? (
                        <span
                          class="tiny bold"
                          style={{
                            color: '#16a34a',
                            background: 'rgba(22, 163, 74, 0.14)',
                            padding: '1px 6px',
                            borderRadius: '999px',
                          }}
                        >
                          当前局面
                        </span>
                      ) : null}
                    </div>
                    <span class="tiny muted">{fmtTime(entry.savedAt)}</span>
                    <span class="tiny muted">{matched ? '点此直接按当前方向查看结论' : '点此载入局面并查看分析'}</span>
                  </div>
                  <button
                    type="button"
                    class="chip btn-sm"
                    style={{ minHeight: '28px', padding: '0 8px', flexShrink: 0 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(entry.id);
                    }}
                  >
                    删
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
