import { useEffect, useMemo } from 'preact/hooks';
import { setterOf } from '../../signals.ts';
import { createConsoleStore } from './store.ts';
import { APP_COMMIT, APP_VERSION } from '../../version.ts';
import { normalizeSiteConfig, type SiteConfig } from '@renju/core';
import { invalidateSite } from '../../site.ts';
import { type Section, SECTIONS, SETTING_SEARCH_INDEX, call, same, Toggle, Field } from './shared.tsx';
import { DebugLog, FeedbackList, UserEventsList, TelegramForm, LogList } from './Logs.tsx';
import { RulesTable, RuleEditor } from './Rules.tsx';
import { OpeningLabelsForm } from './Openings.tsx';
import { DefaultsForm, OptionsForm, SimpleForm } from './Defaults.tsx';
import { PhrasesForm, TextsForm } from './Phrases.tsx';
import { PuzzlePools } from './Puzzles.tsx';

/** 后台主界面：左边分页、搜索，右边当前页；整份站点配置在这里编辑成草稿，点保存一次提交 */

export function Console({ onOut }: { onOut: () => void }) {
  const s = useMemo(() => createConsoleStore(), []);
  const saved = s.saved.value;
  const setSaved = setterOf(s.saved);
  const draft = s.draft.value;
  const setDraft = setterOf(s.draft);
  const section = s.section.value;
  const setSection = setterOf(s.section);
  const editing = s.editing.value;
  const setEditing = setterOf(s.editing);
  const busy = s.busy.value;
  const setBusy = setterOf(s.busy);
  const toast = s.toast.value;
  const setToast = setterOf(s.toast);
  const logTick = s.logTick.value;
  const setLogTick = setterOf(s.logTick);
  const searchQuery = s.searchQuery.value;
  const setSearchQuery = setterOf(s.searchQuery);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SETTING_SEARCH_INDEX.filter((item) => {
      const sec = SECTIONS.find((s) => s.id === item.section);
      const hay = `${sec?.name ?? ''} ${item.title} ${item.keywords}`.toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [searchQuery]);

  const jumpToSetting = (item: { section: Section; heading?: string }) => {
    setSection(item.section);
    setEditing(null);
    setSearchQuery('');
    if (!item.heading) return;
    window.setTimeout(() => {
      const nodes = Array.from(document.querySelectorAll('.adm-body h2.adm-h2'));
      const target = nodes.find((el) => (el.textContent ?? '').includes(item.heading!)) as HTMLElement | undefined;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const card = target.closest('.adm-card') as HTMLElement | null;
        const box = card ?? target;
        const prevShadow = box.style.boxShadow;
        box.style.boxShadow = '0 0 0 2px #0ea5e9, 0 0 16px rgba(14, 165, 233, 0.25)';
        window.setTimeout(() => {
          box.style.boxShadow = prevShadow;
        }, 1600);
      }
    }, 80);
  };

  const load = async () => {
    const r = await call<{ config: SiteConfig }>('GET', '/api/manage/site');
    if (r.status === 401) return onOut();
    if (!r.ok) return setToast({ kind: 'err', text: r.data.error ?? '读取配置失败' });
    const c = normalizeSiteConfig(r.data.config);
    setSaved(c);
    setDraft(structuredClone(c));
  };
  useEffect(() => void load(), []);

  const dirty = !!draft && !!saved && !same(draft, saved);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    addEventListener('beforeunload', h);
    return () => removeEventListener('beforeunload', h);
  }, [dirty]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === 'ok' ? 2500 : 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const save = async (next: SiteConfig = draft!) => {
    if (busy) return;
    setBusy(true);
    const r = await call<{ config: SiteConfig }>('PUT', '/api/manage/site', next);
    setBusy(false);
    if (r.status === 401) return onOut();
    if (!r.ok) return setToast({ kind: 'err', text: r.data.error ?? '保存失败' });
    const c = normalizeSiteConfig(r.data.config);
    setSaved(c);
    setDraft(structuredClone(c));
    invalidateSite();
    setLogTick((t) => t + 1);
    setToast({ kind: 'ok', text: '已保存，立即生效' });
  };

  const logout = async () => {
    if (dirty && !confirm('有未保存的修改，确定退出？')) return;
    await call('POST', '/api/manage/logout');
    onOut();
  };

  const go = (s: Section) => {
    setSection(s);
    setEditing(null);
  };

  if (!draft || !saved) {
    return (
      <div class="adm-center adm-muted">
        {toast ? toast.text : '加载中…'}
        {toast ? (
          <button class="adm-btn" onClick={() => void load()}>
            重试
          </button>
        ) : null}
      </div>
    );
  }

  const set = (f: (c: SiteConfig) => void) => {
    const c = structuredClone(draft);
    f(c);
    setDraft(c);
  };
  const meta = SECTIONS.find((s) => s.id === section)!;
  const editingRule = editing ? draft.rules.find((r) => r.key === editing) : undefined;

  return (
    <div class="adm">
      <nav class="adm-nav" aria-label="后台菜单">
        <div class="adm-brand">
          <span class="adm-dot b" aria-hidden="true" />
          <span>五子棋 · 后台</span>
        </div>
        {SECTIONS.map((s) => (
          <button key={s.id} class={`adm-nav-item${section === s.id ? ' on' : ''}`} onClick={() => go(s.id)} aria-current={section === s.id ? 'page' : undefined}>
            {s.name}
          </button>
        ))}
        {/* 房间布局调试台：登录后台后才能发布 */}
        <a class="adm-nav-item" href="/debug/room" style={{ textDecoration: 'none' }}>
          房间布局
        </a>
        <div class="adm-nav-foot">
          <a class="adm-nav-link" href="/" target="_blank" rel="noopener">
            打开首页 ↗
          </a>
          <button class="adm-nav-link" onClick={() => void logout()}>
            退出登录
          </button>
          <span class="adm-hint" style={{ padding: '8px 12px' }}>
            {APP_VERSION} · {APP_COMMIT}
          </span>
        </div>
      </nav>
      <main class="adm-main">
        <header class="adm-top">
          <div class="adm-top-text">
            <h1>{editingRule ? `编辑规则：${editingRule.name}` : meta.name}</h1>
            <p class="adm-muted">{editingRule ? '改完记得点右上角“保存”' : meta.desc}</p>
          </div>
          {section !== 'log' && section !== 'feedback' && section !== 'events' && section !== 'vcf' && section !== 'tg' ? (
            <div class="adm-top-actions">
              {dirty ? (
                <span class="adm-dirty" role="status">
                  <i aria-hidden="true" />
                  有未保存的修改
                </span>
              ) : null}
              {dirty ? (
                <button class="adm-btn" onClick={() => setDraft(structuredClone(saved))} disabled={busy}>
                  撤销修改
                </button>
              ) : null}
              <button class="adm-btn adm-btn-primary" onClick={() => void save()} disabled={!dirty || busy}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          ) : null}
        </header>
        <div style={{ padding: '0 24px 12px', position: 'relative' }}>
          <input
            type="search"
            class="adm-input"
            style={{ width: '100%', maxWidth: '460px' }}
            placeholder="搜索全部设置（如：赛博斗蛐蛐、机器人、间隔、公告、残局、托管…）"
            aria-label="搜索全部设置"
            value={searchQuery}
            onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
          />
          {searchQuery.trim() ? (
            <div
              class="adm-card"
              style={{
                position: 'absolute',
                top: '44px',
                left: '24px',
                right: '24px',
                maxWidth: '460px',
                maxHeight: '280px',
                overflowY: 'auto',
                zIndex: 40,
                boxShadow: '0 12px 28px rgba(0,0,0,0.16)',
                padding: '6px',
              }}
            >
              {searchResults.length === 0 ? (
                <div class="adm-muted" style={{ padding: '10px 12px', fontSize: '13px' }}>没有找到匹配的设置</div>
              ) : (
                searchResults.map((item, idx) => {
                  const secName = SECTIONS.find((s) => s.id === item.section)?.name ?? item.section;
                  return (
                    <button
                      key={`${item.section}-${item.title}-${idx}`}
                      type="button"
                      class="adm-nav-item"
                      style={{ width: '100%', textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}
                      onClick={() => jumpToSetting(item)}
                    >
                      <span>{item.title}</span>
                      <span class="adm-muted" style={{ fontSize: '12px', flex: 'none' }}>{secName}</span>
                    </button>
                  );
                })
              )}
            </div>
          ) : null}
        </div>
        {toast ? (
          <div class={`adm-toast ${toast.kind}`} role={toast.kind === 'err' ? 'alert' : 'status'}>
            {toast.text}
          </div>
        ) : null}
        <div class="adm-body">
          {section === 'rules' && !editingRule ? <RulesTable c={draft} set={set} onEdit={setEditing} /> : null}
          {section === 'rules' && editingRule ? (
            <RuleEditor
              rule={editingRule}
              groups={draft.ruleGroups}
              isDefault={draft.defaults.ruleKey === editingRule.key}
              onChange={(r) => set((c) => (c.rules = c.rules.map((x) => (x.key === r.key ? r : x))))}
              onBack={() => setEditing(null)}
            />
          ) : null}
          {section === 'defaults' ? <DefaultsForm c={draft} set={set} /> : null}
          {section === 'simple' ? <SimpleForm c={draft} set={set} /> : null}
          {section === 'openings' ? <OpeningLabelsForm c={draft} set={set} /> : null}
          {section === 'options' ? <OptionsForm c={draft} set={set} /> : null}
          {section === 'chat' ? <PhrasesForm c={draft} set={set} onError={(t) => setToast({ kind: 'err', text: t })} onOut={onOut} /> : null}
          {section === 'texts' ? <TextsForm c={draft} saved={saved} set={set} onSaveAgain={(c) => void save(c)} busy={busy} /> : null}
          {section === 'vcf' ? (
            <PuzzlePools
              onOk={(t) => setToast({ kind: 'ok', text: t })}
              onError={(t) => setToast({ kind: 'err', text: t })}
              onOut={onOut}
            />
          ) : null}
          {section === 'events' ? <UserEventsList /> : null}
          {section === 'feedback' ? <FeedbackList /> : null}
          {section === 'debug' ? (
            <>
              <Field label="调试模式" hint="开：玩家页面底部出引擎调试面板，调试信息发到下面的日志；调完记得关，改完要点保存">
                <Toggle on={draft.bots.debugMode} label="调试模式" onChange={(v) => set((x) => (x.bots.debugMode = v))} />
              </Field>
              <DebugLog />
            </>
          ) : null}
          {section === 'tg' ? (
            <TelegramForm
              onOk={(t) => setToast({ kind: 'ok', text: t })}
              onError={(t) => setToast({ kind: 'err', text: t })}
              onOut={onOut}
            />
          ) : null}
          {section === 'log' ? (
            <LogList
              tick={logTick}
              dirty={dirty}
              onReverted={(c) => {
                setSaved(c);
                setDraft(structuredClone(c));
                invalidateSite();
                setLogTick((t) => t + 1);
                setToast({ kind: 'ok', text: '已退回，立即生效' });
              }}
              onError={(t) => setToast({ kind: 'err', text: t })}
              onOut={onOut}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
