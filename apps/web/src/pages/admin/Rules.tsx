import { useState } from 'preact/hooks';
import { OPENINGS, type OpeningId, type RuleStep, type SiteConfig, type SiteRule, type RuleGroupItem, ruleGroupName } from '@renju/core';
import { RuleHelpView } from '../../components/RuleHelp.tsx';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Toggle, Field, Select } from './shared.tsx';
import { BoardEditor } from './BoardEditor.tsx';
import { preview } from './Phrases.tsx';

/** 规则列表、规则分类、单条规则编辑 */

export function RulesTable({ c, set, onEdit }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void; onEdit: (key: string) => void }) {
  const move = (i: number, j: number) => set((c) => moveItem(c.rules, i, j));
  const add = () => {
    let key: string;
    do key = `custom-${Math.random().toString(36).slice(2, 7)}`;
    while (c.rules.some((r) => r.key === key));
    set((c) =>
      c.rules.push({ key, group: c.ruleGroups[0]?.key ?? '无禁手', name: '新规则', rule: 'freestyle', opening: 'none', desc: '', enabled: false, steps: [], showForbidden: false }),
    );
    onEdit(key);
  };
  const del = (r: SiteRule) => {
    if (c.defaults.ruleKey === r.key) return alert('这是默认规则，先在“默认设置”里换一个默认规则再删。');
    if (!confirm(`删除规则“${r.name}”？保存后生效，可以在修改记录里退回。`)) return;
    set((c) => (c.rules = c.rules.filter((x) => x.key !== r.key)));
  };
  return (
    <div class="adm-card">
      <div class="adm-table-wrap">
        <table class="adm-table">
          <thead>
            <tr>
              <th class="adm-col-order">顺序</th>
              <th>名称</th>
              <th>开局流程</th>
              <th class="adm-col-desc">一句话说明</th>
              <th>图解</th>
              <th>启用</th>
              <th class="adm-col-ops">操作</th>
            </tr>
          </thead>
          <tbody>
            {c.rules.map((r, i) => (
              <tr key={r.key} class={r.enabled ? '' : 'off'} data-sort-row>
                <td class="adm-col-order">
                  <DragHandle index={i} onMove={move} label={r.name} />
                </td>
                <td>
                  <div class="adm-rname">
                    <span class={`adm-tag${r.group === '有禁手' ? ' renju' : ''}`}>{ruleGroupName(c, r.group)}</span>
                    <b>{r.name}</b>
                    {c.defaults.ruleKey === r.key ? <span class="adm-tag def">默认</span> : null}
                  </div>
                </td>
                <td>{OPENINGS.find((o) => o.id === r.opening)?.name ?? r.opening}</td>
                <td class="adm-col-desc adm-muted">{r.desc || '—'}</td>
                <td class="adm-num">{r.steps.length} 步</td>
                <td>
                  <Toggle on={r.enabled} label={`启用 ${r.name}`} onChange={(v) => set((c) => (c.rules[i]!.enabled = v))} />
                </td>
                <td class="adm-col-ops">
                  <button class="adm-btn adm-btn-sm" onClick={() => onEdit(r.key)}>
                    编辑
                  </button>
                  <button class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => del(r)}>
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="adm-card-foot">
        <button class="adm-btn" onClick={add}>
          ＋ 新增规则
        </button>
        <span class="adm-hint">按住 ≡ 拖动排序。开局流程只能从已有的 7 种里选；新的玩法需要改程序。</span>
      </div>
      <RuleGroupsEditor c={c} set={set} />
    </div>
  );
}

/** 规则分类：建房、改规则时先选分类再选规则；可以改名、拖动排序、新增、删除（还有规则的分类不能删） */
export function RuleGroupsEditor({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const add = () =>
    set((c) => {
      let n = c.ruleGroups.length + 1;
      while (c.ruleGroups.some((g) => g.key === `分类${n}`)) n++;
      c.ruleGroups.push({ key: `分类${n}`, name: `新分类${n}` });
    });
  return (
    <div class="adm-pad">
      <h2 class="adm-h2">规则分类</h2>
      <div class="adm-groups">
        {c.ruleGroups.map((g, i) => {
          const used = c.rules.filter((r) => r.group === g.key).length;
          return (
            <div key={g.key} class="adm-group-row" data-sort-row>
              <DragHandle index={i} onMove={(a, b) => set((c) => moveItem(c.ruleGroups, a, b))} label={g.name} />
              <input class="adm-input" style={{ maxWidth: '180px' }} maxLength={10} value={g.name} aria-label="分类名" onInput={(e) => set((c) => (c.ruleGroups[i]!.name = (e.target as HTMLInputElement).value))} />
              <span class="adm-hint">{used} 条规则</span>
              <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={used > 0 || c.ruleGroups.length <= 1} title={used ? '先把这一类的规则改到别的分类' : undefined} onClick={() => set((c) => c.ruleGroups.splice(i, 1))}>
                删除
              </button>
            </div>
          );
        })}
      </div>
      <div class="adm-card-foot" style={{ padding: '10px 0 0' }}>
        <button class="adm-btn" onClick={add} disabled={c.ruleGroups.length >= 12}>＋ 添加分类</button>
        <span class="adm-hint">规则属于哪一类在「编辑」里选。</span>
      </div>
    </div>
  );
}

// ---------- 编辑规则 ----------

export function RuleEditor({ rule, groups, isDefault, onChange, onBack }: { rule: SiteRule; groups: RuleGroupItem[]; isDefault: boolean; onChange: (r: SiteRule) => void; onBack: () => void }) {
  const [sel, setSel] = useState(0);
  const [preview, setPreview] = useState(false);
  const steps = rule.steps;
  const cur = steps[Math.min(sel, steps.length - 1)];
  const idx = cur ? Math.min(sel, steps.length - 1) : -1;
  const up = (f: (r: SiteRule) => void) => {
    const r = structuredClone(rule);
    f(r);
    onChange(r);
  };
  const setStep = (f: (s: RuleStep) => void) => up((r) => f(r.steps[idx]!));
  const moveStep = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    up((r) => ([r.steps[i], r.steps[j]] = [r.steps[j]!, r.steps[i]!]));
    setSel(j);
  };
  const addStep = () => {
    up((r) => r.steps.splice(idx + 1, 0, { title: '新步骤', text: '', board: structuredClone(cur?.board ?? {}) }));
    setSel(idx + 1);
  };
  const delStep = (i: number) => {
    if (!confirm(`删除第 ${i + 1} 步“${steps[i]!.title}”？`)) return;
    up((r) => r.steps.splice(i, 1));
    setSel(Math.max(0, i - 1));
  };
  const descLen = [...rule.desc].length;

  return (
    <div class="adm-rule-edit">
      <div class="adm-row-between">
        <button class="adm-btn" onClick={onBack}>
          ← 返回规则列表
        </button>
        <button class={`adm-btn${preview ? ' adm-btn-on' : ''}`} onClick={() => setPreview(!preview)} aria-pressed={preview}>
          {preview ? '关闭预览' : '预览说明页'}
        </button>
      </div>

      <div class={`adm-rule-grid${preview ? ' with-preview' : ''}`}>
        <div class="adm-stack">
          <section class="adm-card adm-pad">
            <h2 class="adm-h2">基本信息</h2>
            <div class="adm-form">
              <Field label="名称">
                <input class="adm-input" value={rule.name} maxLength={20} onInput={(e) => up((r) => (r.name = (e.target as HTMLInputElement).value))} />
              </Field>
              <Field label="分类">
                <Select
                  label="分类"
                  value={rule.group}
                  options={[...groups.map((g) => [g.key, g.name] as [string, string]), ...(groups.some((g) => g.key === rule.group) ? [] : [[rule.group, rule.group] as [string, string]])]}
                  onChange={(v) => up((r) => (r.group = v))}
                />
              </Field>
              <Field label="底层规则" hint="决定胜负判定和黑棋禁手">
                <Select
                  label="底层规则"
                  value={rule.rule}
                  options={[
                    ['freestyle', '无禁手（freestyle）'],
                    ['renju', '有禁手（renju）'],
                    ['reverse', '反向五子棋（reverse）'],
                    ['six', '连六（six）'],
                  ]}
                  onChange={(v) => up((r) => (r.rule = v))}
                />
              </Field>
              <Field label="开局流程">
                <Select<OpeningId> label="开局流程" value={rule.opening} options={OPENINGS.map((o) => [o.id, o.name])} onChange={(v) => up((r) => (r.opening = v))} />
              </Field>
              <Field label="一句话说明" hint={`${descLen} / 60 字，显示在建房面板规则下面`} wide>
                <input class="adm-input" value={rule.desc} maxLength={60} onInput={(e) => up((r) => (r.desc = (e.target as HTMLInputElement).value))} />
              </Field>
              <Field label="说明页底部显示“黑棋禁手”图" wide>
                <Toggle on={rule.showForbidden} label="显示黑棋禁手图" onChange={(v) => up((r) => (r.showForbidden = v))} />
              </Field>
              <div class="adm-hint wide">
                key：<code>{rule.key}</code>
                {isDefault ? ' · 这是默认规则' : ''}
                {rule.enabled ? '' : ' · 未启用（建房面板里不显示）'}
              </div>
            </div>
          </section>

          <section class="adm-card adm-pad">
            <div class="adm-row-between">
              <h2 class="adm-h2">图解步骤</h2>
              <button class="adm-btn adm-btn-sm" onClick={addStep}>
                ＋ 加一步
              </button>
            </div>
            {steps.length === 0 ? <p class="adm-muted">还没有图解步骤。</p> : null}
            <div class="adm-steps-wrap">
              <ol class="adm-steps">
                {steps.map((s, i) => (
                  <li key={i} class={i === idx ? 'on' : ''}>
                    <button class="adm-step-pick" onClick={() => setSel(i)} aria-current={i === idx ? 'true' : undefined}>
                      <span class="adm-step-n">{i + 1}</span>
                      <span class="adm-step-t">{s.title || '（无标题）'}</span>
                      {s.swap ? <span class="adm-tag swap">⇄</span> : null}
                    </button>
                    <span class="adm-step-ops">
                      <button class="adm-icon" onClick={() => moveStep(i, -1)} disabled={i === 0} aria-label={`第 ${i + 1} 步上移`}>
                        ↑
                      </button>
                      <button class="adm-icon" onClick={() => moveStep(i, 1)} disabled={i === steps.length - 1} aria-label={`第 ${i + 1} 步下移`}>
                        ↓
                      </button>
                      <button class="adm-icon danger" onClick={() => delStep(i)} aria-label={`删除第 ${i + 1} 步`}>
                        ×
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
              {cur ? (
                <div class="adm-step-edit">
                  <Field label={`第 ${idx + 1} 步 · 标题`}>
                    <input class="adm-input" value={cur.title} maxLength={40} onInput={(e) => setStep((s) => (s.title = (e.target as HTMLInputElement).value))} />
                  </Field>
                  <Field label="说明" hint="用 **两个星号** 包起来的字会加粗">
                    <textarea class="adm-input adm-textarea" rows={3} maxLength={500} value={cur.text} onInput={(e) => setStep((s) => (s.text = (e.target as HTMLTextAreaElement).value))} />
                  </Field>
                  <label class="adm-inline">
                    <Toggle on={!!cur.swap} label="这时对方可以交换颜色" onChange={(v) => setStep((s) => (v ? (s.swap = true) : delete s.swap))} />
                    <span>显示“⇄ 这时对方可以交换颜色”</span>
                  </label>
                  <BoardEditor
                    board={cur.board ?? {}}
                    prev={idx > 0 ? steps[idx - 1]!.board : undefined}
                    onChange={(b) => setStep((s) => (s.board = b))}
                  />
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {preview ? (
          <aside class="adm-card adm-pad adm-preview" aria-label="说明页预览">
            <div class="adm-hint">说明页预览（未保存的修改也会显示）</div>
            <div class="adm-preview-body">
              <RuleHelpView rule={rule} />
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
