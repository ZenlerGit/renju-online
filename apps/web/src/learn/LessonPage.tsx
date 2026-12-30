import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { askSide, Board as Rules, FORBIDDEN_NAMES, getRule, learnPoints, type LearnStone, type LessonFile, type Point, type TheoryCard } from '@renju/core';
import { Board, BOARD_VIEW, boardAt } from '../components/Board.tsx';
import { go, up } from '../nav.ts';
import { useDoing } from '../presence.ts';
import { playStone, unlockAudio } from '../sound.ts';
import { learnProgress } from '../store/index.ts';
import { getJson, loadIndex } from './api.ts';
import { MarkLayer } from './MarkLayer.tsx';
import { answerPoint, answerRest, fiveOf, has, slidesOf, type Answer } from './slides.ts';
import { TermSheet, TermText } from './terms.tsx';
import { hush, preload, setVoiceOn, speak, voiceOn, voiceUrl } from './voice.ts';

/** 上课（/learn/c/<课>）：边念边摆棋，问到就停下等学员点。后台预览草稿时网址带 ?draft=1 */
export function LessonPage({ id }: { id: string }) {
  const [file, setFile] = useState<LessonFile | null>(null);
  const [from, setFrom] = useState(0);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState('');
  const draft = new URLSearchParams(location.search).get('draft') === '1';
  useDoing(file?.title);
  useEffect(unlockAudio, []);
  useEffect(() => {
    let alive = true;
    setFile(null);
    setError('');
    void (async () => {
      if (draft) return { lesson: await getJson<LessonFile>(`/api/manage/learn/lesson?id=${encodeURIComponent(id)}`), at: 0, after: null };
      const all = (await loadIndex()).sections.flatMap((s) => s.lessons);
      const k = all.findIndex((l) => l.id === id);
      if (k < 0) throw new Error('没有这一课');
      const saved = await learnProgress.get(id);
      return { lesson: await getJson<LessonFile>(`/learndata/${all[k]!.file}`), at: saved && !saved.done ? saved.at : 0, after: all[k + 1]?.id ?? null };
    })().then(
      ({ lesson, at, after }) => {
        if (!alive) return;
        setFrom(at);
        setNext(after);
        setFile(lesson);
      },
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [id]);
  if (!file) {
    return (
      <div class="page ln">
        <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/basics')}>‹</button></header>
        <p class="ln-empty">{error}</p>
      </div>
    );
  }
  return <Player key={id} file={file} from={from} next={next} save={!draft} />;
}

const DROP_MS = 420;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function camera(cam?: { at: string; zoom: number }): string {
  if (!cam) return 'none';
  const c = learnPoints(cam.at)[0]!;
  const shift = (v: number) => Math.min(0, Math.max(1 - cam.zoom, 0.5 - (boardAt(v) / BOARD_VIEW) * cam.zoom)) * 100;
  return `translate(${shift(c.x)}%, ${shift(c.y)}%) scale(${cam.zoom})`;
}

function Player({ file, from, next, save }: { file: LessonFile; from: number; next: string | null; save: boolean }) {
  const slides = useMemo(() => slidesOf(file.steps), [file]);
  const [n, setN] = useState(Math.min(from, slides.length - 1));
  /** 正在放学员答完以后的讲解：第 m 句 */
  const [reply, setReply] = useState<(Answer & { m: number }) | null>(null);
  const [phase, setPhase] = useState<'talk' | 'ask' | 'after' | 'end'>('talk');
  const [playing, setPlaying] = useState(true);
  /** 加 1 就把这句重放一遍 */
  const [again, setAgain] = useState(0);
  const [stones, setStones] = useState<LearnStone[]>([]);
  const [settled, setSettled] = useState(false);
  const [picked, setPicked] = useState<Point[]>([]);
  /** 数一数：每行填了几个；答完以后只看哪一行的线，-1 是全看 */
  const [filled, setFilled] = useState<number[]>([]);
  const [seeing, setSeeing] = useState(-1);
  const [ripple, setRipple] = useState<{ p: Point; ok: boolean; n: number } | null>(null);
  const [voice, setVoice] = useState(voiceOn);
  const [term, setTerm] = useState<TheoryCard | null>(null);
  const [note, setNote] = useState('');
  const misses = useRef(0);
  const live = useRef(true);
  live.current = playing;

  const main = slides[n]!;
  const slide = reply ? reply.slides[reply.m]! : main;
  const ask = main.ask;
  const url = (say: string | undefined) => (say ? voiceUrl(say, file.voice) : null);

  /** 这句放完了：往下走，或者停下来 */
  const after = () => {
    if (reply && reply.m < reply.slides.length - 1) {
      if (live.current) setReply({ ...reply, m: reply.m + 1 });
    } else if (reply) {
      // 数一数答完停下来，好一种一种对照着看
      if (reply.ok && live.current && ask?.kind !== 'count') forward();
      else setPhase('after');
    } else if (ask) setPhase('ask');
    else if (live.current) forward();
  };
  const forward = () => {
    setReply(null);
    setNote('');
    if (n + 1 < slides.length) setN(n + 1);
    else setPhase('end');
  };

  useEffect(() => {
    let alive = true;
    setPhase('talk');
    setSettled(!slide.drops.length);
    setStones(slide.base);
    preload(url((reply ? reply.slides[reply.m + 1] : slides[n + 1])?.say));
    void (async () => {
      const said = speak(slide.say, url(slide.say));
      let now = slide.base;
      for (const d of slide.drops) {
        await wait(DROP_MS);
        if (!alive) return;
        now = [...now, d];
        setStones(now);
        playStone();
      }
      setSettled(true);
      await said;
      await wait(250);
      if (alive) after();
    })();
    return () => {
      alive = false;
      hush();
    };
  }, [n, reply, again]);

  useEffect(() => {
    misses.current = 0;
    setPicked([]);
    setFilled(ask?.kind === 'count' ? ask.rows.map(() => 0) : []);
    setNote('');
  }, [n]);
  useEffect(() => {
    if (save) void learnProgress.put({ id: file.id, updatedAt: Date.now(), at: n, done: phase === 'end' }).catch(() => undefined);
  }, [n, phase === 'end']);

  const jump = (d: number) => {
    setReply(null);
    if (reply && d < 0) return setN(n);
    if (n + d >= slides.length) return setPhase('end');
    if (n + d >= 0) setN(n + d);
  };
  const toggle = () => {
    live.current = !playing;
    setPlaying(!playing);
    if (playing) hush();
    else setAgain(again + 1);
  };

  const answer = (a: Answer) => {
    if (!a.ok) misses.current++;
    setNote('');
    setPlaying(true);
    setReply({ ...a, m: 0 });
  };
  const retry = () => {
    setReply(null);
    setPicked([]);
  };

  /** 该学员点了：不用等话念完 */
  const asking = !!ask && !reply && settled;
  const pick = (p: Point) => {
    if (!asking || !ask) return;
    const start = [...main.base, ...main.drops];
    if (has(start, p)) return;
    if (ask.kind === 'all') return setPicked((a) => (has(a, p) ? a.filter((q) => q.x !== p.x || q.y !== p.y) : [...a, p]));
    if (ask.kind !== 'point') return;
    const board = new Rules();
    for (const s of start) board.place(s.x, s.y, s.stone);
    const kind = getRule(file.rule ?? 'renju').forbidden(board, p.x, p.y, askSide(ask, start));
    if (kind) return setNote(`${FORBIDDEN_NAMES[kind]}禁手，不能下`);
    const a = answerPoint(main, ask, p);
    playStone();
    setRipple({ p, ok: a.ok, n: Date.now() });
    answer(a);
  };
  const checkAll = () => {
    if (ask?.kind !== 'all') return;
    const want = learnPoints(ask.points);
    const ok = want.length === picked.length && want.every((p) => has(picked, p));
    const extra = picked.filter((p) => !has(want, p)).map((p) => `${'abcdefghijklmno'[p.x]}${15 - p.y}`).join('');
    const good = ok || misses.current >= 2;
    answer(answerRest(main, ask, ok, { ...(good ? { dots: [{ at: ask.points, tone: 'green' as const }] } : {}), ...(extra ? { crosses: extra } : {}) }));
  };

  const checkCount = () => {
    if (ask?.kind !== 'count') return;
    setSeeing(-1);
    answer(answerRest(main, ask, ask.rows.every((r, i) => r.n === filled[i]), {}));
  };

  if (phase === 'end') {
    return (
      <div class="page ln">
        <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/basics')}>‹</button><b class="grow">{file.title}</b></header>
        <div class="ln-end">
          <span class="ln-done" aria-label="学完了">✓</span>
          {file.recap?.map((r) => <p key={r}>{r}</p>)}
        </div>
        <footer class="ln-foot">
          <button type="button" class="btn" onClick={() => { setPhase('talk'); setReply(null); setN(0); }}>再来一遍</button>
          <button type="button" class="btn btn-primary grow" onClick={() => (next ? go(`/learn/c/${next}`, true) : up('/learn/basics'))}>{next ? '下一课' : '完成'}</button>
        </footer>
      </div>
    );
  }

  /** 这句要学员动手：答对以前不能往下翻 */
  const locked = !!ask && !reply?.ok;
  const hint = asking && ask?.kind === 'point' && misses.current >= 2;
  const parts = file.steps.map((_, i) => slides.filter((s) => s.step === i).length);
  const side = ask && ask.kind !== 'choose' && ask.kind !== 'count' ? askSide(ask, [...main.base, ...main.drops]) : null;
  return (
    <div class="page ln">
      <header class="ln-top">
        <button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/basics')}>‹</button>
        <div class="ln-bar" role="progressbar" aria-valuenow={n + 1} aria-valuemax={slides.length} aria-label={main.ask ? '提问' : file.steps[main.step]!.part}>
          {parts.map((size, i) => {
            const first = parts.slice(0, i).reduce((a, b) => a + b, 0);
            return <i key={i} style={{ flexGrow: size }}><span style={{ width: `${Math.min(1, Math.max(0, (n + 1 - first) / size)) * 100}%` }} /></i>;
          })}
        </div>
        <button type="button" class="ln-icon" aria-label="声音" aria-pressed={voice} onClick={() => { setVoiceOn(!voice); setVoice(!voice); }}>{voice ? '🔊' : '🔇'}</button>
      </header>
      <div class={`ln-stage${reply && !reply.ok ? ' bad' : ''}`}>
        <div class="ln-cam" style={{ transform: camera(file.steps[main.step]!.cam) }}>
          <Board stones={stones} onPick={asking ? pick : undefined} winLine={settled ? fiveOf(stones) : undefined} hideLastMark={!slide.drops.length && !reply} />
          <MarkLayer marks={{ ...(settled ? slide.marks : {}), ...(reply && ask?.kind === 'count' ? { lines: ask.rows.flatMap((r, i) => (seeing === -1 || seeing === i ? (r.lines ?? []) : [])) } : {}), ...(hint && ask?.kind === 'point' ? { dots: [{ at: ask.good, tone: 'green' as const }] } : {}) }} picked={asking ? picked : []} ripple={reply ? ripple : null} />
        </div>
      </div>
      <div class="ln-say" aria-live="polite">
        {asking && side ? <span class={`ln-turn ${side}`} aria-label={side === 'black' ? '轮到黑棋' : '轮到白棋'} /> : null}
        <p><TermText text={note || (asking && ask?.text) || slide.say} terms={file.terms} onPick={(t) => { if (playing) toggle(); setTerm(t); }} /></p>
      </div>
      {ask?.kind === 'count' && (asking || reply) ? (
        <div class="ln-count">
          {ask.rows.map((r, i) => (
            <div key={r.name} class={reply ? (filled[i] === r.n ? 'ok' : 'bad') : ''}>
              <button type="button" class="ln-count-name" disabled={!reply} aria-pressed={seeing === i} onClick={() => setSeeing(seeing === i ? -1 : i)}>{r.name}</button>
              {reply ? <span>{filled[i] === r.n ? `✓ ${r.n}` : `${filled[i]} → ${r.n}`}</span> : (
                <>
                  <button type="button" aria-label={`${r.name} 减一`} disabled={!filled[i]} onClick={() => setFilled(filled.map((v, k) => (k === i ? v - 1 : v)))}>−</button>
                  <b>{filled[i]}</b>
                  <button type="button" aria-label={`${r.name} 加一`} disabled={filled[i] === 9} onClick={() => setFilled(filled.map((v, k) => (k === i ? v + 1 : v)))}>+</button>
                </>
              )}
            </div>
          ))}
        </div>
      ) : null}
      <footer class="ln-foot">
        {asking && ask?.kind === 'choose' ? (
          <div class="ln-options">
            {ask.options.map((o) => <button key={o.text} type="button" class="btn" onClick={() => answer(answerRest(main, ask, !!o.ok, main.marks))}>{o.text}</button>)}
          </div>
        ) : phase === 'after' && reply && !reply.ok ? (
          <>
            <button type="button" class="btn btn-primary grow" onClick={retry}>再试一次</button>
            <button type="button" class="btn ln-nav" aria-label="下一句" disabled={locked} onClick={() => jump(1)}>›</button>
          </>
        ) : (
          <>
            <button type="button" class="btn ln-nav" aria-label="上一句" disabled={n === 0 && !reply} onClick={() => jump(-1)}>‹</button>
            {asking && ask?.kind === 'all' ? (
              <button type="button" class="btn btn-primary grow" disabled={!picked.length} onClick={checkAll}>选好了</button>
            ) : asking && ask?.kind === 'count' ? (
              <button type="button" class="btn btn-primary grow" onClick={checkCount}>数好了</button>
            ) : (
              <button type="button" class="btn grow" aria-label={playing ? '暂停' : '播放'} disabled={asking} onClick={toggle}>{asking ? '点棋盘' : playing ? '❚❚' : '▶'}</button>
            )}
            <button type="button" class="btn ln-nav" aria-label="下一句" disabled={locked} onClick={() => jump(1)}>›</button>
          </>
        )}
      </footer>
      {term ? <TermSheet term={term} onClose={() => setTerm(null)} /> : null}
    </div>
  );
}

