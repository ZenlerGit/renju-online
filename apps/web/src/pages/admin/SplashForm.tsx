import { useState } from 'preact/hooks';
import { SPLASH_FITS, SPLASH_KINDS, SPLASH_LIMITS, splashExt, splashFileUrl, type SplashFit, type SplashItem } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { newId, Status, Times, when } from './HomeForms.tsx';
import { Card, Field, Num, Select, Switch, Toggle, type FormProps, type Notices } from './kit.tsx';

/** 后台「内容 → 开屏」：安卓 App 打开时放什么（docs/规划-安卓开屏.md） */

async function upload(f: File, n: Notices): Promise<string | null> {
  if (f.size > SPLASH_LIMITS.bytes) {
    n.onError(`“${f.name}”太大了，最多 2 MB`);
    return null;
  }
  const r = await fetch('/api/manage/splash-file', { method: 'POST', credentials: 'same-origin', body: f }).catch(() => null);
  if (r?.status === 401) return n.onOut(), null;
  const d = (await r?.json().catch(() => null)) as { file?: string; error?: string } | null;
  if (!r?.ok || !d?.file) return n.onError(d?.error ?? '没传上去，再试一次'), null;
  return d.file;
}

function PickFile({ text, notices, onFile }: { text: string; notices: Notices; onFile: (file: string, name: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <label class={`adm-btn adm-btn-sm${busy ? ' disabled' : ''}`}>
      {busy ? '上传中…' : text}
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
          void upload(f, notices).then((file) => {
            setBusy(false);
            el.value = '';
            if (file) onFile(file, f.name.replace(/\.[^.]+$/, '').slice(0, SPLASH_LIMITS.name));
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
  const first = items.find((x) => x.enabled && !(x.startAt && x.startAt > now) && !(x.endAt && x.endAt <= now));
  return (
    <Card title={`开屏（${items.length} / ${SPLASH_LIMITS.items}）`} note="App 放最上面那条正在上架的，都没有就放自带的。玩家打开一次 App 会下好新的，再下次打开看到。">
      <div class="adm-home-list">
        {items.map((it, i) => {
          const st = when(it.startAt, it.endAt);
          return (
            <div key={it.id} class="adm-home-item" data-sort-row>
              <div class="adm-home-row">
                <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.splash.items, a, b))} label={it.name} />
                <Preview it={it} />
                <span class="adm-home-main">
                  <b>{it.name || '没起名'}</b>
                  <span class="adm-hint">{SPLASH_KINDS[splashExt(it.file)].name}</span>
                </span>
                <Status {...(!it.enabled ? { text: '已下架', kind: 'off' as const } : it === first ? { text: '正在放', kind: 'on' as const } : st.kind === 'on' ? { text: '排队', kind: 'wait' as const } : st)} />
                <Toggle on={it.enabled} label="上架" onChange={(v) => up(i, (x) => (x.enabled = v))} />
                <button class="adm-btn adm-btn-sm" aria-expanded={open === it.id} onClick={() => setOpen(open === it.id ? null : it.id)}>
                  {open === it.id ? '收起' : '编辑'}
                </button>
              </div>
              {open === it.id ? (
                <div class="adm-form adm-home-edit">
                  <Field label="名字" hint="只在后台看">
                    <input class="adm-input" maxLength={SPLASH_LIMITS.name} value={it.name} onInput={(e) => up(i, (x) => (x.name = e.currentTarget.value))} />
                  </Field>
                  <Field label="文件" group>
                    <PickFile text="换文件" notices={notices} onFile={(file) => up(i, (x) => (x.file = file))} />
                  </Field>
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
      <div class="adm-card-foot flat">
        {items.length < SPLASH_LIMITS.items ? (
          <PickFile
            text="＋ 传一个"
            notices={notices}
            onFile={(file, name) => {
              const id = newId('s');
              set((x) => x.splash.items.unshift({ id, name, enabled: false, file, seconds: ['png', 'jpg', 'webp'].includes(splashExt(file)) ? 3 : SPLASH_LIMITS.maxSeconds, skippable: true, fit: 'cover', color: '#1C1B19', startAt: null, endAt: null }));
              setOpen(id);
            }}
          />
        ) : null}
        <span class="adm-hint">图片、动图、MP4（没有声音）、Lottie，最大 2 MB。竖屏 1080×2400 左右，重要的内容放中间。</span>
      </div>
    </Card>
  );
}
