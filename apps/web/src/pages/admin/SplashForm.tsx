import { useState } from 'preact/hooks';
import { SPLASH_BUILTIN, SPLASH_FITS, SPLASH_KINDS, SPLASH_LIMITS, builtinSplash, isBuiltinSplash, splashExt, splashFileUrl, splashNow, splashOnWeb, splashWebPlay, type SplashAnim, type SplashFit, type SplashItem } from '@renju/core';
import { preview } from '../../splash.ts';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { newId, Status, Times, when } from './HomeForms.tsx';
import { Card, Field, Num, Select, Switch, Toggle, type FormProps, type Notices } from './kit.tsx';

/** 后台「内容 → 首页与开屏」：App 和网页打开时放什么（docs/规划-安卓开屏.md） */

type Uploaded = { file: string; anim: SplashAnim | null };

/** 视频服务器会顺便转好动图给网页放；转不出来照样能在 App 里放，只提示一下 */
async function upload(f: File, n: Notices): Promise<Uploaded | null> {
  if (f.size > SPLASH_LIMITS.bytes) {
    n.onError(`“${f.name}”太大了，最多 2 MB`);
    return null;
  }
  const r = await fetch('/api/manage/splash-file', { method: 'POST', credentials: 'same-origin', body: f }).catch(() => null);
  if (r?.status === 401) return n.onOut(), null;
  const d = (await r?.json().catch(() => null)) as { file?: string; anim?: SplashAnim | null; animError?: string; error?: string } | null;
  if (!r?.ok || !d?.file) return n.onError(d?.error ?? '没传上去，再试一次'), null;
  if (d.animError) n.onError(d.animError);
  return { file: d.file, anim: d.anim ?? null };
}

function PickFile({ text, notices, onFile }: { text: string; notices: Notices; onFile: (up: Uploaded, name: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <label class={`adm-btn adm-btn-sm${busy ? ' disabled' : ''}`}>
      {busy ? '上传中…（视频要转动图，十几秒）' : text}
      <input
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.json,.lottie"
        hidden
        disabled={busy}
        onChange={(e) => {
          const el = e.currentTarget;
          const f = el.files?.[0];
          if (!f) return;
          setBusy(true);
          void upload(f, notices).then((up) => {
            setBusy(false);
            el.value = '';
            if (up) onFile(up, f.name.replace(/\.[^.]+$/, '').slice(0, SPLASH_LIMITS.name));
          });
        }}
      />
    </label>
  );
}

/** 小手机框里看效果；Lottie 这里不放，在手机上看 */
function Preview({ it }: { it: SplashItem }) {
  const ext = splashExt(it.file);
  const style = { objectFit: it.fit };
  const src = splashFileUrl(it.file);
  return (
    <span class="adm-splash" style={{ background: it.color }}>
      {ext === 'mp4' ? <video src={src} style={style} autoPlay muted loop playsInline /> : ext === 'json' || ext === 'lottie' ? <i>Lottie</i> : <img src={src} style={style} alt="" />}
    </span>
  );
}

export function SplashForm({ c, set, notices }: FormProps & { notices: Notices }) {
  const items = c.splash.items;
  const [open, setOpen] = useState<string | null>(null);
  const up = (i: number, f: (x: SplashItem) => void) => set((x) => f(x.splash.items[i]!));
  const now = Date.now();
  const firstApp = splashNow(items.filter((x) => x.app), now);
  const firstWeb = splashNow(items.filter((x) => x.web), now);
  return (
    <Card title={`开屏（${items.length} / ${SPLASH_LIMITS.items}）`} note="各放开着的里面最上面那条。App 里只放 App 的，不会放两次；网页打开或刷新首页时放。换了以后网页马上是新的，App 要先打开一次下好，再下次看到。">
      <div class="adm-home-list">
        {items.map((it, i) => {
          const st = when(it.startAt, it.endAt);
          const on = [it === firstApp && 'App', it === firstWeb && '网页'].filter(Boolean).join('、');
          const builtin = isBuiltinSplash(it.file);
          const web = splashWebPlay(it);
          return (
            <div key={it.id} class="adm-home-item" data-sort-row>
              <div class="adm-home-row">
                <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.splash.items, a, b))} label={it.name} />
                <Preview it={it} />
                <span class="adm-home-main">
                  <b>{it.name || '没起名'}</b>
                  <span class="adm-hint">{builtin ? `自带 · ${SPLASH_BUILTIN.find((x) => x.file === it.file)!.sound}` : SPLASH_KINDS[splashExt(it.file)].name}</span>
                </span>
                <Status {...(!it.app && !it.web ? { text: '已关', kind: 'off' as const } : on ? { text: `${on}在放`, kind: 'on' as const } : st.kind === 'on' ? { text: '排队', kind: 'wait' as const } : st)} />
                <button class="adm-btn adm-btn-sm" aria-expanded={open === it.id} onClick={() => setOpen(open === it.id ? null : it.id)}>
                  {open === it.id ? '收起' : '编辑'}
                </button>
              </div>
              <div class="adm-splash-where">
                {web ? <button class="adm-btn adm-btn-sm" onClick={() => preview(web)}>▶ 看网页效果</button> : null}
                <label>App <Toggle on={it.app} label="App 里放" onChange={(v) => up(i, (x) => (x.app = v))} /></label>
                {web ? <label>网页 <Toggle on={it.web} label="网页里放" onChange={(v) => up(i, (x) => (x.web = v))} /></label> : <span class="adm-hint">{splashExt(it.file) === 'mp4' ? '这条视频没转出动图，网页放不了' : '网页放不了 Lottie'}</span>}
                {web && splashExt(it.file) === 'mp4' ? <span class="adm-hint">网页放同一段画面的动图，没声音</span> : null}
              </div>
              {open === it.id ? (
                <div class="adm-form adm-home-edit">
                  <Field label="名字" hint="只在后台看">
                    <input class="adm-input" maxLength={SPLASH_LIMITS.name} value={it.name} onInput={(e) => up(i, (x) => (x.name = e.currentTarget.value))} />
                  </Field>
                  {builtin ? (
                    <Field label="落子声" hint="只有 App 出声，浏览器只能静音放">
                      <Select label="落子声" value={it.file} options={SPLASH_BUILTIN.map((x): [string, string] => [x.file, x.sound])} onChange={(v) => up(i, (x) => (x.file = v))} />
                    </Field>
                  ) : (
                    <Field label="文件" group>
                      <PickFile text="换文件" notices={notices} onFile={({ file, anim }) => up(i, (x) => ((x.file = file), (x.anim = anim), (x.web &&= splashOnWeb(x))))} />
                    </Field>
                  )}
                  <Field label="放多久" hint="动画和视频放完就结束，最多放这么久">
                    <Num label="放多久" value={it.seconds} lo={SPLASH_LIMITS.minSeconds} hi={SPLASH_LIMITS.maxSeconds} step={0.5} unit="秒" onChange={(v) => up(i, (x) => (x.seconds = v))} />
                  </Field>
                  <Switch label="可以跳过" on={it.skippable} onChange={(v) => up(i, (x) => (x.skippable = v))} />
                  <Field label="怎么铺">
                    <Select label="怎么铺" value={it.fit} options={Object.entries(SPLASH_FITS) as [SplashFit, string][]} onChange={(v) => up(i, (x) => (x.fit = v))} />
                  </Field>
                  <Field label="底色">
                    <input class="adm-input" type="color" value={it.color} onInput={(e) => up(i, (x) => (x.color = e.currentTarget.value))} />
                  </Field>
                  <Times start={it.startAt} end={it.endAt} onChange={(s, e) => up(i, (x) => ((x.startAt = s), (x.endAt = e)))} />
                  <div>
                    <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => set((x) => x.splash.items.splice(i, 1))}>删除</button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <Switch label="App 按两次返回退出后再放" hint="App 里退到头连按两次返回退出，下次打开放开屏；关了按返回只切到后台、下次接着看。按 Home、切走不放，划掉后台本来就放" on={c.splash.backExit} onChange={(v) => set((x) => (x.splash.backExit = v))} />
      <Switch label="分享链接也放开屏" hint="网页里除了首页，打开房间、题目这些分享链接也放；点链接进来的人多半想直接进去，默认关" on={c.splash.share} onChange={(v) => set((x) => (x.splash.share = v))} />
      <div class="adm-card-foot flat">
        {items.length < SPLASH_LIMITS.items ? (
          <>
          <button
            class="adm-btn adm-btn-sm"
            onClick={() => {
              const it = { ...builtinSplash(newId('s')), app: false, web: false };
              set((x) => x.splash.items.unshift(it));
              setOpen(it.id);
            }}
          >
            ＋ 自带的 3D 落子
          </button>
          <PickFile
            text="＋ 传一个"
            notices={notices}
            onFile={({ file, anim }, name) => {
              const id = newId('s');
              set((x) => x.splash.items.unshift({ id, name, app: false, web: false, anim, file, seconds: ['png', 'jpg', 'webp'].includes(splashExt(file)) ? 3 : SPLASH_LIMITS.maxSeconds, skippable: true, fit: 'cover', color: '#1C1B19', startAt: null, endAt: null }));
              setOpen(id);
            }}
          />
          </>
        ) : null}
        <span class="adm-hint">图片、动图、MP4、Lottie，最大 2 MB。网页只放图片和动图：传视频时服务器自动转一份动图给网页放，视频和声音只在 App 里放。竖屏 1080×2400 左右，重要的内容放中间。</span>
      </div>
    </Card>
  );
}
