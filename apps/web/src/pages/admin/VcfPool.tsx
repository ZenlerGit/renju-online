import { useEffect, useMemo, useState } from 'preact/hooks';
import { type CustomPuzzle } from '@renju/core';
import { BoardThumb } from '../../components/BoardThumb.tsx';
import { puzzleStones } from '../../custom/parts.tsx';
import { call, fmtTime, Select } from './shared.tsx';
import { preview } from './Phrases.tsx';

/** VCF 残局题库管理 */

// ---------- 残局题库 ----------

export type VcfKind = 'black_five' | 'white_five' | 'white_forbidden';

export const VCF_KIND_LABEL: Record<VcfKind, string> = {
  black_five: '黑先VCF',
  white_five: '白先VCF',
  white_forbidden: '白先抓禁',
};

export interface VcfBucket {
  key: string;
  source: string;
  kind: VcfKind;
  ply: number;
  count: number;
  level: number;
  challengePct: number;
  defaultLevel: number;
  challenge: number;
  practice: number;
}

export interface VcfPoolResponse {
  buckets: VcfBucket[];
  levelLabels: Record<string, string>;
  challengeMaxLevel?: number;
  baseSource?: string;
  uploadCount?: number;
  levelDefs?: VcfLevelDef[];
  maxLevel?: number;
  manifest: { levels: Record<string, { challenge: number; practice: number }>; challengeCount: number; practiceCount: number };
  baseDropped: { id: string; reason: string }[];
  pkCountOptions: number[];
}

export interface VcfLevelDef {
  level: number;
  label: string;
  displayName?: string;
  blackFivePlies: number[];
  whiteFivePlies: number[];
  whiteForbiddenPlies: number[];
  isCatchAll?: boolean;
  answerQuota: number;
  answerEarnEvery: number;
}

export const DEFAULT_VCF_DISPLAY_NAMES: Record<number, string> = {
  1: '初出茅庐',
  2: '渐入佳境',
  3: '连珠成线',
  4: '一气呵成',
  5: '长驱直入',
  6: '势如破竹',
  7: '游刃有余',
  8: '运筹帷幄',
  9: '步步为营',
  10: '炉火纯青',
  11: '登峰造极',
  12: '出神入化',
};

export type BucketEdit = Record<string, { level: number; challengePct: number }>;

export function parsePlyText(text: string): number[] {
  const nums = text
    .split(/[\s,，、]+/)
    .map((s) => Math.round(Number(s.trim())))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 99);
  return [...new Set(nums)].sort((a, b) => a - b);
}

export function buildFallbackLevelDefs(labels: Record<string, string>): VcfLevelDef[] {
  const out: VcfLevelDef[] = [];
  for (let l = 1; l <= 11; l++) {
    out.push({
      level: l,
      label: labels[String(l)] ?? `${l} 级`,
      displayName: DEFAULT_VCF_DISPLAY_NAMES[l] ?? `第${l}级`,
      blackFivePlies: [2 * l + 1],
      whiteFivePlies: [2 * l + 1],
      whiteForbiddenPlies: [2 * l - 1],
      answerQuota: l <= 3 ? 5 : l <= 6 ? 3 : 2,
      answerEarnEvery: 3,
    });
  }
  out.push({
    level: 12,
    label: labels['12'] ?? '25手以上合集',
    displayName: DEFAULT_VCF_DISPLAY_NAMES[12]!,
    blackFivePlies: [],
    whiteFivePlies: [],
    whiteForbiddenPlies: [],
    isCatchAll: true,
    answerQuota: 0,
    answerEarnEvery: 0,
  });
  return out;
}

/** 拆成小块发，单次请求不超过服务器的大小限制 */
export const UPLOAD_CHUNK = 150;

export interface UploadCheck {
  id: string;
  status: 'ok' | 'dup' | 'bad';
  reason?: string;
  key?: string;
  source?: string;
  kind?: VcfKind;
  ply?: number;
  bucket?: string;
  defaultLevel?: number;
}

export interface UploadState {
  fileName: string;
  items: Record<string, unknown>[];
  results: UploadCheck[];
  /** 组 → 是否加入、等级 */
  pick: Record<string, { on: boolean; level: number }>;
}

/** 只留判题要用的字段，文件里其他统计不发给服务器 */
export function compactEntry(raw: unknown): Record<string, unknown> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { id: r.id ?? r.rawId, solved: r.solved, side: r.side, black: r.black, white: r.white, line: r.line, source: r.source };
}

export function VcfPoolManager({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [stats, setStats] = useState<VcfPoolResponse | null>(null);
  const [edit, setEdit] = useState<BucketEdit>({});
  const [levelDefs, setLevelDefs] = useState<VcfLevelDef[]>([]);
  const [challengeMaxLevel, setChallengeMaxLevel] = useState<number>(6);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const [openSources, setOpenSources] = useState<Set<string>>(() => new Set());
  const [openKinds, setOpenKinds] = useState<Set<string>>(() => new Set());
  const [pkCounts, setPkCounts] = useState<number[]>([3, 5, 10]);
  const [pkInput, setPkInput] = useState('');
  const [busy, setBusy] = useState<'save' | 'shuffle' | 'levels' | 'pk' | 'check' | 'add' | 'clear' | null>(null);
  const [progress, setProgress] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [uploadErr, setUploadErr] = useState('');
  const [showDropped, setShowDropped] = useState(false);

  const take = (data: VcfPoolResponse) => {
    setStats(data);
    setEdit(Object.fromEntries(data.buckets.map((b) => [b.key, { level: b.level, challengePct: b.challengePct }])));
    const defs = Array.isArray(data.levelDefs) && data.levelDefs.length > 0 ? data.levelDefs : buildFallbackLevelDefs(data.levelLabels);
    setLevelDefs(defs.map((d) => ({ ...d, blackFivePlies: [...d.blackFivePlies], whiteFivePlies: [...d.whiteFivePlies], whiteForbiddenPlies: [...d.whiteForbiddenPlies] })));
    setChallengeMaxLevel(Math.max(1, Math.min(defs.length, data.challengeMaxLevel ?? 6)));
    if (Array.isArray(data.pkCountOptions) && data.pkCountOptions.length > 0) setPkCounts(data.pkCountOptions);
  };

  const load = async () => {
    setErrMsg('');
    const r = await call<VcfPoolResponse>('GET', '/api/manage/vcf');
    if (r.status === 401) return onOut();
    if (!r.ok) {
      const msg = r.data.error ?? '读取题库失败';
      setErrMsg(msg);
      return onError(msg);
    }
    take(r.data);
  };

  useEffect(() => {
    void load();
  }, []);

  /** 按当前编辑算每级练习 / 挑战题数（和服务端同一算法） */
  const preview = useMemo(() => {
    const out: Record<number, { practice: number; challenge: number }> = {};
    for (const d of levelDefs) out[d.level] = { practice: 0, challenge: 0 };
    const maxCh = challengeMaxLevel;
    for (const b of stats?.buckets ?? []) {
      const e = edit[b.key] ?? b;
      if (e.level < 1) continue;
      const slot = out[e.level];
      if (!slot) continue;
      const c = e.level > maxCh ? 0 : Math.round((b.count * e.challengePct) / 100);
      slot.challenge += c;
      slot.practice += b.count - c;
    }
    return out;
  }, [stats, edit, levelDefs, challengeMaxLevel]);

  const savedDefs = stats?.levelDefs ?? (stats ? buildFallbackLevelDefs(stats.levelLabels) : []);
  const levelsDirty = !!stats && JSON.stringify(levelDefs) !== JSON.stringify(savedDefs);
  const bucketsDirty = !!stats && stats.buckets.some((b) => edit[b.key]?.level !== b.level || edit[b.key]?.challengePct !== b.challengePct);
  const maxChDirty = !!stats && challengeMaxLevel !== (stats.challengeMaxLevel ?? 6);
  const dirty = bucketsDirty || levelsDirty || maxChDirty;

  const setBucket = (key: string, patch: Partial<{ level: number; challengePct: number }>) =>
    setEdit((prev) => ({ ...prev, [key]: { ...prev[key]!, ...patch } }));

  const patchLevelDef = (idx: number, patch: Partial<VcfLevelDef>) =>
    setLevelDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));

  const renumberDefs = (list: VcfLevelDef[]): VcfLevelDef[] =>
    list.map((d, i) => {
      const isLast = i === list.length - 1;
      return {
        ...d,
        level: i + 1,
        isCatchAll: isLast ? true : undefined,
        blackFivePlies: isLast ? [] : d.blackFivePlies,
        whiteFivePlies: isLast ? [] : d.whiteFivePlies,
        whiteForbiddenPlies: isLast ? [] : d.whiteForbiddenPlies,
      };
    });

  const insertLevelBefore = (idx: number) => {
    if (levelDefs.length >= 99) return;
    const nextNum = idx + 1;
    const fivePly = 2 * nextNum + 1;
    const forbidPly = Math.max(1, 2 * nextNum - 1);
    const isBeforeCatchAll = idx === levelDefs.length - 1;
    const fresh: VcfLevelDef = {
      level: nextNum,
      label: isBeforeCatchAll ? `连五 ${fivePly} 手 · 抓禁 ${forbidPly} 手` : `新等级 ${nextNum}`,
      displayName: DEFAULT_VCF_DISPLAY_NAMES[nextNum] ?? `第${nextNum}级`,
      blackFivePlies: isBeforeCatchAll ? [fivePly] : [],
      whiteFivePlies: isBeforeCatchAll ? [fivePly] : [],
      whiteForbiddenPlies: isBeforeCatchAll ? [forbidPly] : [],
      answerQuota: 2,
      answerEarnEvery: 3,
    };
    const next = [...levelDefs.slice(0, idx), fresh, ...levelDefs.slice(idx)];
    setLevelDefs(renumberDefs(next));
  };

  const removeLevelAt = (idx: number) => {
    if (levelDefs.length <= 2 || idx === levelDefs.length - 1) return;
    const next = levelDefs.filter((_, i) => i !== idx);
    setLevelDefs(renumberDefs(next));
  };

  const submit = async (reshuffle: boolean, rematchLevels = false) => {
    if (busy || !stats) return;
    setBusy(reshuffle ? 'shuffle' : rematchLevels ? 'levels' : 'save');
    const r = await call<VcfPoolResponse>('POST', '/api/manage/vcf/apply', {
      buckets: edit,
      reshuffle,
      challengeMaxLevel: Math.max(1, Math.min(levelDefs.length, challengeMaxLevel)),
      ...(levelsDirty || rematchLevels ? { levelDefs, rematchLevels: rematchLevels || levelsDirty } : {}),
    });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '保存失败');
    take(r.data);
    const tip = rematchLevels || levelsDirty ? '已保存等级并重新匹配所有分组' : reshuffle ? '已重新随机分配' : '已保存';
    onOk(`${tip}：练习 ${r.data.manifest.practiceCount} 题，挑战 ${r.data.manifest.challengeCount} 题，玩家刷新后生效`);
  };

  const clearUploads = async (target: { source?: string; bucketKey?: string }, label: string) => {
    if (busy || !stats) return;
    if (!window.confirm(`确定要清理「${label}」吗？\n只会删除手动上传的题，不会影响内置基础题库（${stats.baseSource ?? '五子棋冒险'}）。`)) return;
    setBusy('clear');
    const r = await call<VcfPoolResponse & { removed: number; remaining: number }>('POST', '/api/manage/vcf/upload/clear', target);
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '清理失败');
    take(r.data);
    onOk(`已清理 ${r.data.removed} 道上传题，剩余上传题 ${r.data.remaining} 道`);
  };

  const addPkCount = () => {
    const n = Number(pkInput.trim());
    if (!Number.isInteger(n) || n < 1 || n > 50 || pkCounts.includes(n) || pkCounts.length >= 8) return;
    setPkCounts([...pkCounts, n].sort((a, b) => a - b));
    setPkInput('');
  };

  const savePkCounts = async () => {
    if (busy) return;
    setBusy('pk');
    const r = await call<{ pkCountOptions: number[] }>('POST', '/api/manage/vcf/pk-counts', { options: pkCounts });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '保存 PK 题数选项失败');
    setPkCounts(r.data.pkCountOptions);
    onOk(`已保存 PK 题数选项：${r.data.pkCountOptions.map((n) => `${n}题`).join(' / ')}`);
  };

  const pickFile = async (f: File | undefined) => {
    if (!f || busy) return;
    setUpload(null);
    setUploadErr('');
    let items: Record<string, unknown>[];
    try {
      const data = JSON.parse(await f.text()) as unknown;
      const list = Array.isArray(data) ? data : (data as { problems?: unknown }).problems;
      if (!Array.isArray(list) || list.length === 0) {
        const msg = '文件里没找到题目（要有 problems 列表）';
        setUploadErr(msg);
        return onError(msg);
      }
      items = list.map(compactEntry);
    } catch {
      const msg = '文件不是有效的 JSON';
      setUploadErr(msg);
      return onError(msg);
    }
    const fileName = f.name.replace(/\.json$/i, '');
    setBusy('check');
    const results: UploadCheck[] = [];
    for (let i = 0; i < items.length; i += UPLOAD_CHUNK) {
      setProgress(`校验中 ${i} / ${items.length}`);
      const r = await call<{ results: UploadCheck[] }>('POST', '/api/manage/vcf/upload/check', { fileName, items: items.slice(i, i + UPLOAD_CHUNK) });
      if (r.status === 401) {
        setBusy(null);
        return onOut();
      }
      if (!r.ok) {
        const msg = r.data.error ?? `校验失败（HTTP ${r.status}）`;
        setBusy(null);
        setProgress('');
        setUploadErr(msg);
        return onError(msg);
      }
      results.push(...r.data.results);
    }
    // 文件里同一局面出现多次，只留第一次
    const seen = new Set<string>();
    for (const x of results) {
      if (x.status !== 'ok' || !x.key) continue;
      if (seen.has(x.key)) Object.assign(x, { status: 'dup', reason: '文件里重复' });
      else seen.add(x.key);
    }
    const pick: UploadState['pick'] = {};
    for (const x of results) if (x.status === 'ok' && x.bucket && !pick[x.bucket]) pick[x.bucket] = { on: (x.defaultLevel ?? 0) > 0, level: x.defaultLevel ?? 0 };
    setBusy(null);
    setProgress('');
    setUpload({ fileName, items, results, pick });
  };

  const addUpload = async () => {
    if (!upload || busy) return;
    setUploadErr('');
    const levels: Record<string, number> = {};
    for (const [k, v] of Object.entries(upload.pick)) if (v.on && v.level > 0) levels[k] = v.level;
    const send: { item: Record<string, unknown>; bucket: string }[] = [];
    for (let i = 0; i < upload.items.length; i++) {
      const x = upload.results[i]!;
      if (x.status === 'ok' && x.bucket && levels[x.bucket] !== undefined) {
        send.push({ item: upload.items[i]!, bucket: x.bucket });
      }
    }
    if (send.length === 0) {
      const msg = '没有选中要加入的题';
      setUploadErr(msg);
      return onError(msg);
    }
    setBusy('add');
    let added = 0;
    let skipped = 0;
    for (let i = 0; i < send.length; i += UPLOAD_CHUNK) {
      const chunk = send.slice(i, i + UPLOAD_CHUNK);
      const chunkLevels: Record<string, number> = {};
      for (const row of chunk) chunkLevels[row.bucket] = levels[row.bucket]!;
      const flush = i + UPLOAD_CHUNK >= send.length;
      setProgress(`加入中 ${i} / ${send.length}`);
      const r = await call<{ added: number; skipped: number }>('POST', '/api/manage/vcf/upload/add', {
        fileName: upload.fileName,
        items: chunk.map((row) => row.item),
        levels: chunkLevels,
        flush,
      });
      if (r.status === 401) {
        setBusy(null);
        return onOut();
      }
      if (!r.ok) {
        const msg = r.data.error ?? `加入失败（HTTP ${r.status}，已加入 ${added} 题）`;
        setBusy(null);
        setProgress('');
        setUploadErr(msg);
        return onError(msg);
      }
      added += r.data.added;
      skipped += r.data.skipped;
    }
    setBusy(null);
    setProgress('');
    setUpload(null);
    await load();
    const tip = skipped > 0
      ? `已加入 ${added} 道题到练习（跳过 ${skipped} 道重复或等级不符的题），可在上面的分组里再调等级和挑战占比`
      : `已加入 ${added} 道题到练习，可在上面的分组里再调等级和挑战占比`;
    if (added === 0 && skipped > 0) setUploadErr(tip);
    onOk(tip);
  };

  if (errMsg && !stats) {
    return (
      <div class="adm-card adm-pad">
        <p class="adm-err">{errMsg}</p>
        <button class="adm-btn" style={{ marginTop: '10px' }} onClick={() => void load()}>重试</button>
      </div>
    );
  }
  if (!stats) return <p class="adm-muted">加载题库统计中…</p>;

  const levelOpts: [number, string][] = [
    [0, '不用'],
    ...levelDefs.map((d): [number, string] => [d.level, d.isCatchAll ? '最高级（兜底）' : `${d.level} 级`]),
  ];
  const sources = [...new Set(stats.buckets.map((b) => b.source))];
  const pkInputNum = Number(pkInput.trim());
  const pkCanAdd = pkInput.trim() !== '' && Number.isInteger(pkInputNum) && pkInputNum >= 1 && pkInputNum <= 50 && !pkCounts.includes(pkInputNum) && pkCounts.length < 8;
  const totalP = Object.values(preview).reduce((n, x) => n + x.practice, 0);
  const totalC = Object.values(preview).reduce((n, x) => n + x.challenge, 0);

  const upOk = upload ? upload.results.filter((x) => x.status === 'ok') : [];
  const upDup = upload ? upload.results.filter((x) => x.status === 'dup') : [];
  const upBad = upload ? upload.results.filter((x) => x.status === 'bad') : [];
  const upGroups = upload
    ? Object.keys(upload.pick).map((k) => {
        const first = upOk.find((x) => x.bucket === k)!;
        return { key: k, source: first.source!, kind: first.kind!, ply: first.ply!, count: upOk.filter((x) => x.bucket === k).length };
      })
    : [];

  const toggleSource = (src: string) =>
    setOpenSources((prev) => {
      const next = new Set(prev);
      if (next.has(src)) next.delete(src);
      else next.add(src);
      return next;
    });

  const toggleKind = (key: string) =>
    setOpenKinds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <div class="adm-row-between" style={{ gap: '10px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div>
            <h2 class="adm-h2">题库总览</h2>
            <p class="adm-hint">练习 {totalP} 题 · 挑战 {totalC} 题（两边不重复，挑战和 PK 默认用 1–{stats.challengeMaxLevel ?? 6} 级，后台可配）{dirty ? ' · 有改动还没保存' : ''}</p>
          </div>
          <div class="adm-row" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {(stats.uploadCount ?? 0) > 0 ? (
              <button class="adm-btn" disabled={busy !== null} onClick={() => void clearUploads({}, `全部上传题（${stats.uploadCount} 题）`)}>
                {busy === 'clear' ? '清理中…' : `清空上传题（${stats.uploadCount}）`}
              </button>
            ) : null}
            <label class="adm-row" style={{ gap: '6px', alignItems: 'center', fontSize: '13px', whiteSpace: 'nowrap' }}>
              <span>限时挑战开放到</span>
              <Select
                label="限时挑战最高等级"
                value={challengeMaxLevel}
                options={levelDefs.map((d): [number, string] => [d.level, d.isCatchAll ? '最高级' : `${d.level} 级`])}
                onChange={(v) => setChallengeMaxLevel(v)}
              />
            </label>
            <button
              class="adm-btn"
              type="button"
              onClick={() => {
                setLevelsOpen(true);
                insertLevelBefore(Math.max(0, levelDefs.length - 1));
              }}
            >
              + 新增等级
            </button>
            <button class="adm-btn" type="button" onClick={() => setLevelsOpen((v) => !v)}>
              {levelsOpen ? '收起等级规则' : '自定义开放等级'}
            </button>
            <button class="adm-btn" disabled={busy !== null} onClick={() => void submit(true)}>
              {busy === 'shuffle' ? '重抽中…' : '随机重抽并保存'}
            </button>
            <button class="adm-btn adm-btn-primary" disabled={busy !== null || !dirty} onClick={() => void submit(false)}>
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
        <div class="adm-table-wrap" style={{ marginTop: '12px' }}>
          <table class="adm-table">
            <thead>
              <tr><th>等级</th><th>前台名称</th><th>难度</th><th>练习</th><th>挑战</th><th>看答案</th><th>答对+1</th></tr>
            </thead>
            <tbody>
              {levelDefs.map((d, idx) => (
                <tr key={d.level}>
                  <td style={{ whiteSpace: 'nowrap' }}>{d.isCatchAll ? '最高级（兜底）' : `${d.level} 级`}</td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      style={{ width: '108px' }}
                      placeholder="成语/名称"
                      value={d.displayName ?? DEFAULT_VCF_DISPLAY_NAMES[d.level] ?? ''}
                      onInput={(ev) => patchLevelDef(idx, { displayName: (ev.target as HTMLInputElement).value })}
                    />
                  </td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      style={{ minWidth: '175px' }}
                      value={d.label}
                      onInput={(ev) => patchLevelDef(idx, { label: (ev.target as HTMLInputElement).value })}
                    />
                  </td>
                  <td>{preview[d.level]?.practice ?? 0}</td>
                  <td>{d.level > (stats.challengeMaxLevel ?? 6) ? '—' : (preview[d.level]?.challenge ?? 0)}</td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      type="number"
                      min={0}
                      max={99}
                      style={{ width: '64px' }}
                      value={d.answerQuota}
                      onInput={(ev) => {
                        const n = Math.floor(Number((ev.target as HTMLInputElement).value));
                        patchLevelDef(idx, { answerQuota: Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0 });
                      }}
                    />
                  </td>
                  <td>
                    <input
                      class="adm-input adm-input-xs"
                      type="number"
                      min={0}
                      max={99}
                      style={{ width: '64px' }}
                      value={d.answerEarnEvery}
                      onInput={(ev) => {
                        const n = Math.floor(Number((ev.target as HTMLInputElement).value));
                        patchLevelDef(idx, { answerEarnEvery: Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0 });
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {levelsOpen ? (
          <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--line, #e5e0d6)' }}>
            <div class="adm-row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
              <p class="adm-hint">
                可编辑各等级前台名称、难度说明与手数规则（逗号分隔），在任意位置插入新等级；末尾永远保留「最高级（兜底）」自动收录前面未包含的题。保存后自动重新匹配所有来源分组。
              </p>
              <div class="adm-row" style={{ gap: '6px' }}>
                <button type="button" class="adm-btn adm-btn-sm" onClick={() => insertLevelBefore(Math.max(0, levelDefs.length - 1))}>
                  + 兜底前插入新等级
                </button>
                <button type="button" class="adm-btn adm-btn-sm adm-btn-primary" disabled={busy !== null} onClick={() => void submit(false, true)}>
                  {busy === 'levels' ? '重匹配中…' : '保存并重匹配所有分组'}
                </button>
              </div>
            </div>
            <div class="adm-table-wrap" style={{ marginTop: '8px' }}>
              <table class="adm-table">
                <thead>
                  <tr><th>等级</th><th>前台名称</th><th>难度说明</th><th>黑先VCF手数</th><th>白先VCF手数</th><th>白先抓禁手数</th><th>操作</th></tr>
                </thead>
                <tbody>
                  {levelDefs.map((d, idx) => (
                    <tr key={`def-${idx}`}>
                      <td style={{ whiteSpace: 'nowrap' }}>{d.isCatchAll ? '最高级（兜底）' : `${d.level} 级`}</td>
                      <td>
                        <input
                          class="adm-input adm-input-xs"
                          style={{ width: '108px' }}
                          placeholder="成语/名称"
                          value={d.displayName ?? DEFAULT_VCF_DISPLAY_NAMES[d.level] ?? ''}
                          onInput={(ev) => patchLevelDef(idx, { displayName: (ev.target as HTMLInputElement).value })}
                        />
                      </td>
                      <td>
                        <input class="adm-input adm-input-xs" style={{ minWidth: '150px' }} value={d.label} onInput={(ev) => patchLevelDef(idx, { label: (ev.target as HTMLInputElement).value })} />
                      </td>
                      <td>
                        {d.isCatchAll ? '其余全部' : (
                          <input
                            class="adm-input adm-input-xs"
                            style={{ width: '96px' }}
                            value={d.blackFivePlies.join(',')}
                            onChange={(ev) => patchLevelDef(idx, { blackFivePlies: parsePlyText((ev.target as HTMLInputElement).value) })}
                          />
                        )}
                      </td>
                      <td>
                        {d.isCatchAll ? '其余全部' : (
                          <input
                            class="adm-input adm-input-xs"
                            style={{ width: '96px' }}
                            value={d.whiteFivePlies.join(',')}
                            onChange={(ev) => patchLevelDef(idx, { whiteFivePlies: parsePlyText((ev.target as HTMLInputElement).value) })}
                          />
                        )}
                      </td>
                      <td>
                        {d.isCatchAll ? '其余全部' : (
                          <input
                            class="adm-input adm-input-xs"
                            style={{ width: '96px' }}
                            value={d.whiteForbiddenPlies.join(',')}
                            onChange={(ev) => patchLevelDef(idx, { whiteForbiddenPlies: parsePlyText((ev.target as HTMLInputElement).value) })}
                          />
                        )}
                      </td>
                      <td>
                        <div class="adm-row" style={{ gap: '4px' }}>
                          <button type="button" class="adm-btn adm-btn-sm" onClick={() => insertLevelBefore(idx)}>↑插入</button>
                          {!d.isCatchAll && levelDefs.length > 2 ? (
                            <button type="button" class="adm-btn adm-btn-sm" onClick={() => removeLevelAt(idx)}>删除</button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {stats.baseDropped.length > 0 ? (
          <p class="adm-hint" style={{ marginTop: '8px' }}>
            五子棋冒险结果文件里有 {stats.baseDropped.length} 道题按游戏判题走不通或重复，没有收进来。
            <button type="button" class="adm-btn adm-btn-sm" style={{ marginLeft: '6px' }} onClick={() => setShowDropped(!showDropped)}>{showDropped ? '收起' : '看是哪些'}</button>
          </p>
        ) : null}
        {showDropped ? (
          <ul class="adm-hint" style={{ margin: '6px 0 0 18px' }}>
            {stats.baseDropped.map((d) => <li key={d.id}>{d.id}：{d.reason}</li>)}
          </ul>
        ) : null}
      </section>

      {sources.map((src) => {
        const isBase = src === (stats.baseSource ?? '五子棋冒险');
        const srcBuckets = stats.buckets.filter((b) => b.source === src);
        const srcTotal = srcBuckets.reduce((n, b) => n + b.count, 0);
        const srcOpen = openSources.has(src);
        const kindsInSrc = (['black_five', 'white_five', 'white_forbidden'] as VcfKind[]).filter((k) => srcBuckets.some((b) => b.kind === k));
        return (
          <section class="adm-card adm-pad" key={src}>
            <div class="adm-row-between" style={{ gap: '8px', cursor: 'pointer' }} onClick={() => toggleSource(src)}>
              <div class="adm-row" style={{ gap: '8px', alignItems: 'center' }}>
                <span style={{ display: 'inline-block', width: '16px', fontWeight: 700 }}>{srcOpen ? '▾' : '▸'}</span>
                <h2 class="adm-h2" style={{ margin: 0 }}>{src}</h2>
                <span class="adm-hint">{srcTotal} 题</span>
              </div>
              {!isBase ? (
                <button
                  type="button"
                  class="adm-btn adm-btn-sm"
                  disabled={busy !== null}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    void clearUploads({ source: src }, `来源「${src}」`);
                  }}
                >
                  {busy === 'clear' ? '清理中…' : '删除此来源'}
                </button>
              ) : null}
            </div>
            {srcOpen ? (
              <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <p class="adm-hint">每组题选放进哪一级、多少比例进挑战，其余进练习；「不用」就不出现在玩家端。挑战默认只取 1–{stats.challengeMaxLevel ?? 6} 级。</p>
                {kindsInSrc.map((kind) => {
                  const kindKey = `${src}|${kind}`;
                  const kindBuckets = srcBuckets.filter((b) => b.kind === kind);
                  const kindTotal = kindBuckets.reduce((n, b) => n + b.count, 0);
                  const kindOpen = openKinds.has(kindKey);
                  return (
                    <div key={kindKey} style={{ border: '1px solid var(--line, #e5e0d6)', borderRadius: '8px', padding: '8px 10px' }}>
                      <div class="adm-row" style={{ gap: '8px', cursor: 'pointer', alignItems: 'center' }} onClick={() => toggleKind(kindKey)}>
                        <span style={{ display: 'inline-block', width: '14px', fontWeight: 700 }}>{kindOpen ? '▾' : '▸'}</span>
                        <strong>{VCF_KIND_LABEL[kind]}</strong>
                        <span class="adm-hint">{kindTotal} 题 · {kindBuckets.length} 个手数档</span>
                      </div>
                      {kindOpen ? (
                        <div class="adm-table-wrap" style={{ marginTop: '8px' }}>
                          <table class="adm-table">
                            <thead>
                              <tr><th>手数</th><th>题数</th><th>所属等级</th><th>挑战占比</th><th>练 / 挑</th></tr>
                            </thead>
                            <tbody>
                              {kindBuckets.map((b) => {
                                const e = edit[b.key] ?? b;
                                const maxCh = stats.challengeMaxLevel ?? 6;
                                const c = e.level < 1 || e.level > maxCh ? 0 : Math.round((b.count * e.challengePct) / 100);
                                return (
                                  <tr key={b.key} class={e.level < 1 ? 'off' : ''}>
                                    <td>{b.ply} 手</td>
                                    <td>{b.count}</td>
                                    <td>
                                      <Select label="等级" value={e.level} options={levelOpts.map(([v, t]): [number, string] => [v, v === b.defaultLevel ? `${t}（默认）` : t])} onChange={(v) => setBucket(b.key, { level: v })} />
                                    </td>
                                    <td>
                                      <input
                                        class="adm-input adm-input-xs"
                                        type="number"
                                        min={0}
                                        max={100}
                                        style={{ width: '72px' }}
                                        disabled={e.level < 1 || e.level > maxCh}
                                        value={e.challengePct}
                                        onInput={(ev) => {
                                          const n = Math.round(Number((ev.target as HTMLInputElement).value));
                                          setBucket(b.key, { challengePct: Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0 });
                                        }}
                                      />{' '}%
                                    </td>
                                    <td>{e.level < 1 ? '—' : `${b.count - c} / ${c}`}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        );
      })}

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">上传求解结果</h2>
        <p class="adm-hint">选求解器跑出来的结果文件（和 gomoku_quest_solved.json 同格式，有 problems 列表）。每道题会用游戏的判题把答案走一遍，再和题库按旋转 / 镜像去重；你选好哪些组加入、放进几级，加入后默认只进练习。</p>
        <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
          <input type="file" accept=".json,application/json" disabled={busy !== null} onChange={(e) => void pickFile((e.target as HTMLInputElement).files?.[0])} />
          {progress ? <span class="adm-hint">{progress}</span> : null}
        </div>
        {upload ? (
          <div style={{ marginTop: '12px' }}>
            <p class="adm-hint">
              「{upload.fileName}」共 {upload.results.length} 题：可加入 {upOk.length}，重复 {upDup.length}（题库已有或文件里重复），没解出 / 判题不过 {upBad.length}
            </p>
            {upGroups.length > 0 ? (
              <div class="adm-table-wrap" style={{ marginTop: '8px' }}>
                <table class="adm-table">
                  <thead>
                    <tr><th>加入</th><th>来源</th><th>题型</th><th>手数</th><th>题数</th><th>放进</th></tr>
                  </thead>
                  <tbody>
                    {upGroups.map((g) => {
                      const pk = upload.pick[g.key]!;
                      return (
                        <tr key={g.key} class={pk.on ? '' : 'off'}>
                          <td>
                            <input type="checkbox" checked={pk.on} onChange={(e) => setUpload({ ...upload, pick: { ...upload.pick, [g.key]: { ...pk, on: (e.target as HTMLInputElement).checked } } })} />
                          </td>
                          <td>{g.source}</td>
                          <td>{VCF_KIND_LABEL[g.kind]}</td>
                          <td>{g.ply} 手</td>
                          <td>{g.count}</td>
                          <td>
                            <Select label="等级" value={pk.level} options={levelOpts.filter(([v]) => v > 0)} onChange={(v) => setUpload({ ...upload, pick: { ...upload.pick, [g.key]: { on: true, level: v } } })} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            {upBad.length > 0 ? (
              <details style={{ marginTop: '8px' }}>
                <summary class="adm-hint">没解出 / 判题不过的 {upBad.length} 题</summary>
                <ul class="adm-hint" style={{ margin: '6px 0 0 18px', maxHeight: '240px', overflow: 'auto' }}>
                  {upBad.map((x, i) => <li key={`${x.id}-${i}`}>{x.id}：{x.reason}</li>)}
                </ul>
              </details>
            ) : null}
            <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
              <button class="adm-btn adm-btn-primary" disabled={busy !== null || upGroups.every((g) => !upload.pick[g.key]!.on)} onClick={() => void addUpload()}>
                {busy === 'add' ? (progress || '加入中…') : '加入练习'}
              </button>
              <button class="adm-btn" disabled={busy !== null} onClick={() => { setUpload(null); setUploadErr(''); }}>取消</button>
              {busy === 'add' && progress ? <span class="adm-hint">{progress}</span> : null}
            </div>
            {uploadErr ? <p class="adm-err" style={{ marginTop: '8px' }}>{uploadErr}</p> : null}
          </div>
        ) : uploadErr ? (
          <p class="adm-err" style={{ marginTop: '8px' }}>{uploadErr}</p>
        ) : null}
      </section>

      <section class="adm-card adm-pad">
        <div class="adm-row-between" style={{ marginBottom: '12px' }}>
          <div>
            <h2 class="adm-h2">PK 房间可选题数</h2>
            <p class="adm-hint">范围 1–50 题，最多 8 个选项，保存后立即在「VCF 多人PK」房间生效</p>
          </div>
          <button class="adm-btn adm-btn-primary adm-btn-sm" disabled={busy !== null || pkCounts.length === 0} onClick={() => void savePkCounts()}>
            {busy === 'pk' ? '保存中…' : '保存题数选项'}
          </button>
        </div>
        <div class="adm-chips">
          {pkCounts.map((n) => (
            <span key={n} class="adm-chip static">
              {n}题
              <button
                type="button"
                class="adm-chip-x"
                disabled={pkCounts.length <= 1}
                onClick={() => setPkCounts(pkCounts.filter((x) => x !== n))}
                aria-label={`删除 ${n} 题`}
              >
                ×
              </button>
            </span>
          ))}
          <div class="adm-chip-add">
            <input
              class="adm-input adm-input-xs"
              type="number"
              min={1}
              max={50}
              placeholder="加一档"
              style={{ width: '76px' }}
              value={pkInput}
              onInput={(e) => setPkInput((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPkCount(); } }}
            />
            <button type="button" class="adm-btn adm-btn-sm" disabled={!pkCanAdd} onClick={addPkCount}>添加</button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** 玩家自己出的题：看全部，屏蔽不合适的 */
export function CustomPuzzleList({ onError, onOut }: { onError: (t: string) => void; onOut: () => void }) {
  const [list, setList] = useState<CustomPuzzle[] | null>(null);
  const [more, setMore] = useState(false);
  const load = async (old: CustomPuzzle[]) => {
    const r = await call<{ puzzles: CustomPuzzle[]; more: boolean }>('GET', `/api/manage/puzzles?offset=${old.length}`);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '读取失败');
    setList([...old, ...r.data.puzzles]);
    setMore(r.data.more);
  };
  useEffect(() => {
    void load([]);
  }, []);
  const hide = async (p: CustomPuzzle) => {
    const hidden = p.status !== 'hidden';
    const r = await call('POST', '/api/manage/puzzles/hide', { id: p.id, hidden });
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '操作失败');
    setList((l) => l!.map((x) => (x.id === p.id ? { ...x, status: hidden ? 'hidden' : 'off' } : x)));
  };
  const STATUS = { open: '在广场', off: '已下架', hidden: '已屏蔽' };
  return (
    <section class="adm-card adm-pad">
      <h2 class="adm-h2">玩家出的题</h2>
      <p class="small muted">屏蔽后别人看不到，出题人也不能重新发布；取消屏蔽后是下架状态。</p>
      {list === null ? <p class="adm-muted">加载中…</p> : !list.length ? <p class="adm-muted">还没有人出题</p> : null}
      {list?.map((p) => (
        <div key={p.id} class="row" style={{ gap: '10px', padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
          <span style={{ width: '58px', flex: 'none' }}><BoardThumb stones={puzzleStones(p)} /></span>
          <span class="stack grow" style={{ gap: '2px', overflowWrap: 'anywhere' }}>
            <b>{p.title}</b>
            {p.note ? <span class="small">{p.note}</span> : null}
            <span class="tiny muted">{p.author} · {p.id} · {fmtTime(p.publishedAt)} · {p.answers} 份答案 · {STATUS[p.status]}</span>
          </span>
          <button type="button" class="adm-btn" onClick={() => void hide(p)}>{p.status === 'hidden' ? '取消屏蔽' : '屏蔽'}</button>
        </div>
      ))}
      {more ? <button type="button" class="adm-btn" onClick={() => void load(list!)}>加载更多</button> : null}
    </section>
  );
}

/** 残局题库：VCF、三手胜、玩家出的题分开管，上面切换 */
export type PoolTab = 'vcf' | 'sanshou' | 'custom';
