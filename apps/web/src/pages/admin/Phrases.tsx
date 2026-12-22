import { useState } from 'preact/hooks';
import { MAX_QUICK_PHRASES, FX_SWITCHES, type FxSwitch, MAX_QUICK_PHRASE_LEN, VOICE_MAX_BYTES, voiceUrl, type SiteConfig, COMMON_PHRASE_GROUP } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { call, Toggle, Field } from './shared.tsx';

/** 快捷语、语音和文字设置 */

// ---------- 文案 ----------

export let previewAudio: HTMLAudioElement | null = null;

export function preview(file: string): void {
  previewAudio?.pause();
  previewAudio = new Audio(voiceUrl(file));
  void previewAudio.play().catch(() => {});
}

export function readDataUrl(f: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(f);
  });
}

/** 文件名去掉扩展名，当作快捷语原文（批量上传用） */
export const baseName = (n: string) => n.replace(/\.[^.]+$/, '').trim();

export function PhrasesForm({ c, set, onError, onOut }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void; onError: (t: string) => void; onOut: () => void }) {
  const list = c.chat.phrases;
  const [busy, setBusy] = useState<number | 'bulk' | null>(null);
  const len = (s: string) => [...s].length;

  const upload = async (f: File): Promise<string | null> => {
    if (f.size > VOICE_MAX_BYTES) {
      onError(`“${f.name}”太大了，最多 700 KB（导出成 mp3 一般只有几十 KB）`);
      return null;
    }
    const r = await call<{ voice: string }>('POST', '/api/manage/voice', { data: await readDataUrl(f) });
    if (r.status === 401) {
      onOut();
      return null;
    }
    if (!r.ok) {
      onError(`“${f.name}”：${r.data.error ?? '上传失败'}`);
      return null;
    }
    return r.data.voice;
  };

  const pickOne = async (i: number, f: File | undefined) => {
    if (!f) return;
    setBusy(i);
    const v = await upload(f);
    setBusy(null);
    if (v) {
      set((x) => (x.chat.phrases[i]!.voice = v));
      preview(v);
    }
  };

  // 一次选多个文件：文件名就是快捷语原文，对得上的配上语音，对不上的新加一句
  const pickMany = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('bulk');
    const got: [string, string][] = [];
    for (const f of Array.from(files)) {
      const v = await upload(f);
      if (v) got.push([baseName(f.name), v]);
    }
    setBusy(null);
    if (!got.length) return;
    set((x) => {
      for (const [text, voice] of got) {
        const hit = x.chat.phrases.find((p) => p.text === text);
        if (hit) hit.voice = voice;
        else if (x.chat.phrases.length < MAX_QUICK_PHRASES && text && len(text) <= MAX_QUICK_PHRASE_LEN) x.chat.phrases.push({ text, voice });
      }
    });
  };

  const move = (i: number, j: number) => set((x) => moveItem(x.chat.phrases, i, j));
  const groups = [...new Set([COMMON_PHRASE_GROUP, ...list.map((p) => p.group || COMMON_PHRASE_GROUP)])];

  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">特效总开关</h2>
        <p class="small muted">关掉的全站都没有：道具、表情服务器直接拒绝，其他各项房间里不显示、玩家自己也打不开。保存后马上生效（快捷语语音、弹幕、气泡等对已打开的页面刷新后生效）。</p>
        <div class="adm-form">
          {(Object.keys(FX_SWITCHES) as FxSwitch[]).map((k) => (
            <Field key={k} label={FX_SWITCHES[k]}>
              <Toggle on={c.fx[k]} label={FX_SWITCHES[k]} onChange={(v) => set((x) => (x.fx[k] = v))} />
            </Field>
          ))}
        </div>
      </section>
      <section class="adm-card adm-pad">
        <div class="adm-row-between">
          <h2 class="adm-h2">快捷短语（{list.length} / {MAX_QUICK_PHRASES}）</h2>
          <label class={`adm-btn${busy === 'bulk' ? ' disabled' : ''}`}>
            {busy === 'bulk' ? '上传中…' : '批量上传语音'}
            <input type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a" multiple hidden disabled={busy !== null} onChange={(e) => { const el = e.target as HTMLInputElement; void pickMany(el.files).then(() => (el.value = '')); }} />
          </label>
        </div>
        <div class="adm-form">
          <Field label="语音播放间隔（秒）" hint="同一个人发的语音，间隔这么久才会再放一次；0 表示不限">
            <input class="adm-input" type="number" min={0} max={600} value={c.chat.voiceGapSeconds} onInput={(e) => set((x) => (x.chat.voiceGapSeconds = Math.min(600, Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)))))} />
          </Field>
        </div>
        <p class="adm-hint">批量上传时，文件名就是快捷语原文，比如“不必理会.mp3”：对得上的句子自动配上语音，对不上的新加一句。传完记得点右上角“保存”。</p>
        <div class="adm-phrases">
          {list.map((p, i) => (
            <div class="adm-phrase" key={i} data-sort-row>
              <DragHandle index={i} onMove={move} label={p.text || `第 ${i + 1} 句`} />
              <input
                class="adm-input"
                value={p.text}
                maxLength={MAX_QUICK_PHRASE_LEN}
                placeholder="快捷语"
                onInput={(e) => set((x) => (x.chat.phrases[i]!.text = (e.target as HTMLInputElement).value))}
              />
              <input
                class="adm-input adm-phrase-group"
                list="adm-phrase-groups"
                value={p.group || COMMON_PHRASE_GROUP}
                maxLength={8}
                placeholder="分类"
                aria-label="语音包分类"
                title="语音包分类：“常用”直接展开，其他分类收在二级菜单"
                onInput={(e) => set((x) => {
                  const g = (e.target as HTMLInputElement).value.trim();
                  if (!g || g === COMMON_PHRASE_GROUP) delete x.chat.phrases[i]!.group;
                  else x.chat.phrases[i]!.group = g;
                })}
              />
              <div class="adm-phrase-voice">
                {p.voice ? (
                  <>
                    <button class="adm-btn adm-btn-sm" title="试听" onClick={() => preview(p.voice!)}>▶ 试听</button>
                    <button class="adm-btn adm-btn-sm" title="去掉语音" onClick={() => set((x) => delete x.chat.phrases[i]!.voice)}>去掉语音</button>
                  </>
                ) : (
                  <span class="adm-hint">没有语音</span>
                )}
                <label class={`adm-btn adm-btn-sm${busy === i ? ' disabled' : ''}`}>
                  {busy === i ? '上传中…' : p.voice ? '换语音' : '上传语音'}
                  <input type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a" hidden disabled={busy !== null} onChange={(e) => { const el = e.target as HTMLInputElement; void pickOne(i, el.files?.[0]).then(() => (el.value = '')); }} />
                </label>
              </div>
              <div class="adm-phrase-ops">
                <button class="adm-btn adm-btn-sm adm-btn-danger" aria-label="删除这句" onClick={() => set((x) => x.chat.phrases.splice(i, 1))}>删除</button>
              </div>
            </div>
          ))}
        </div>
        <datalist id="adm-phrase-groups">
          {groups.map((g) => <option key={g} value={g} />)}
        </datalist>
        <div class="adm-card-foot flat">
          <button class="adm-btn" disabled={list.length >= MAX_QUICK_PHRASES} onClick={() => set((x) => x.chat.phrases.push({ text: '' }))}>
            ＋ 加一句
          </button>
          <span class="adm-hint">按住 ≡ 拖动排序。分类填“常用”的在语音包里直接展开，其他分类收在二级菜单里（问候、夸奖、催促…）。每句最多 {MAX_QUICK_PHRASE_LEN} 字；语音支持 mp3、ogg、wav、m4a，最大 700 KB，建议用 mp3。</span>
        </div>
      </section>
    </div>
  );
}

export function TextsForm({ c, saved, set, onSaveAgain, busy }: { c: SiteConfig; saved: SiteConfig; set: (f: (c: SiteConfig) => void) => void; onSaveAgain: (c: SiteConfig) => void; busy: boolean }) {
  const t = c.texts;
  const a = t.announcement;
  const len = (s: string) => [...s].length;
  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">首页</h2>
        <div class="adm-form">
          <Field label="首页标语" hint={`${len(t.slogan)} / 60 字，显示在首页标题下面`} wide>
            <input class="adm-input" value={t.slogan} maxLength={60} onInput={(e) => set((x) => (x.texts.slogan = (e.target as HTMLInputElement).value))} />
          </Field>
          <Field label="水印" hint={`${len(t.watermark)} / 40 字`} wide>
            <input class="adm-input" value={t.watermark} maxLength={40} onInput={(e) => set((x) => (x.texts.watermark = (e.target as HTMLInputElement).value))} />
          </Field>
        </div>
      </section>
      <section class="adm-card adm-pad">
        <div class="adm-row-between">
          <h2 class="adm-h2">公告</h2>
          <span class="adm-hint">当前第 {saved.texts.announcement.version} 版</span>
        </div>
        <div class="adm-form">
          <Field label="标题" hint="留空就不弹公告（第一次来的人仍会看到欢迎）" wide>
            <input class="adm-input" value={a.title} maxLength={40} onInput={(e) => set((x) => (x.texts.announcement.title = (e.target as HTMLInputElement).value))} />
          </Field>
          <Field label="正文" hint={`${len(a.body)} / 2000 字，可以换行`} wide>
            <textarea class="adm-input adm-textarea" rows={6} maxLength={2000} value={a.body} onInput={(e) => set((x) => (x.texts.announcement.body = (e.target as HTMLTextAreaElement).value))} />
          </Field>
        </div>
        <div class="adm-card-foot flat">
          <button
            class="adm-btn adm-btn-accent"
            disabled={busy || !a.title.trim()}
            onClick={() => {
              const next = structuredClone(c);
              next.texts.announcement.version = saved.texts.announcement.version + 1;
              onSaveAgain(next);
            }}
          >
            保存并让所有人再看一次
          </button>
          <span class="adm-hint">普通“保存”只改内容，看过的人不会再弹；这个按钮会让所有人下次打开首页时再弹一次。</span>
        </div>
      </section>
    </div>
  );
}
