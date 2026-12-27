import { useEffect, useState } from 'preact/hooks';
import type { CustomPuzzle, Point, PuzzleAnswer, PuzzleBadges, PuzzleVerdict, TreeNode } from '@renju/core';
import { authHeaders, ensureAccount, getAvatar, getNickname, syncProfile } from '../identity.ts';
import type { VcfQuery } from './findVcf.worker.ts';

/** 自己出题的接口，和记在本机的「点过赞」「做过」 */

export class PuzzleError extends Error {
  /** 查重没过时：广场上那道一样的题 */
  readonly sameId?: string;
  /** 提示里大字下面的小字 */
  readonly hint?: string;
  constructor(message: string, more: { sameId?: string; hint?: string } = {}) {
    super(message);
    this.sameId = more.sameId;
    this.hint = more.hint;
  }
}

async function call<T>(path: string, data?: unknown): Promise<T> {
  await ensureAccount();
  let r: Response;
  try {
    r = await fetch(path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { ...authHeaders(), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new PuzzleError('网络不太好，稍后再试');
  }
  const body = (await r.json().catch(() => ({}))) as T & { error?: string; sameId?: string };
  if (!r.ok) throw new PuzzleError(body.error ?? '出错了，稍后再试', { sameId: body.sameId });
  return body;
}

export type SentAnswer = PuzzleAnswer & { puzzle: CustomPuzzle };

export const listPuzzles = (query: Record<string, string>) => call<{ puzzles: CustomPuzzle[]; more: boolean }>(`/api/puzzles?${new URLSearchParams(query)}`);
export const getPuzzle = (id: string) => call<{ puzzle: CustomPuzzle; answers: PuzzleAnswer[] }>(`/api/puzzles/${id}`);
export const getAnswer = (id: string) => call<{ puzzle: CustomPuzzle; answer: PuzzleAnswer }>(`/api/puzzles/answers/${id}`);
export const listAnswers = (id: string, verdict: PuzzleVerdict, offset: number) =>
  call<{ counts: { pending: number; ok: number; partial: number; mixed: number; wrong: number }; answers: PuzzleAnswer[]; more: boolean }>(`/api/puzzles/${id}/answers?${new URLSearchParams({ verdict, offset: String(offset) })}`);
export const myPuzzles = () => call<{ puzzles: CustomPuzzle[] }>('/api/me/puzzles');
export const sentAnswers = () => call<{ answers: SentAnswer[] }>('/api/me/puzzle-answers');
/** 出题人删掉自己的题，收到的答案一起删 */
export const deletePuzzle = (id: string) => call(`/api/puzzles/${id}/delete`, {});
export const reviewAnswer = (id: number, verdict: 'ok' | 'wrong', line: string) => call(`/api/puzzles/answers/${id}/review`, { verdict, line });
/** VCT：批改后的树（带标记），结果由服务端按标记定 */
export const reviewTree = (id: number, tree: TreeNode[]) => call(`/api/puzzles/answers/${id}/review`, { tree });
/** VCT：出题人点开之前改答案 */
export const editAnswer = (id: number, tree: TreeNode[]) => call(`/api/puzzles/answers/${id}/edit`, { tree });

/** 出题和作答前先把名字、头像同步到账号，别人看到的是现在的名字 */
/** 最多找多久 */
const VCF_MS = 20_000;

/** 发布 VCF 题前在后台线程找一条杀法，服务端照着回放确认；找不到就不能发 */
function findVcf(p: VcfQuery): Promise<Point[]> {
  const worker = new Worker(new URL('./findVcf.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Point[]>((ok, fail) => {
    const timer = setTimeout(() => fail(new PuzzleError('没找到 VCF', { hint: `算了 ${VCF_MS / 1000} 秒还没找到杀法，不能当 VCF 题发布` })), VCF_MS);
    worker.onmessage = (e: MessageEvent<Point[] | null>) => {
      clearTimeout(timer);
      if (e.data) ok(e.data);
      else fail(new PuzzleError('没找到 VCF', { hint: `${p.side === 'black' ? '黑' : '白'}先没有连续冲四的杀法` }));
    };
    worker.onerror = () => {
      clearTimeout(timer);
      fail(new PuzzleError('校验没跑起来，刷新再试'));
    };
    worker.postMessage(p);
  }).finally(() => worker.terminate());
}

export async function publishPuzzle(p: VcfQuery & { kind: string; title: string; note: string }): Promise<{ id: string }> {
  const proof = p.kind === 'vcf' ? await findVcf(p) : undefined;
  await ensureAccount();
  await syncProfile(getNickname() || undefined, getAvatar());
  return call('/api/puzzles', { ...p, proof });
}
/** VCF 交一串坐标，VCT 交答案树 */
export async function sendAnswer(id: string, answer: { moves: string } | { tree: TreeNode[] }): Promise<{ id: number }> {
  await ensureAccount();
  await syncProfile(getNickname() || undefined, getAvatar());
  return call(`/api/puzzles/${id}/answers`, answer);
}

// ---------- 红点 ----------

let badges: PuzzleBadges = { toReview: 0, newResults: 0 };
const watchers = new Set<(b: PuzzleBadges) => void>();

function setBadges(b: PuzzleBadges): void {
  badges = b;
  for (const f of watchers) f(b);
}

/** 拉一次「待我批改」「新批回」两个数 */
export async function loadBadges(): Promise<void> {
  try {
    setBadges(await call<PuzzleBadges>('/api/me/puzzle-badges'));
  } catch {
    /* 拉不到就不亮 */
  }
}

export async function markSeen(id: number): Promise<void> {
  setBadges(await call<PuzzleBadges>(`/api/puzzles/answers/${id}/seen`, {}));
}

export function useBadges(): PuzzleBadges {
  const [b, set] = useState(badges);
  useEffect(() => {
    set(badges);
    watchers.add(set);
    return () => void watchers.delete(set);
  }, []);
  return b;
}

// ---------- 记在本机的 ----------

const KEY = 'renju.customPuzzles';
interface Local {
  /** 点过赞的题号 */
  liked: string[];
  /** 交过答案的题号 → 批改结果（空是待批改） */
  done: Record<string, PuzzleVerdict>;
  /** VCT 摆到一半的答案：题号 → 树；from 是从哪份答案接着改的 */
  drafts: Record<string, { from: string; tree: TreeNode[] }>;
}

export function getLocal(): Local {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Local>;
    return { liked: v.liked ?? [], done: v.done ?? {}, drafts: v.drafts ?? {} };
  } catch {
    return { liked: [], done: {}, drafts: {} };
  }
}

function saveLocal(v: Local): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* 隐私模式忽略 */
  }
}

export function rememberDone(id: string, verdict: PuzzleVerdict): void {
  const v = getLocal();
  if (v.done[id] !== verdict) saveLocal({ ...v, done: { ...v.done, [id]: verdict } });
}

/** 摆一手存一次；tree 为 null 是交了或不要了 */
export function saveDraft(id: string, from: string, tree: TreeNode[] | null): void {
  const v = getLocal();
  const { [id]: _, ...drafts } = v.drafts;
  saveLocal({ ...v, drafts: tree ? { ...drafts, [id]: { from, tree } } : drafts });
}

/** 点赞；返回最新的赞数 */
export async function likePuzzle(id: string): Promise<number> {
  const { likes } = await call<{ likes: number }>(`/api/puzzles/${id}/like`, {});
  const v = getLocal();
  saveLocal({ ...v, liked: [...new Set([...v.liked, id])] });
  return likes;
}
