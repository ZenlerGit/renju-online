import { useEffect, useState } from 'preact/hooks';
import {
  PRACTICE_ENTRIES,
  WEB_FEATURES,
  HOME_ART,
  HOME_BADGE_NAMES,
  HOME_LIMITS,
  HOME_TARGETS,
  HOME_THEMES,
  NEWS_COLORS,
  QUICK_ICONS,
  QUICK_MAX,
  fixLink,
  homeImageUrl,
  selectableRules,
  type CarouselItem,
  type HomeArtName,
  type HomeBadge,
  type HomeLink,
  type HomePicture,
  type HomeTarget,
  type HomeTheme,
  type NewsColor,
  type NewsItem,
  type QuickEntry,
  type QuickIcon,
  type SiteConfig,
} from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { HomePictureView } from '../../components/HomeArt.tsx';
import { HomeBoard } from '../../components/HomeBoard.tsx';
import { QuickIconSvg } from '../home/QuickEntries.tsx';
import { call, Card, Field, Num, Select, Switch, Toggle, type FormProps, type Notices } from './kit.tsx';
import '../home/home.css';

/** 后台「内容 → 首页与开屏」：轮播大图、快捷入口、资讯（docs/规划-首页推广位.md 第七节） */
export type HomeAdminTab = 'carousel' | 'quick' | 'news';

export const newId = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;
const FULL = { full: true, simple: false };

function readDataUrl(f: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });
}

/** 上传一张配图，返回服务端文件名 */
async function uploadImage(f: File, n: Notices): Promise<string | null> {
  if (f.size > 400 * 1024) {
    n.onError(`“${f.name}”太大了，最多 400 KB`);
    return null;
  }
  const r = await call<{ file: string }>('POST', '/api/manage/home-image', { data: await readDataUrl(f) });
  if (r.status === 401) n.onOut();
  else if (!r.ok) n.onError(r.data.error ?? '上传失败');
  return r.ok ? r.data.file : null;
}

/** datetime-local 的值（本机时间）和毫秒时间戳互换 */
function toLocal(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fromLocal(v: string): number | null {
  const t = v ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}

export function when(start: number | null, end: number | null): { text: string; kind: 'on' | 'wait' | 'off' } {
  const now = Date.now();
  if (end && end <= now) return { text: '已下架', kind: 'off' };
  if (start && start > now) return { text: `${toLocal(start).replace('T', ' ')} 上架`, kind: 'wait' };
  return { text: '上架中', kind: 'on' };
}

export function Status({ text, kind }: { text: string; kind: 'on' | 'wait' | 'off' }) {
  return <span class={`adm-home-st ${kind}`}>{text}</span>;
}

/** 「点了去哪」：先选类型，站内页面再选是哪页，有参数的再选参数 */
function LinkEditor({ site, value, onChange, news }: { site: SiteConfig; value: HomeLink; onChange: (l: HomeLink) => void; news: NewsItem[] | null }) {
  const kinds: [HomeLink['kind'], string][] = [['page', '站内页面'], ['path', '站内网址'], ['news', '某条资讯'], ['url', '站外链接']];
  const targets = Object.entries(HOME_TARGETS).map(([k, t]) => [k as HomeTarget, t.name] as [HomeTarget, string]);
  const rules = selectableRules(site);
  return (
    <div class="adm-home-link">
      <Select
        label="跳转类型"
        value={value.kind}
        options={kinds}
        onChange={(k) => onChange(k === 'page' ? { kind: 'page', target: 'battle' } : k === 'path' ? { kind: 'path', path: '/' } : k === 'news' ? { kind: 'news', id: news?.[0]?.id ?? '' } : { kind: 'url', url: 'https://' })}
      />
      {value.kind === 'page' ? (
        <>
          <Select label="站内页面" value={value.target} options={targets} onChange={(t) => onChange({ kind: 'page', target: t })} />
          {HOME_TARGETS[value.target].params.includes('rule' as never) ? (
            <Select
              label="预选规则"
              value={value.params?.rule ?? ''}
              options={[['', '不预选'], ...rules.map((r) => [r.key, r.name] as [string, string])]}
              onChange={(rule) => onChange({ kind: 'page', target: value.target, ...(rule ? { params: { rule } } : {}) })}
            />
          ) : null}
          {HOME_TARGETS[value.target].params.includes('code' as never) ? (
            <input
              class="adm-input"
              aria-label="局面代码"
              placeholder="局面代码，可不填"
              value={value.params?.code ?? ''}
              onInput={(e) => {
                const code = (e.target as HTMLInputElement).value.trim();
                onChange({ kind: 'page', target: value.target, ...(code ? { params: { code } } : {}) });
              }}
            />
          ) : null}
        </>
      ) : null}
      {value.kind === 'path' ? (
        <input
          class="adm-input"
          aria-label="站内网址"
          placeholder="打开那一页，把网址粘进来"
          value={value.path}
          onInput={(e) => {
            const v = (e.target as HTMLInputElement).value.trim();
            onChange({ kind: 'path', path: v.startsWith(location.origin) ? v.slice(location.origin.length) || '/' : v });
          }}
        />
      ) : null}
      {value.kind === 'news' ? (
        <Select label="哪条资讯" value={value.id} options={(news ?? []).map((n) => [n.id, n.title] as [string, string])} onChange={(id) => onChange({ kind: 'news', id })} />
      ) : null}
      {value.kind === 'url' ? (
        <input class="adm-input" aria-label="站外链接" placeholder="https://…" value={value.url} onInput={(e) => onChange({ kind: 'url', url: (e.target as HTMLInputElement).value.trim() })} />
      ) : null}
      {fixLink(value) ? null : <span class="adm-err">这个去处打不开</span>}
    </div>
  );
}

/** 配图：不要、用局面代码画棋盘、上传图片 */
function PictureEditor({ value, onChange, n }: { value: HomePicture | null; onChange: (p: HomePicture | null) => void; n: Notices }) {
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'none' | HomePicture['kind']>(value?.kind ?? 'none');
  const opts: ['none' | HomePicture['kind'], string][] = [['none', '不要'], ['board', '用局面画棋盘'], ['art', '站内插画'], ['image', '上传图片']];
  return (
    <div class="adm-home-pic">
      <Select
        label="配图"
        value={mode}
        options={opts}
        onChange={(k) => {
          setMode(k);
          if (k === 'none') onChange(null);
          if (k === 'board') onChange({ kind: 'board', code: value?.kind === 'board' ? value.code : 'h8i9j8' });
          if (k === 'art') onChange({ kind: 'art', name: 'master' });
        }}
      />
      {mode === 'board' && value?.kind === 'board' ? (
        <span class="adm-home-pic-row">
          <input class="adm-input" aria-label="局面代码" placeholder="如 h8i9j8" value={value.code} onInput={(e) => onChange({ kind: 'board', code: (e.target as HTMLInputElement).value })} />
          <HomeBoard code={value.code} size={56} />
        </span>
      ) : null}
      {mode === 'art' && value?.kind === 'art' ? (
        <span class="adm-home-pic-row">
          <Select label="插画" value={value.name} options={Object.entries(HOME_ART) as [HomeArtName, string][]} onChange={(name) => onChange({ kind: 'art', name })} />
          <HomePictureView picture={value} size={56} />
        </span>
      ) : null}
      {mode === 'image' ? (
        <span class="adm-home-pic-row">
          {value?.kind === 'image' ? <img class="adm-home-img" src={homeImageUrl(value.file)} alt="" /> : <span class="adm-hint">png、jpg、webp，最大 400 KB</span>}
          <label class={`adm-btn adm-btn-sm${busy ? ' disabled' : ''}`}>
            {busy ? '上传中…' : value?.kind === 'image' ? '换图片' : '选图片'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              disabled={busy}
              onChange={(e) => {
                const el = e.target as HTMLInputElement;
                const f = el.files?.[0];
                if (!f) return;
                setBusy(true);
                void uploadImage(f, n).then((file) => {
                  setBusy(false);
                  el.value = '';
                  if (file) onChange({ kind: 'image', file });
                });
              }}
            />
          </label>
        </span>
      ) : null}
    </div>
  );
}

export function Times({ start, end, onChange }: { start: number | null; end: number | null; onChange: (s: number | null, e: number | null) => void }) {
  return (
    <>
      <Field label="上架时间" hint="不填就马上上架">
        <input class="adm-input" type="datetime-local" value={toLocal(start)} onInput={(e) => onChange(fromLocal((e.target as HTMLInputElement).value), end)} />
      </Field>
      <Field label="下架时间" hint="不填就一直放着">
        <input class="adm-input" type="datetime-local" value={toLocal(end)} onInput={(e) => onChange(start, fromLocal((e.target as HTMLInputElement).value))} />
      </Field>
    </>
  );
}

function useAdminNews(n: Notices): [NewsItem[] | null, (items: NewsItem[]) => void] {
  const [items, setItems] = useState<NewsItem[] | null>(null);
  useEffect(() => {
    void call<{ items: NewsItem[] }>('GET', '/api/manage/news').then((r) => {
      if (r.status === 401) n.onOut();
      setItems(r.ok ? r.data.items : []);
    });
  }, []);
  return [items, setItems];
}

const badgeOpts = Object.entries(HOME_BADGE_NAMES) as [HomeBadge, string][];

/** 轮播大图 */
export function HomeCarouselForm({ c, set, notices }: FormProps & { notices: Notices }) {
  const items = c.home.carousel.items;
  const [open, setOpen] = useState<string | null>(null);
  const [news] = useAdminNews(notices);
  const up = (i: number, f: (x: CarouselItem) => void) => set((x) => f(x.home.carousel.items[i]!));
  return (
    <Card title={`轮播大图（${items.length} / ${HOME_LIMITS.carouselItems}）`} note="按住 ≡ 上下拖，首页按这个顺序轮播；没到上架时间、过了下架时间的自动不显示。改完点右上角「保存」。">
      <div class="adm-form">
        <Field label="自动切换间隔" hint="0 = 不自动切；玩家手机开了「减少动态」也不自动切">
          <Num label="自动切换间隔" value={c.home.carousel.intervalSeconds} lo={0} hi={HOME_LIMITS.maxInterval} unit="秒" onChange={(v) => set((x) => (x.home.carousel.intervalSeconds = v))} />
        </Field>
      </div>
      <div class="adm-home-list">
        {items.map((it, i) => {
          const st = when(it.startAt, it.endAt);
          return (
            <div key={it.id} class="adm-home-item" data-sort-row>
              <div class="adm-home-row">
                <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.home.carousel.items, a, b))} label={it.title} />
                <span class={`adm-home-thumb hc-${it.theme}`} aria-hidden="true" />
                <span class="adm-home-main">
                  <b>{it.title}</b>
                  <span class="adm-hint">{it.sub}</span>
                </span>
                {it.badge !== 'none' ? <span class="badge-new">{HOME_BADGE_NAMES[it.badge]}</span> : null}
                <Status {...(it.enabled ? st : { text: '已下架', kind: 'off' as const })} />
                <Toggle on={it.enabled} label="上架" onChange={(v) => up(i, (x) => (x.enabled = v))} />
                <button class="adm-btn adm-btn-sm" aria-expanded={open === it.id} onClick={() => setOpen(open === it.id ? null : it.id)}>
                  {open === it.id ? '收起' : '编辑'}
                </button>
              </div>
              {open === it.id ? (
                <div class="adm-form adm-home-edit">
                  <Field label="标题">
                    <input class="adm-input" maxLength={HOME_LIMITS.title} value={it.title} onInput={(e) => up(i, (x) => (x.title = (e.target as HTMLInputElement).value))} />
                  </Field>
                  <Field label="一句话" hint="可以换行写两行">
                    <textarea class="adm-input" rows={2} maxLength={HOME_LIMITS.sub} value={it.sub} onInput={(e) => up(i, (x) => (x.sub = (e.target as HTMLTextAreaElement).value))} />
                  </Field>
                  <Field label="小标签" hint="左上角，比如「新玩法」；空就不显示">
                    <input class="adm-input" maxLength={HOME_LIMITS.tag} value={it.tag} onInput={(e) => up(i, (x) => (x.tag = (e.target as HTMLInputElement).value))} />
                  </Field>
                  <Field label="按钮文字" hint="空就不画按钮，整张可点">
                    <input class="adm-input" maxLength={HOME_LIMITS.button} value={it.button} onInput={(e) => up(i, (x) => (x.button = (e.target as HTMLInputElement).value))} />
                  </Field>
                  <Field label="角标" hint="「新」在玩家点开过一次后就不显示">
                    <Select label="角标" value={it.badge} options={badgeOpts} onChange={(v) => up(i, (x) => (x.badge = v))} />
                  </Field>
                  <Field label="底色">
                    <Select label="底色" value={it.theme} options={Object.entries(HOME_THEMES) as [HomeTheme, string][]} onChange={(v) => up(i, (x) => (x.theme = v))} />
                  </Field>
                  <Field label="配图" wide group>
                    <PictureEditor value={it.picture} n={notices} onChange={(p) => up(i, (x) => (x.picture = p))} />
                  </Field>
                  <Field label="点了去哪" wide group>
                    <LinkEditor site={c} value={it.link} news={news} onChange={(l) => up(i, (x) => (x.link = l))} />
                  </Field>
                  <Times start={it.startAt} end={it.endAt} onChange={(s, e) => up(i, (x) => ((x.startAt = s), (x.endAt = e)))} />
                  <div>
                    <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => set((x) => x.home.carousel.items.splice(i, 1))}>删除这张</button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div class="adm-card-foot flat">
        <button
          class="adm-btn"
          disabled={items.length >= HOME_LIMITS.carouselItems}
          onClick={() => {
            const id = newId('c');
            set((x) => x.home.carousel.items.unshift({ id, enabled: false, tag: '', title: '新的一张', sub: '', button: '去看看', badge: 'new', picture: null, theme: 'walnut', link: { kind: 'page', target: 'battle' }, audience: FULL, startAt: null, endAt: null }));
            setOpen(id);
          }}
        >
          ＋ 新加一张
        </button>
        <span class="adm-hint">新加的先是下架的，填好再打开「上架」。</span>
      </div>
    </Card>
  );
}

/** 快捷入口 */
export function HomeQuickForm({ c, set, notices }: FormProps & { notices: Notices }) {
  const items = c.home.quick;
  const [open, setOpen] = useState<string | null>(null);
  const [news] = useAdminNews(notices);
  const up = (i: number, f: (x: QuickEntry) => void) => set((x) => f(x.home.quick[i]!));
  return (
    <>
    <Card title="练习页入口" note="关掉的不显示；分享出去的链接照样能打开。">
      <div class="adm-form">
        {PRACTICE_ENTRIES.map((k) => (
          <Switch key={k} label={WEB_FEATURES[k]} on={c.web.features[k]} onChange={(v) => set((x) => (x.web.features[k] = v))} />
        ))}
      </div>
    </Card>
    <Card title={`快捷入口（${items.length}）`} note={`首页一行 4 个，最多显示 ${QUICK_MAX} 个（两行），多的不显示。按住 ≡ 上下拖排顺序，首页从左到右、从上到下。改完点右上角「保存」。`}>
      <div class="adm-home-list">
        {items.map((q, i) => (
          <div key={q.id} class="adm-home-item" data-sort-row>
            <div class="adm-home-row">
              <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.home.quick, a, b))} label={q.name} />
              <span class="adm-home-icon">{q.icon.kind === 'image' ? <img src={homeImageUrl(q.icon.file)} alt="" /> : <QuickIconSvg name={q.icon.name} size={22} />}</span>
              <span class="adm-home-main">
                <b>{q.name}</b>
                <span class="adm-hint">{i >= QUICK_MAX ? '排在第 8 个以后，首页不显示' : ''}</span>
              </span>
              <Toggle on={q.enabled} label="上架" onChange={(v) => up(i, (x) => (x.enabled = v))} />
              <button class="adm-btn adm-btn-sm" aria-expanded={open === q.id} onClick={() => setOpen(open === q.id ? null : q.id)}>
                {open === q.id ? '收起' : '编辑'}
              </button>
            </div>
            {open === q.id ? (
              <div class="adm-form adm-home-edit">
                <Field label="名字" hint={`最多 ${HOME_LIMITS.quickName} 个字`}>
                  <input class="adm-input" maxLength={HOME_LIMITS.quickName} value={q.name} onInput={(e) => up(i, (x) => (x.name = (e.target as HTMLInputElement).value))} />
                </Field>
                <Field label="右上角">
                  <Select label="右上角" value={q.corner} options={[['none', '不加'], ['dot', '红点'], ['new', '「新」（点过就不显示）']]} onChange={(v) => up(i, (x) => (x.corner = v))} />
                </Field>
                <Field label="图标" wide group>
                  <div class="adm-home-icons">
                    {(Object.keys(QUICK_ICONS) as QuickIcon[]).map((k) => (
                      <button key={k} type="button" class={`adm-home-icon-pick${q.icon.kind === 'builtin' && q.icon.name === k ? ' on' : ''}`} aria-pressed={q.icon.kind === 'builtin' && q.icon.name === k} aria-label={QUICK_ICONS[k]} onClick={() => up(i, (x) => (x.icon = { kind: 'builtin', name: k }))}>
                        <QuickIconSvg name={k} size={22} />
                      </button>
                    ))}
                    <label class="adm-btn adm-btn-sm">
                      上传
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        hidden
                        onChange={(e) => {
                          const el = e.target as HTMLInputElement;
                          const f = el.files?.[0];
                          if (f) void uploadImage(f, notices).then((file) => file && up(i, (x) => (x.icon = { kind: 'image', file })));
                          el.value = '';
                        }}
                      />
                    </label>
                  </div>
                </Field>
                <Field label="点了去哪" wide group>
                  <LinkEditor site={c} value={q.link} news={news} onChange={(l) => up(i, (x) => (x.link = l))} />
                </Field>
                <div>
                  <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => set((x) => x.home.quick.splice(i, 1))}>删除这个</button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div class="adm-card-foot flat">
        <button
          class="adm-btn"
          disabled={items.length >= HOME_LIMITS.quickItems}
          onClick={() => {
            const id = newId('q');
            set((x) => x.home.quick.push({ id, enabled: true, name: '新入口', icon: { kind: 'builtin', name: 'spark' }, link: { kind: 'page', target: 'battle' }, corner: 'none', audience: FULL }));
            setOpen(id);
          }}
        >
          ＋ 新加一个
        </button>
      </div>
    </Card>
    </>
  );
}

const blankNews = (): Omit<NewsItem, 'id' | 'sort' | 'createdAt' | 'updatedAt'> => ({
  enabled: false,
  category: 'feature',
  title: '',
  summary: '',
  cover: null,
  open: 'body',
  body: '',
  button: null,
  link: null,
  badge: 'new',
  audience: FULL,
  publishAt: Date.now(),
});

/** 资讯：首页显示几条和分类跟着「保存」走；每条资讯单独存 */
export function HomeNewsForm({ c, set, notices }: FormProps & { notices: Notices }) {
  const [items, setItems] = useAdminNews(notices);
  const [edit, setEdit] = useState<(Partial<NewsItem> & ReturnType<typeof blankNews>) | null>(null);
  const [busy, setBusy] = useState(false);
  const cats = c.home.news.categories;

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = edit.id ? await call<{ item: NewsItem }>('PUT', `/api/manage/news/${edit.id}`, edit) : await call<{ item: NewsItem }>('POST', '/api/manage/news', edit);
    setBusy(false);
    if (r.status === 401) return notices.onOut();
    if (!r.ok) return notices.onError(r.data.error ?? '保存失败');
    const got = r.data.item;
    setItems(edit.id ? (items ?? []).map((x) => (x.id === got.id ? got : x)) : [got, ...(items ?? [])]);
    setEdit(null);
    notices.onOk('这条资讯存好了');
  };
  const remove = async (id: string) => {
    if (!confirm('删掉这条资讯？')) return;
    const r = await call('DELETE', `/api/manage/news/${id}`);
    if (r.status === 401) return notices.onOut();
    setItems((items ?? []).filter((x) => x.id !== id));
  };
  const move = (a: number, b: number) => {
    const list = [...(items ?? [])];
    moveItem(list, a, b);
    setItems(list);
    void call<{ items: NewsItem[] }>('POST', '/api/manage/news/order', { ids: list.map((x) => x.id) }).then((r) => r.status === 401 && notices.onOut());
  };
  /** 跳转没填对就先不让存 */
  const shownLink = edit?.open === 'link' ? edit.link : edit?.button?.link;
  const badLink = !!shownLink && !fixLink(shownLink);
  const catName = (k: string) => cats.find((x) => x.key === k)?.name ?? k;

  return (
    <>
      <Card title="首页显示" note="这两项跟着右上角「保存」走。">
        <div class="adm-form">
          <Field label="首页显示几条" hint="其余在「全部」里">
            <Num label="首页显示几条" value={c.home.news.homeCount} lo={0} hi={HOME_LIMITS.maxHomeCount} unit="条" onChange={(v) => set((x) => (x.home.news.homeCount = v))} />
          </Field>
        </div>
        <div class="adm-home-list">
          {cats.map((cat, i) => (
            <div key={cat.key} class="adm-home-row" data-sort-row>
              <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.home.news.categories, a, b))} label={cat.name} />
              <span class={`news-cat news-cat-${cat.color}`}>{cat.name}</span>
              <input class="adm-input" aria-label="分类名字" maxLength={HOME_LIMITS.categoryName} value={cat.name} onInput={(e) => set((x) => (x.home.news.categories[i]!.name = (e.target as HTMLInputElement).value))} />
              <Select label="颜色" value={cat.color} options={Object.entries(NEWS_COLORS) as [NewsColor, string][]} onChange={(v) => set((x) => (x.home.news.categories[i]!.color = v))} />
              <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => set((x) => x.home.news.categories.splice(i, 1))}>删除</button>
            </div>
          ))}
        </div>
        <div class="adm-card-foot flat">
          <button class="adm-btn" disabled={cats.length >= HOME_LIMITS.categories} onClick={() => set((x) => x.home.news.categories.push({ key: newId('k'), name: '新分类', color: 'outline' }))}>
            ＋ 加一个分类
          </button>
        </div>
      </Card>

      <Card title={`资讯（${items?.length ?? '…'} 条）`} note="新加的排在最前；按住 ≡ 上下拖调顺序，松手就存。没到发布时间的玩家看不到。每条点「存这条」单独保存。">
        <div class="adm-home-list">
          {items === null ? <span class="adm-hint">加载中…</span> : null}
          {(items ?? []).map((n, i) => {
            const st = !n.enabled ? { text: '草稿', kind: 'off' as const } : n.publishAt > Date.now() ? { text: `${toLocal(n.publishAt).replace('T', ' ')} 发布`, kind: 'wait' as const } : { text: '已发布', kind: 'on' as const };
            return (
              <div key={n.id} class="adm-home-row" data-sort-row>
                <DragHandle index={i} onMove={move} label={n.title} />
                <span class="adm-tag">{catName(n.category)}</span>
                <span class="adm-home-main">
                  <b>{n.title}</b>
                  <span class="adm-hint">{n.open === 'link' ? '直接跳转' : '看正文'}</span>
                </span>
                <Status {...st} />
                <button class="adm-btn adm-btn-sm" onClick={() => setEdit({ ...n })}>编辑</button>
                <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => void remove(n.id)}>删除</button>
              </div>
            );
          })}
        </div>
        <div class="adm-card-foot flat">
          <button class="adm-btn" onClick={() => setEdit({ ...blankNews(), category: cats[0]?.key ?? 'feature' })}>＋ 新加一条</button>
        </div>
      </Card>

      {edit ? (
        <Card title={edit.id ? `编辑：${edit.title}` : '新加一条资讯'}>
          <div class="adm-form">
            <Field label="分类">
              <Select label="分类" value={edit.category} options={cats.map((x) => [x.key, x.name] as [string, string])} onChange={(v) => setEdit({ ...edit, category: v })} />
            </Field>
            <Field label="标题" hint={`最多 ${HOME_LIMITS.newsTitle} 字`}>
              <input class="adm-input" maxLength={HOME_LIMITS.newsTitle} value={edit.title} onInput={(e) => setEdit({ ...edit, title: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="摘要" hint="「全部」列表里标题下面一行">
              <input class="adm-input" maxLength={HOME_LIMITS.newsSummary} value={edit.summary} onInput={(e) => setEdit({ ...edit, summary: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="角标">
              <Select label="角标" value={edit.badge} options={badgeOpts} onChange={(v) => setEdit({ ...edit, badge: v })} />
            </Field>
            <Field label="封面" wide group>
              <PictureEditor value={edit.cover} n={notices} onChange={(p) => setEdit({ ...edit, cover: p })} />
            </Field>
            <Field label="点了">
              <Select label="点了" value={edit.open} options={[['body', '看正文'], ['link', '直接跳转']]} onChange={(v) => setEdit({ ...edit, open: v, link: v === 'link' ? (edit.link ?? { kind: 'page', target: 'battle' }) : edit.link })} />
            </Field>
            {edit.open === 'link' && edit.link ? (
              <Field label="跳到哪" wide group>
                <LinkEditor site={c} value={edit.link} news={items} onChange={(l) => setEdit({ ...edit, link: l })} />
              </Field>
            ) : (
              <Field label="正文" wide hint="空一行分段；**两个星号** 加粗；单独一行写 [棋盘 局面代码] 插小棋盘图解，[图片 文件名] 插上传的图片">
                <textarea class="adm-input" rows={8} maxLength={HOME_LIMITS.newsBody} value={edit.body} onInput={(e) => setEdit({ ...edit, body: (e.target as HTMLTextAreaElement).value })} />
              </Field>
            )}
            {edit.open === 'body' ? (
              <Field label="底部按钮" wide group>
                <div class="adm-home-link">
                  <input class="adm-input" aria-label="底部按钮文字" maxLength={HOME_LIMITS.button} placeholder="不填就没有按钮" value={edit.button?.text ?? ''} onInput={(e) => {
                    const text = (e.target as HTMLInputElement).value;
                    setEdit({ ...edit, button: text ? { text, link: edit.button?.link ?? { kind: 'page', target: 'battle' } } : null });
                  }} />
                  {edit.button ? <LinkEditor site={c} value={edit.button.link} news={items} onChange={(l) => setEdit({ ...edit, button: { text: edit.button!.text, link: l } })} /> : null}
                </div>
              </Field>
            ) : null}
            <Field label="发布时间" hint="到这个时间才对玩家显示">
              <input class="adm-input" type="datetime-local" value={toLocal(edit.publishAt)} onInput={(e) => setEdit({ ...edit, publishAt: fromLocal((e.target as HTMLInputElement).value) ?? Date.now() })} />
            </Field>
            <Field label="上架">
              <Toggle on={edit.enabled} label="上架" onChange={(v) => setEdit({ ...edit, enabled: v })} />
            </Field>
          </div>
          <div class="adm-card-foot flat">
            <button class="adm-btn adm-btn-primary" disabled={busy || !edit.title.trim() || badLink} onClick={() => void save()}>
              {busy ? '保存中…' : '存这条'}
            </button>
            <button class="adm-btn" onClick={() => setEdit(null)}>取消</button>
          </div>
        </Card>
      ) : null}
    </>
  );
}
