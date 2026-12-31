import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { clientIp, readJson, Refuse as HttpRefuse, router, send, type Ctx } from '../http.ts';
import {
  applySkeleton,
  bookRoot,
  lockUnits,
  SHELF_KEY,
  mergeSkeleton,
  readSkeleton,
  type Skeletons,
  branchSplits,
  buildShelf,
  encodeAnswer,
  hexToCells,
  publicShelf,
  SHELF_STATES,
  shelfBranches,
  sortShelf,
  STANDARD_OPENING_LABELS,
  bookCodeOf,
  branchView,
  LEARN_PHRASES,
  lockAtFork,
  movesFromString,
  packBook,
  saysOf,
  unpackBook,
  voiceKey,
  type BranchStates,
  type KifuTree,
  type ShelfOpening,
  type ShelfStates,
  type LearnAdmin,
  type LearnCard,
  type LearnCheck,
  type LearnIndex,
  type LearnItem,
  type LearnOutline,
  type LearnRow,
  type StepOpening,
  type Lesson,
  type LessonFile,
  type Opening,
  type OpeningFile,
  type Theory,
  type TheoryCard,
  SHELF_TEXT_MAX,
  type ShelfText,
} from '@renju/core';
import { checkPack, holdsOf } from '@renju/core/learn';
import type { Store } from '../db.ts';
import { openingBook } from '../openingBook.ts';
import { learnPerm } from '../perms.ts';
import { RateLimiter } from '../ratelimit.ts';
import { StepBooks } from './stepBooks.ts';
import { selfCheck, type Analyze } from './selfCheck.ts';


/** 单个文件（一句语音、一段开局谱）的上限；线上 nginx 对 /api/manage/ 的单次上限是 600k */
const FILE_MAX = 590_000;
const JSON_MAX = 590_000;

/** 一步一问：一个人、一个网络最多问多少次。手机网络常常很多人共用一个地址，按网络的放宽 */
const STEP_LIMITS = { user: [120, 6000], ip: [2400, 80_000] } as const;

/** 后台传的东西不对：回 400 和原因 */
class Refuse extends HttpRefuse {
  constructor(message: string) {
    super(400, message);
  }
}

/**
 * 学习模块。后台传上来的先是草稿，点「发布」才给玩家：
 * 按分支状态切好开局谱、把名词和语音网址放进每一课，写成按内容命名的文件，再记一条发布。
 */
export class LearnService {
  private readonly store: Store;
  private readonly dir: string;
  private readonly authUserId: (req: IncomingMessage) => string | null;
  /** 服务器上的引擎，没有就不自检 */
  private readonly engine: () => Analyze | null;
  private checking: LearnAdmin['checking'] = null;
  private readonly steps: StepBooks;
  private readonly stepLimits = {
    user: [new RateLimiter(STEP_LIMITS.user[0], 60_000), new RateLimiter(STEP_LIMITS.user[1], 24 * 3600_000)],
    ip: [new RateLimiter(STEP_LIMITS.ip[0], 60_000), new RateLimiter(STEP_LIMITS.ip[1], 24 * 3600_000)],
  };

  constructor(store: Store, dir: string, authUserId: (req: IncomingMessage) => string | null, engine: () => Analyze | null) {
    this.store = store;
    this.dir = dir;
    this.authUserId = authUserId;
    this.engine = engine;
    this.steps = new StepBooks(join(dir, 'step'));
  }

  close(): void {
    this.steps.close();
  }

  private get db() {
    return this.store.learn;
  }

  // ---------- 玩家读取 ----------

  /** 玩家读的 /learndata/ 下的文件 */
  routes() {
    const r = router();
    const user = (c: Ctx) => this.authUserId(c.env.incoming);
    r.get('/learndata/index.json', async (c) => {
      const { plan: _, picks: __, starterOrder, ...index }: LearnIndex = this.db.release() ?? ({ sections: [], openings: [], shelf: { file: '', count: 0 }, theory: '' } satisfies LearnIndex);
      const picks = this.livePicks();
      const steps = (await this.liveShelf()).flatMap((o): StepOpening[] => {
        const points = this.steps.points(o);
        const count = this.steps.count(o.title);
        return points.length ? [{ title: o.title, stones: o.stones, key: o.key, points, ...(count ? { count } : {}) }] : [];
      });
      const order = sortShelf(STANDARD_OPENING_LABELS.map((l) => ({ key: bookCodeOf(l.id) ?? '', title: l.name })), starterOrder ?? this.starterOrder()).map((o) => o.title);
      const starterSteps = this.steps
        .rows()
        .filter((b) => b.entries.some((e) => e.state !== 'none' && picks.includes(e.id)))
        .sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title))
        .map((b): StepOpening => ({ title: b.title, stones: b.stones }));
      return send(c, 200, { ...index, ...(steps.length ? { steps } : {}), ...(starterSteps.length ? { starterSteps } : {}) } satisfies LearnIndex);
    });
    r.get('/learndata/step/:title', (c) => this.step(c, c.req.param('title')));
    // 这个人解开了哪些锁（目录的键）
    r.get('/learndata/mine.json', (c) => send(c, 200, { keys: this.unlocked(user(c)) }));
    r.get('/learndata/lock/:id{[\\w-]{1,40}\\.json}', async (c) => {
      const file = await this.lockFile(c.req.param('id').slice(0, -'.json'.length), user(c));
      return file ? this.file(c, join(this.dir, 'lock', file), 'application/json; charset=utf-8', true, 'private') : send(c, 403, { error: '还没解锁' });
    });
    r.get('/learndata/:name{[0-9a-f]{16}\\.(?:json|bin)}', (c) => {
      const name = c.req.param('name');
      return this.file(c, join(this.dir, 'out', name), name.endsWith('.bin') ? 'application/octet-stream' : 'application/json; charset=utf-8', true, 'public');
    });
    r.get('/learndata/v/:name{[0-9a-f]{16}\\.webm}', (c) => this.file(c, join(this.dir, 'voice', c.req.param('name')), 'audio/webm', false, 'public'));
    // 段的文件名是内容的哈希，只写在解锁了的人拿到的那一份里
    r.get('/learndata/lock/:name{[0-9a-f]{16}\\.bin}', (c) =>
      this.unlocked(user(c)).length ? this.file(c, join(this.dir, 'lock', c.req.param('name')), 'application/octet-stream', true, 'private') : send(c, 403, { error: '还没解锁' }),
    );
    r.get('/learndata/*', (c) => send(c, 404, { error: 'not-found' }));
    return r;
  }

  /** 发布出去的目录（隐藏的不在里面） */
  private live: { file: string; shelf: ShelfOpening[] } = { file: '', shelf: [] };
  private async liveShelf(): Promise<ShelfOpening[]> {
    const file = this.db.release()?.shelf.file ?? '';
    if (file !== this.live.file) this.live = { file, shelf: file ? (JSON.parse(gunzipSync(await readFile(join(this.dir, 'out', file))).toString()) as ShelfOpening[]) : [] };
    return this.live.shelf;
  }

  /** 发布出去的新手必学；没有随目录发布过就照后台现在选的 */
  private livePicks(): string[] {
    return this.db.release()?.picks ?? this.starterPicks();
  }

  private starterPicks(): string[] {
    return ((this.db.get('steps', 'starter') as { picks: string[] } | null) ?? { picks: [] }).picks;
  }

  /** 一步一问：回这个局面能走的点和标记，只回这一步。带 starter 的只给新手必学里的打点，不带的按棋谱学习的目录 */
  private async step(c: Ctx, title: string): Promise<Response> {
    const user = this.authUserId(c.env.incoming);
    const ip = clientIp(c);
    const { stepLimits: l } = this;
    if ((user && !l.user.every((x) => x.hit(user))) || !l.ip.every((x) => x.hit(ip))) return send(c, 429, { error: 'rate-limit' });
    const cells = hexToCells(c.req.query('p') ?? '');
    if (!cells) return send(c, 400, { error: 'bad' });
    const starter = c.req.query('starter') !== undefined;
    const o = (await this.liveShelf()).find((x) => x.title === title);
    const mine = () => this.unlocked(user);
    const got = starter ? this.steps.askStarter(title, o, cells, new Set(this.livePicks()), mine) : o ? this.steps.ask(o, cells, mine) : null;
    if (!got || got === 'lock') return send(c, got ? 403 : 404, { error: got ?? 'not-found' });
    const body = encodeAnswer(got.moves, got.note);
    return new Response(body as BodyInit, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(body.length), 'cache-control': 'no-store' } });
  }

  private unlocked(userId: string | null): string[] {
    return this.store.perms.held(userId).flatMap((p) => (p.startsWith(learnPerm('')) ? [p.slice(learnPerm('').length)] : []));
  }

  /** 解锁了的人看的那一份开局谱：按他解开的锁现做，同样的几把锁做一次就存着 */
  private locked = new Map<string, Promise<string | null>>();
  private async lockFile(id: string, userId: string | null): Promise<string | null> {
    const index = this.db.release();
    const card = index?.openings.find((c) => c.id === id);
    const plan = index?.plan?.[id];
    const o = card && plan ? (this.db.get('opening', id) as Opening | null) : null;
    if (!o || !card?.locks || !plan) return null;
    const mine = new Set(this.unlocked(userId));
    const keys = Object.keys(card.locks).filter((k) => mine.has(k)).sort();
    if (!keys.length) return null;
    const tag = `${card.file}|${keys.join('|')}`;
    let file = this.locked.get(tag);
    if (!file) {
      const states: BranchStates = { ...plan };
      for (const k of keys) states[card.locks[k]!] = 'open';
      file = this.openingFile(o, states, 'lock').then((f) => this.emit(JSON.stringify(f), 'json', 'lock'), () => null);
      this.locked.set(tag, file);
    }
    return file;
  }

  /** gz：文件存的就是压好的，原样发给浏览器解 */
  private async file(c: Ctx, file: string, type: string, gz: boolean, scope: 'public' | 'private'): Promise<Response> {
    const body = await readFile(file).catch(() => null);
    if (!body) return send(c, 404, { error: 'not-found' });
    return new Response(body, {
      headers: {
        'content-type': type,
        'content-length': String(body.length),
        'cache-control': scope === 'public' ? 'public, max-age=31536000, immutable' : 'no-store',
        'x-content-type-options': 'nosniff',
        ...(gz ? { 'content-encoding': 'gzip' } : {}),
      },
    });
  }

  // ---------- 后台 ----------

  /** /api/manage/learn 开头的，挂在后台的登录检查后面 */
  manageRoutes() {
    const r = router();
    r.all('/api/manage/learn', (c) => this.manage(c));
    r.all('/api/manage/learn/*', (c) => this.manage(c));
    return r;
  }

  private async manage(c: Ctx): Promise<Response> {
    const what = `${c.req.method} ${c.req.path.slice('/api/manage/learn'.length)}`;
    const body = async <T>() => ((await readJson(c, JSON_MAX)) ?? {}) as Partial<T>;
    switch (what) {
      case 'GET ':
        break;
      case 'GET /lesson': {
        const l = this.db.get('lesson', c.req.query('id') ?? '') as Lesson | null;
        if (!l) throw new Refuse('没有这一课');
        return send(c, 200, await this.lessonFile(l, this.all('theory')));
      }
      case 'GET /opening': {
        const o = this.db.get('opening', c.req.query('id') ?? '') as Opening | null;
        if (!o) throw new Refuse('没有这个开局');
        return send(c, 200, { id: o.id, title: o.title, cover: o.cover, side: o.side ?? null, segs: Object.fromEntries(o.segs.map((s) => [s.at, s.file])) } satisfies OpeningFile);
      }
      case 'GET /book': {
        const file = c.req.query('file') ?? '';
        if (!/^[0-9a-f]{16}$/.test(file)) throw new Refuse('文件名不对');
        return this.file(c, join(this.dir, 'book', `${file}.bin`), 'application/octet-stream', true, 'private');
      }
      case 'POST /file':
        await this.saveFile(c.req.query('name') ?? '', await rawBody(c, FILE_MAX));
        return send(c, 200, { ok: true });
      case 'POST /items':
        return send(c, 200, this.saveItems(await body<{ items: unknown[] }>()));
      case 'GET /step-part':
        return send(c, 200, { at: await this.steps.received(readUpload(c.req.query('id'))) });
      case 'POST /step-part':
        return send(c, 200, { at: await this.steps.receive(readUpload(c.req.query('id')), Number(c.req.query('at')), await rawBody(c, FILE_MAX)) });
      case 'POST /step-done': {
        const b = await body<{ id: string; size: number }>();
        return send(c, 200, { title: await this.steps.finish(readUpload(b.id), Number(b.size)).catch((e: Error) => { throw new Refuse(e.message); }) });
      }
      case 'POST /outline':
        this.db.put('outline', 'main', readOutline(await body<LearnOutline>()));
        break;
      case 'POST /shelf': {
        const b = await body<{ states: ShelfStates; picks?: string[] }>();
        const states = readShelf(b.states);
        if (b.picks) this.db.put('steps', 'starter', readPicks(b.picks));
        this.db.put('shelf', 'main', states);
        break;
      }
      case 'POST /starter-text':
        this.db.put('shelf', 'starter-text', readShelfText(await body<Partial<ShelfText>>()));
        break;
      case 'POST /shelf-text':
        this.db.put('shelf', 'shelf-text', readShelfText(await body<Partial<ShelfText>>()));
        break;
      case 'POST /starter-order':
        this.db.put('shelf', 'starter-order', readOrder((await body<{ order: unknown }>()).order));
        break;
      case 'POST /skeleton': {
        const kb = openingBook();
        if (!kb) throw new Refuse('没有开局知识库');
        const { openings, errors } = readSkeleton((await body<{ data: unknown }>()).data, kb);
        const sk = this.skeletons();
        for (const o of openings) sk[o.code] = mergeSkeleton(sk[o.code] ?? [], o.fours);
        if (openings.length) this.db.put('shelf', 'skeleton', sk);
        return send(c, 200, { saved: openings.reduce((n, o) => n + o.fours.length, 0), errors, warns: openings.map((o) => `${o.name}：${o.fours.length} 个四`) });
      }
      case 'POST /skeleton-reset': {
        const sk = this.skeletons();
        delete sk[String((await body<{ code: string }>()).code)];
        this.db.put('shelf', 'skeleton', sk);
        break;
      }
      case 'POST /shelf-order':
        this.db.put('shelf', 'order', readOrder((await body<{ order: unknown }>()).order));
        break;
      case 'POST /remove': {
        const b = await body<{ kind: string; id: string }>();
        this.db.remove(String(b.kind), String(b.id));
        if (b.kind === 'lesson') this.db.remove('check', String(b.id));
        break;
      }
      case 'POST /publish':
        this.db.addRelease('发布', await this.build());
        break;
      case 'POST /rollback': {
        const b = await body<{ id: number }>();
        const old = this.db.release(Number(b.id));
        if (!old) throw new Refuse('没有这个版本');
        this.db.addRelease(`退回到第 ${Number(b.id)} 版`, old);
        break;
      }
      default:
        return send(c, 404, { error: 'not-found' });
    }
    return send(c, 200, await this.overview());
  }

  private async saveFile(name: string, bytes: Buffer): Promise<void> {
    const m = /^(voice|book)\/([0-9a-f]{16})\.(webm|bin)$/.exec(name);
    if (bytes.length < 8) throw new Refuse('文件是空的');
    if (!m || (m[1] === 'voice') !== (m[3] === 'webm')) throw new Refuse(`文件名不对：${name}`);
    if (m[1] === 'voice' && bytes.readUInt32BE(0) !== 0x1a45dfa3) throw new Refuse('语音要是 WebM 格式');
    if (m[1] === 'book') {
      try {
        const { tree, at } = bookRoot('');
        unpackBook(tree, at, gunzipSync(bytes, { maxOutputLength: 20_000_000 }));
      } catch {
        throw new Refuse(`开局谱文件读不出来：${name}`);
      }
    }
    await mkdir(join(this.dir, m[1]!), { recursive: true });
    // 先写临时文件再换上：不会读到半截，文件夹的修改时间也跟着变（overview 靠它知道语音换过）
    await writeFile(join(this.dir, `${name}.new`), bytes);
    await rename(join(this.dir, `${name}.new`), join(this.dir, name));
  }

  /** 检查并存成草稿。有错的那条不收，其他照收 */
  private saveItems(b: { items?: unknown[] }): { saved: number; errors: string[]; warns: string[] } {
    const r = checkPack({ format: 'renju-learn', version: 1, items: b.items });
    if (r.error) throw new Refuse(r.error);
    const errors: string[] = [];
    const warns: string[] = [];
    let saved = 0;
    // 同一批里的名字检查过了，再和已经存着的比
    const names = new Map(this.all<Theory>('theory').flatMap((t) => [t.name, ...(t.alias ?? [])].map((n) => [n, t.id] as const)));
    for (const { item, label, errors: bad, warns: soft } of r.items) {
      if (item?.kind === 'opening') for (const s of item.segs) if (!existsSync(join(this.dir, 'book', `${s.file}.bin`))) bad.push(`少了开局谱文件 ${s.file}`);
      if (item?.kind === 'theory') for (const n of [item.name, ...(item.alias ?? [])]) if (names.has(n) && names.get(n) !== item.id) bad.push(`「${n}」已经有了（${names.get(n)}）`);
      warns.push(...soft.map((w) => `${label}：${w}`));
      if (!item || bad.length) {
        errors.push(...bad.map((e) => `${label}：${e}`));
        continue;
      }
      this.db.put(item.kind, item.id, item);
      saved++;
    }
    return { saved, errors, warns };
  }

  private all<T extends LearnItem>(kind: T['kind']): T[] {
    return this.db.items().filter((r) => r.kind === kind).map((r) => JSON.parse(r.json) as T);
  }

  /** 目录：去掉已经删掉的，新传的课接在最后一段 */
  private outline(rows = this.db.items()): LearnOutline {
    const saved = (this.db.get('outline', 'main') as LearnOutline | null) ?? { sections: [], openings: [], off: [] };
    const ids = (kind: string) => rows.filter((r) => r.kind === kind).map((r) => r.id);
    const lessons = ids('lesson');
    const sections = saved.sections.map((s) => ({ ...s, lessons: s.lessons.filter((id) => lessons.includes(id)) }));
    const fresh = lessons.filter((id) => !sections.some((s) => s.lessons.includes(id)));
    if (fresh.length && !sections.length) sections.push({ id: 's1', name: '课程', lessons: [] });
    sections.at(-1)?.lessons.push(...fresh);
    return {
      sections,
      off: saved.off.filter((id) => rows.some((r) => r.id === id)),
    };
  }

  private async voices(): Promise<Set<string>> {
    const files = await readdir(join(this.dir, 'voice')).catch(() => [] as string[]);
    return new Set(files.map((f) => f.replace('.webm', '')));
  }

  private async overview(): Promise<LearnAdmin> {
    void this.runChecks();
    const { checking } = this;
    const all = this.db.items();
    const checks = new Map(all.filter((r) => r.kind === 'check').map((r) => [r.id, JSON.parse(r.json) as LearnCheck]));
    const rows = all.filter((r) => r.kind !== 'check');
    const releases = this.db.releases();
    const live = releases[0]?.at ?? 0;
    const have = await this.voices();
    const newest = Math.max(...(await Promise.all(['voice', 'step'].map((d) => stat(join(this.dir, d)).then((s) => s.mtimeMs, () => 0)))));
    const items = rows
      .filter((r) => r.kind === 'lesson' || r.kind === 'theory' || r.kind === 'opening')
      .map((r): LearnRow => {
        const item = JSON.parse(r.json) as LearnItem;
        const says = item.kind === 'lesson' ? [...saysOf(item)] : [];
        return {
          kind: item.kind,
          id: item.id,
          title: item.kind === 'theory' ? item.name : item.title,
          at: r.at,
          changed: r.at > live,
          holds: holdsOf(item),
          says: says.length,
          voiced: says.filter((s) => have.has(voiceKey(s))).length,
          check: checks.get(r.id)?.hash === hashOf(r.json) ? checks.get(r.id)!.issues : null,
          nodes: item.kind === 'opening' ? item.segs.reduce((n, s) => n + s.nodes, 0) : 0,
        };
      });
    const index = this.db.release();
    const gone = [...(index?.sections.flatMap((s) => s.lessons) ?? []), ...(index?.openings ?? [])].some((c) => !rows.some((r) => r.id === c.id));
    return {
      items,
      outline: this.outline(rows),
      shelf: await this.shelf(),
      shelfStates: this.shelfStates(),
      shelfOrder: this.shelfOrder(),
      skeleton: Object.keys(this.skeletons()),
      releases,
      checking,
      engine: !!this.engine(),
      steps: this.steps.rows(),
      starterPicks: this.starterPicks(),
      starterOrder: this.starterOrder(),
      starterText: this.text('starter-text'),
      shelfText: this.text('shelf-text'),
      dirty: gone || (rows.length > 0 && (rows.some((r) => r.at > live) || newest > live)),
    };
  }

  private text(id: 'starter-text' | 'shelf-text'): ShelfText {
    return (this.db.get('shelf', id) as ShelfText | null) ?? { name: '', sub: '' };
  }

  /** 后台传上来的骨架（开局编号 → 四） */
  private skeletons(): Skeletons {
    return { ...((this.db.get('shelf', 'skeleton') as Skeletons | null) ?? {}) };
  }

  private shelfOrder(): string[] {
    return (this.db.get('shelf', 'order') as string[] | null) ?? [];
  }

  private starterOrder(): string[] {
    return (this.db.get('shelf', 'starter-order') as string[] | null) ?? this.shelfOrder();
  }

  private shelfStates(): ShelfStates {
    return (this.db.get('shelf', 'main') as ShelfStates | null) ?? {};
  }

  /** 传上来的开局谱到黑 5 为止（对目录用），按段的文件名留着 */
  private trunks = new Map<string, KifuTree>();
  private async books(): Promise<{ id: string; tree: KifuTree }[]> {
    const out: { id: string; tree: KifuTree }[] = [];
    for (const o of this.all<Opening>('opening')) {
      const segs = o.segs.filter((s) => movesFromString(s.at).length <= 4).sort((x, y) => x.at.length - y.at.length);
      if (!segs.length || segs[0]!.at) continue;
      const id = segs.map((s) => s.file).join();
      let tree = this.trunks.get(id);
      if (!tree) {
        tree = bookRoot('').tree;
        for (const s of segs) {
          const at = tree.find(movesFromString(s.at));
          if (at >= 0) unpackBook(tree, at, gunzipSync(await readFile(join(this.dir, 'book', `${s.file}.bin`))));
        }
        this.trunks.set(id, tree);
      }
      out.push({ id: o.id, tree });
    }
    return out;
  }

  /** 棋谱学习的目录：开局知识库加上后台传的骨架，对上传上来的谱 */
  private async shelf(): Promise<ShelfOpening[]> {
    const kb = openingBook();
    return kb ? sortShelf(buildShelf(applySkeleton(kb, this.skeletons()), this.shelfStates(), await this.books(), this.steps.extras()), this.shelfOrder()) : [];
  }

  // ---------- 自检 ----------

  /** 还没查过（或者改过）的课，一课一课查，结果存着。引擎一次只算一个局面，不和对局抢 */
  private async runChecks(): Promise<void> {
    const analyze = this.engine();
    if (this.checking || !analyze) return;
    this.checking = { title: '', done: 0, all: 0 };
    try {
      for (;;) {
        const row = this.db.items().find((r) => r.kind === 'lesson' && (this.db.get('check', r.id) as LearnCheck | null)?.hash !== hashOf(r.json));
        if (!row) break;
        const lesson = JSON.parse(row.json) as Lesson;
        const issues = await selfCheck(lesson, analyze, (done, all) => (this.checking = { title: lesson.title, done, all }));
        this.db.put('check', row.id, { hash: hashOf(row.json), issues } satisfies LearnCheck);
      }
    } catch (e) {
      console.warn(`[learn] 自检没做完：${e instanceof Error ? e.message : String(e)}`);
    }
    this.checking = null;
  }

  // ---------- 发布 ----------

  /** 写成按内容命名的文件，返回文件名。lock 里的要有权限才发 */
  private async emit(bytes: Uint8Array | string, ext: 'json' | 'bin', dir: 'out' | 'lock' = 'out'): Promise<string> {
    const file = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
    const path = join(this.dir, dir, file);
    if (!existsSync(path)) {
      await mkdir(join(this.dir, dir), { recursive: true });
      await writeFile(path, gzipSync(bytes, { level: 9 }));
    }
    return file;
  }

  private async lessonFile(l: Lesson, theory: Theory[]): Promise<LessonFile> {
    const says = [...saysOf(l)];
    const text = says.join('\n');
    const voice: Record<string, string> = {};
    for (const s of [...says, ...Object.values(LEARN_PHRASES)]) {
      const key = voiceKey(s);
      const v = await stat(join(this.dir, 'voice', `${key}.webm`)).catch(() => null);
      if (v) voice[key] = Math.floor(v.mtimeMs).toString(36);
    }
    const terms = theory.filter((t) => t.type === 'term' && !holdsOf(t).length && [t.name, ...(t.alias ?? [])].some((n) => text.includes(n))).map(theoryCard);
    return { id: l.id, title: l.title, rule: l.rule, steps: l.steps, recap: l.recap, terms, voice };
  }

  private async openingFile(o: Opening, states: BranchStates, dir: 'out' | 'lock' = 'out'): Promise<OpeningFile> {
    const segs: Record<string, string> = {};
    for (const s of o.segs) {
      const view = branchView(states, s.at);
      // 锁定、隐藏的段不发；敬请期待的只发到黑 5
      if (s.at && view !== 'open' && view !== 'path' && !(view === 'soon' && movesFromString(s.at).length < 5)) continue;
      const { tree, at } = bookRoot(s.at);
      unpackBook(tree, at, gunzipSync(await readFile(join(this.dir, 'book', `${s.file}.bin`))));
      if (!s.at) states = lockAtFork(tree, states);
      const cut = view !== 'open' || branchSplits(states, s.at);
      const { bytes, nodes } = packBook(tree, at, cut ? { states } : {});
      if (nodes) segs[s.at] = await this.emit(bytes, 'bin', dir);
      await new Promise((r) => setImmediate(r)); // 大谱段多，段和段之间让对局先处理
    }
    return { id: o.id, title: o.title, cover: o.cover, side: o.side ?? null, segs };
  }

  private async build(): Promise<LearnIndex> {
    const rows = this.db.items();
    const outline = this.outline(rows);
    const shown = (item: LearnItem | null): item is LearnItem => !!item && !outline.off.includes(item.id) && !holdsOf(item).length;
    const theory = this.all<Theory>('theory').filter(shown);
    const card = async (item: Lesson | Opening, file: unknown): Promise<LearnCard> => ({ id: item.id, title: item.title, cover: item.cover, file: await this.emit(JSON.stringify(file), 'json') });

    const sections: LearnIndex['sections'] = [];
    for (const s of outline.sections) {
      const lessons: LearnCard[] = [];
      for (const id of s.lessons) {
        const l = this.db.get('lesson', id) as Lesson | null;
        if (shown(l)) lessons.push(await card(l, await this.lessonFile(l, theory)));
      }
      if (lessons.length) sections.push({ id: s.id, name: s.name, lessons });
    }
    const shelf = await this.shelf();
    const listed = publicShelf(shelf);
    const openings: LearnCard[] = [];
    const plan: Record<string, BranchStates> = {};
    for (const so of shelf) {
      const o = so.id && listed.some((x) => x.key === so.key) ? (this.db.get('opening', so.id) as Opening | null) : null;
      if (!o || holdsOf(o).length) continue;
      const states = shelfBranches(so);
      const file = await this.openingFile(o, states);
      if (!file.segs['']) continue;
      const c = await card(o, file);
      const locks = lockUnits(listed.find((x) => x.key === so.key)!);
      if (Object.keys(locks).length) {
        c.locks = locks;
        plan[o.id] = states;
      }
      openings.push(c);
    }
    const starterText = this.text('starter-text');
    const shelfText = this.text('shelf-text');
    const shelfFile = { file: listed.length ? await this.emit(JSON.stringify(listed), 'json') : '', count: listed.length };
    return { sections, openings, shelf: shelfFile, theory: theory.length ? await this.emit(JSON.stringify(theory.map(theoryCard)), 'json') : '', plan, picks: this.starterPicks(), starterOrder: this.starterOrder(), ...(starterText.name || starterText.sub ? { starterText } : {}), ...(shelfText.name || shelfText.sub ? { shelfText } : {}) };
  }
}

const hashOf = (json: string) => createHash('sha256').update(json).digest('hex').slice(0, 16);
const theoryCard = (t: Theory): TheoryCard => ({ id: t.id, type: t.type, name: t.name, text: t.text, when: t.when, alias: t.alias, pos: t.pos, marks: t.marks, group: t.group });

async function rawBody(c: Ctx, limit: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let n = 0;
  const reader = c.req.raw.body?.getReader();
  for (;;) {
    const chunk = reader && (await reader.read());
    if (!chunk || chunk.done) break;
    parts.push(chunk.value);
    n += chunk.value.length;
    if (n > limit) {
      void reader.cancel();
      throw new Refuse('文件太大了');
    }
  }
  if (!n) throw new Refuse('文件是空的');
  return Buffer.concat(parts);
}

function readUpload(id: unknown): string {
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) throw new Refuse('上传编号不对');
  return id;
}

function readPicks(picks: unknown): { picks: string[] } {
  if (!Array.isArray(picks) || picks.length > 5000 || !picks.every((x) => typeof x === 'string' && x.length <= 40)) throw new Refuse('新手必学的格式不对');
  return { picks: [...new Set(picks as string[])] };
}

function readShelfText(b: Partial<ShelfText>): ShelfText {
  const read = (k: keyof ShelfText) => {
    const v = b[k];
    if (typeof v !== 'string' || v.trim().length > SHELF_TEXT_MAX[k]) throw new Refuse('名字或者描述太长了');
    return v.trim();
  };
  return { name: read('name'), sub: read('sub') };
}

function readOutline(b: Partial<LearnOutline>): LearnOutline {
  const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length <= 60);
  const ok = Array.isArray(b.sections) && b.sections.every((s) => typeof s?.id === 'string' && typeof s.name === 'string' && s.name.trim() && s.name.length <= 20 && strs(s.lessons));
  if (!ok || !strs(b.off)) throw new Refuse('目录格式不对');
  return { sections: b.sections!.map((s) => ({ id: s.id, name: s.name.trim(), lessons: s.lessons })), off: b.off };
}

function readOrder(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 100 || !v.every((k) => typeof k === 'string' && /^[di]\d{1,2}$/.test(k))) throw new Refuse('开局顺序不对');
  return v as string[];
}

function readShelf(v: unknown): ShelfStates {
  const all = Object.entries((v ?? {}) as Record<string, unknown>);
  if (all.length > 5000 || !all.every(([k, s]) => SHELF_KEY.test(k) && SHELF_STATES.includes(s as never))) throw new Refuse('目录状态不对');
  return Object.fromEntries(all) as ShelfStates;
}
