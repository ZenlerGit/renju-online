import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { countGrades, gradeOf, hardestFour, lookupOpeningBook, pointText, ranksText, toCoord, type BookHit, type BookPoint, type OpeningBook, type OpeningGrade, type OpeningLabel, type RuleId, type Stone } from '@renju/core';
import { useSite } from '../site.ts';
import { inkOn } from './Board.tsx';
import { loadOpeningBook, loadOpeningBookImages } from '../openingBook.ts';
import { DEFAULT_OPENING_LAYOUT, type OpeningLayoutConfig } from './room/roomLayout.ts';

/** 开局名下面那行小字：标准开局写“直指 · D4”，别的写“自定义开局” */
function subtitle(label: OpeningLabel): string {
  const m = /^(direct|indirect)-(\d+)$/.exec(label.id);
  if (label.kind === 'standard' && m) return `${m[1] === 'direct' ? '直指' : '斜指'} · ${m[1] === 'direct' ? 'D' : 'I'}${m[2]}`;
  return label.kind === 'standard' ? '标准开局' : '自定义开局';
}

/** 前几手在开局知识库里的位置：只有有禁手、标准开局、后台开着「显示知识库」时才查（第一次查时下载知识库） */
function useBookHit(label: OpeningLabel | null, moves: readonly { x: number; y: number; stone: Stone }[] | undefined, rule: RuleId | undefined): { hit: BookHit | null; source: string } {
  const on = !!label && label.kind === 'standard' && !!label.book && rule === 'renju' && !!moves && moves.length >= 3;
  const [book, setBook] = useState<OpeningBook | null>(null);
  useEffect(() => {
    if (on && !book) void loadOpeningBook().then(setBook);
  }, [on]);
  const key = moves ? moves.slice(0, 5).map((m) => `${m.x},${m.y}`).join(';') : '';
  const hit = useMemo(() => (on && book && moves ? lookupOpeningBook(book, moves.slice(0, 5)) : null), [on, book, key]);
  return { hit, source: book?.source ?? '' };
}

/** 标准开局编号：direct-3 → 3D，indirect-7 → 7I（对照漱星阁开局指南） */
function openingCode(label: OpeningLabel): string {
  const m = /^(direct|indirect)-(\d+)$/.exec(label.id);
  if (!m) return '';
  return `${m[2]}${m[1] === 'direct' ? 'D' : 'I'}`;
}

/**
 * 小角标文案：三段式（无编号、无坐标），例如“疏星 · 疏遇 · 4打黑败”
 * 大字弹出仍保持极简：第 3 手 3D(疏星)、第 4 手 疏遇(H6)、第 5 手 6打黑败
 */
function badgeText(
  grades: readonly OpeningGrade[],
  label: OpeningLabel,
  hit: BookHit | null,
  moves?: readonly { x: number; y: number; stone: Stone }[],
  template?: string,
): string {
  const opening = label.name;
  const code = openingCode(label);
  const rawVariant = hit?.variant?.name ?? '';
  const variant = rawVariant ? (label.variantNames?.[rawVariant] || rawVariant) : '';
  const point = hit?.point ? `${hit.point.rank}${hit.point.prime ? '′' : ''}打${gradeOf(hit.point, grades).name}` : '';
  const coord = moves && moves.length >= 4 && moves[3] ? toCoord(moves[3]) : '';
  if (template && template.trim()) {
    const raw = template
      .replaceAll('{code}', code)
      .replaceAll('{opening}', opening)
      .replaceAll('{variant}', variant)
      .replaceAll('{point}', point)
      .replaceAll('{coord}', coord);
    const cleaned = raw
      .split('·')
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' · ');
    if (cleaned) return cleaned;
  }
  const parts = [opening, variant, point].filter(Boolean);
  return parts.length ? parts.join(' · ') : opening;
}

/** 弹出大字与角标保持一致的极简格式，背景框只包住文字 */
function splashContent(
  grades: readonly OpeningGrade[],
  label: OpeningLabel | null,
  hit: BookHit | null,
  moveCount: number,
  debugShowSplash: boolean,
  moves?: readonly { x: number; y: number; stone: Stone }[],
): { key: string; name: string; sub: string; extra: string | null } | null {
  if (!label) return null;
  const code = openingCode(label);
  const opening3 = code ? `${code}(${label.name})` : label.name;
  const rawVariant = hit?.variant?.name ?? '';
  const variant = rawVariant ? (label.variantNames?.[rawVariant] || rawVariant) : '';
  const coord4 = moves && moves.length >= 4 && moves[3] ? toCoord(moves[3]) : '';
  if (debugShowSplash && moveCount < 4) {
    return {
      key: `${label.id}:3`,
      name: opening3,
      sub: '',
      extra: null,
    };
  }
  if (moveCount === 5) {
    if (!hit?.point) return null;
    const p = hit.point;
    return {
      key: `${label.id}:5:${p.rank}:${p.prime ? 'p' : 'b'}`,
      name: `${p.rank}${p.prime ? '′' : ''}打${gradeOf(p, grades).name}`,
      sub: '',
      extra: null,
    };
  }
  if (moveCount === 4) {
    if (!variant) {
      if (label.pattern.length <= 3) return null;
      return {
        key: `${label.id}:3`,
        name: opening3,
        sub: '',
        extra: null,
      };
    }
    const text = coord4 ? `${variant}(${coord4})` : variant;
    return {
      key: `${label.id}:4:${variant}`,
      name: text,
      sub: '',
      extra: null,
    };
  }
  return {
    key: `${label.id}:3`,
    name: opening3,
    sub: '',
    extra: null,
  };
}

/** 每种结论几个，一种一个色块 */
function GradeCounts({ points, grades }: { points: readonly BookPoint[]; grades: readonly OpeningGrade[] }) {
  return (
    <span class="ob-counts">
      {countGrades(points, grades).map(({ grade, n }) => <i key={grade.key} style={{ background: grade.color, color: inkOn(grade.color) }}>{grade.name} {n}</i>)}
    </span>
  );
}

/** 介绍下面的知识块：对黑最不利的白 4 和每种结论的个数；下到第 4 手是哪个变例和它的打点；第 5 手是第几打 */
function BookInfo({ hit, moveCount, grades, source, names }: { hit: BookHit; moveCount: number; grades: readonly OpeningGrade[]; source: string; names?: Record<string, string> }) {
  const { opening, variant, point } = hit;
  const nameOf = (v: { name: string }) => names?.[v.name] || v.name;
  const all = opening.variants.flatMap((v) => v.points);
  const hardest = hardestFour(opening, grades);
  return (
    <div class="opening-book">
      <span class="tiny muted">{source} · 有禁手</span>
      {variant ? (
        <>
          <p class="opening-book-line">
            <b>白 4 变例：{nameOf(variant)}</b>{variant.page ? `（原书第 ${variant.page} 页）` : ''}
          </p>
          <p class="opening-book-line">{ranksText(variant.points, grades)}</p>
          <div class="opening-book-dots" aria-label="打点总览">
            {variant.points.map((p) => {
              const g = gradeOf(p, grades);
              return (
                <span key={`${p.x},${p.y}`} class={`ob-dot${p === point ? ' on' : ''}`} style={{ background: g.color, color: inkOn(g.color) }} title={`${pointText(p, grades)}${p.prime ? '（补充打点）' : ''}`}>
                  {p.rank}
                  {p.prime ? '′' : ''}
                  {p.uncertain ? <i>?</i> : null}
                </span>
              );
            })}
          </div>
          <GradeCounts points={variant.points} grades={grades} />
          {moveCount >= 5 ? <p class="opening-book-line"><b>第 5 手：{point ? pointText(point, grades) : '不在书里的打点'}</b></p> : null}
        </>
      ) : moveCount >= 4 ? (
        <p class="opening-book-line">白 4 不在书里。</p>
      ) : (
        <>
          {hardest ? <p class="opening-book-line">白 4 对黑最不利的是<b>{nameOf(hardest)}</b>：{ranksText(hardest.points, grades)}</p> : null}
          <p class="opening-book-line">白 4 共 {opening.variants.length} 种，{all.length} 个打点</p>
          <GradeCounts points={all} grades={grades} />
          <ul class="opening-book-vars">
            {opening.variants.map((v) => <li key={v.name}><b>{nameOf(v)}</b> · {ranksText(v.points, grades)}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * 开局名：正常对局开出某个开局时，在棋盘下半部分中间弹出大图，停一会儿，再一边缩小一边飞到左下角角标
 * （和水印同一行）；若第 4 手变例、第 5 手打点在知识库里有匹配，也在同一位置短暂弹出。
 * 复盘等非正常对局不传 animate，只显示角标。位置/大小都可在 /debug/room 调。点角标看介绍。
 */
export function OpeningBadge({
  label,
  moves,
  rule,
  animate = false,
  layout,
  debugMode,
  debugShowSplash = false,
}: {
  label: OpeningLabel | null;
  /** 当前棋盘上的棋（按手序）：有禁手时按它查开局知识库 */
  moves?: readonly { x: number; y: number; stone: Stone }[];
  rule?: RuleId;
  animate?: boolean;
  layout?: OpeningLayoutConfig;
  debugMode?: boolean;
  debugShowSplash?: boolean;
}) {
  const grades = useSite().openingGrades;
  const { hit, source } = useBookHit(label, moves, rule);
  const moveCount = moves?.length ?? 0;
  const activeSplash = splashContent(grades, label, hit, moveCount, debugShowSplash, moves);
  const splashKey = activeSplash?.key ?? '';
  const [splash, setSplash] = useState(false);
  const [details, setDetails] = useState(false);
  const badge = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const cfg = layout ?? DEFAULT_OPENING_LAYOUT;

  useEffect(() => {
    if (debugMode) {
      setSplash(debugShowSplash && !!activeSplash);
      return;
    }
    if (!splashKey || !animate) {
      setSplash(false);
      return;
    }
    setSplash(true);
    const timer = window.setTimeout(() => setSplash(false), 2300);
    return () => window.clearTimeout(timer);
  }, [splashKey, animate, debugMode, debugShowSplash]);

  // 算出大字飞到角标的位移和缩放，交给 CSS 动画
  useLayoutEffect(() => {
    if (debugMode) return;
    const b = badge.current,
      c = card.current;
    if (!splash || !b || !c) return;
    const br = b.getBoundingClientRect(),
      cr = c.getBoundingClientRect();
    c.style.setProperty('--dx', `${br.left + br.width / 2 - (cr.left + cr.width / 2)}px`);
    c.style.setProperty('--dy', `${br.top + br.height / 2 - (cr.top + cr.height / 2)}px`);
    c.style.setProperty('--s', String(Math.max(0.15, br.width / Math.max(1, cr.width))));
    c.classList.remove('go');
    // 强制重排以让第 4、5 手复用元素时动画重新开始
    void c.offsetWidth;
    c.classList.add('go');
  }, [splash, splashKey, debugMode]);

  if (!label) return null;

  const badgeStyle = {
    left: `${cfg.badge.x}%`,
    top: `${cfg.badge.y}%`,
    bottom: 'auto',
    // 角标按左边缘定位（和水印同一行靠左），纵向居中；字号/内边距可在 /debug/room 自定义
    transform: `translate(0, -50%) scale(${cfg.badge.scale})`,
    transformOrigin: 'left center',
    fontSize: cfg.badgeFont ? `${cfg.badgeFont}px` : undefined,
    padding: cfg.badgePadY !== undefined || cfg.badgePadX !== undefined
      ? `${cfg.badgePadY ?? 2}px ${cfg.badgePadX ?? 7}px`
      : undefined,
  };
  const splashStyle = {
    left: `${cfg.splash.x}%`,
    top: `${cfg.splash.y}%`,
    transform: `translate(-50%, -50%) scale(${cfg.splash.scale})`,
    ...(debugMode && debugShowSplash ? { opacity: 1, animation: 'none' } : null),
  };
  const bText = badgeText(grades, label, hit, moves, cfg.badgeFormat);

  const [imgMap, setImgMap] = useState<Record<string, string> | null>(null);
  const [imgFailed, setImgFailed] = useState('');
  useEffect(() => {
    if (details && hit?.variant && !imgMap) {
      void loadOpeningBookImages().then(setImgMap);
    }
  }, [details, hit?.variant?.name]);
  const bookCode = hit?.opening?.code ?? '';
  const bookImgFile = bookCode && hit?.variant ? imgMap?.[`${bookCode}:${hit.variant.name}`] ?? '' : '';
  const bookImgSrc = bookImgFile && imgFailed !== bookImgFile ? `/opening-book/imgs/${bookImgFile}` : '';

  return (
    <>
      <button
        ref={badge}
        type="button"
        class={`opening-badge${splash && !debugMode ? ' waiting' : ''}`}
        style={badgeStyle}
        onClick={() => setDetails(true)}
        aria-label={`${bText}，查看开局介绍`}
      >
        {bText} <span aria-hidden="true">ⓘ</span>
      </button>
      {splash && activeSplash ? (
        <div key={activeSplash.key} ref={card} class="opening-splash" style={splashStyle} aria-hidden="true">
          <span class="opening-splash-name">{activeSplash.name}</span>
          <span class="opening-splash-sub">{activeSplash.sub}</span>
          {activeSplash.extra ? <span class="opening-splash-sub">{activeSplash.extra}</span> : null}
        </div>
      ) : null}
      {details ? (
        <div class="opening-modal-backdrop" onClick={() => setDetails(false)} role="presentation">
          <section class="opening-modal" role="dialog" aria-modal="true" aria-label={`${label.name}开局介绍`} onClick={(e) => e.stopPropagation()}>
            <button class="opening-modal-close" aria-label="关闭" onClick={() => setDetails(false)}>×</button>
            <span class="tiny muted">{subtitle(label)}</span>
            <h2>{openingCode(label) ? `${openingCode(label)}(${label.name})` : label.name}</h2>
            {bookImgSrc ? (
              <img
                src={bookImgSrc}
                alt={`${label.name} · ${hit?.variant?.name ?? ''} 原书图`}
                style={{ display: 'block', margin: '8px auto 10px', maxWidth: '100%', maxHeight: '240px', borderRadius: '6px', background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.12)' }}
                onError={() => setImgFailed(bookImgFile)}
              />
            ) : (
              <OpeningMiniDiagram pattern={label.pattern} />
            )}
            <p>{label.intro || '暂无开局介绍。'}</p>
            {hit && moves ? <BookInfo hit={hit} moveCount={moves.length} grades={grades} source={source} names={label.variantNames} /> : null}
          </section>
        </div>
      ) : null}
    </>
  );
}

/** 弹窗内的开局棋形示意图（根据开局棋形直接绘制，无需外部图片） */
function OpeningMiniDiagram({ pattern }: { pattern: OpeningLabel['pattern'] }) {
  const r = Math.max(2, ...pattern.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
  const n = r * 2 + 1;
  const size = 112;
  const cell = size / (n - 1 + 1.2);
  const pad = cell * 0.6;
  const at = (v: number) => pad + (v + r) * cell;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} style={{ display: 'block', margin: '8px auto 10px', background: '#e8c98f', borderRadius: '8px', boxShadow: 'inset 0 0 0 1px rgba(91,65,31,0.28)' }} aria-label="开局示意图">
      {Array.from({ length: n }, (_, i) => {
        const p = pad + i * cell;
        return (
          <g key={i} stroke="#7a5428" stroke-width="0.9" opacity="0.75">
            <line x1={pad} y1={p} x2={size - pad} y2={p} />
            <line x1={p} y1={pad} x2={p} y2={size - pad} />
          </g>
        );
      })}
      <circle cx={at(0)} cy={at(0)} r="2" fill="#7a5428" />
      {pattern.map(([x, y, stone], i) => {
        const dark = stone === 'black';
        return (
          <g key={`${i}-${x}-${y}`}>
            <circle cx={at(x)} cy={at(y)} r={cell * 0.43} fill={dark ? '#1e242b' : '#fbfaf7'} stroke={dark ? '#0f1419' : '#6c6356'} stroke-width="0.8" />
            <text x={at(x)} y={at(y) + cell * 0.14} text-anchor="middle" font-size={cell * 0.46} font-weight="800" fill={dark ? '#fff' : '#1e242b'}>
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
