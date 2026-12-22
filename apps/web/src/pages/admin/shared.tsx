import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { DEFAULT_SITE_CONFIG, type ChatMode, type SiteConfig, shortDuration } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';

/** 后台各页共用：分页列表、搜索索引、请求、表单小部件（开关、表单项、下拉、档位） */

/**
 * 管理后台（/manage）：只有站长自己用，首页不放入口。
 * 整份站点配置在本页编辑成草稿，点“保存”一次性提交（PUT /api/manage/site）。
 */

export type Section = 'rules' | 'openings' | 'defaults' | 'simple' | 'options' | 'chat' | 'texts' | 'vcf' | 'events' | 'feedback' | 'debug' | 'tg' | 'log';

export const SECTIONS: { id: Section; name: string; desc: string }[] = [
  { id: 'rules', name: '规则', desc: '建房面板里能选的规则、顺序和每条规则的图解说明' },
  { id: 'openings', name: '开局名称', desc: '26 种标准开局和自定义开局（如妖刀）的名称、棋形和介绍' },
  { id: 'defaults', name: '默认设置', desc: '新建房间时各项的默认值' },
  { id: 'simple', name: '简易模式', desc: '新人用的简易模式：建房能选什么、房间里显示什么' },
  { id: 'options', name: '可选项', desc: '建房、房间设置里下拉框能选的档位和上限' },
  { id: 'chat', name: '聊天与特效', desc: '特效总开关，以及聊天里的快捷语：增删、排序，每句可以上传一段语音' },
  { id: 'texts', name: '文案', desc: '首页标语、水印和公告' },
  { id: 'vcf', name: '残局题库', desc: '上面切换 VCF / 三手胜。VCF：每组题放进几级、多少进挑战；三手胜：题集分类、开关、排序、看属性；两边都能上传' },
  { id: 'events', name: '用户日志', desc: '玩家进站、建房、进房和模式统计，只读，按时间倒序' },
  { id: 'feedback', name: '意见反馈', desc: '玩家在设置里提交的意见，只读，按时间倒序' },
  { id: 'debug', name: '调试日志', desc: '打开「默认设置」里的调试模式后，玩家页面发来的引擎调试信息和报错；只读，最新的在前' },
  { id: 'tg', name: 'Telegram 通知', desc: '绑定你的 Telegram 机器人，每次服务器自动部署完成或失败时推送消息' },
  { id: 'log', name: '修改记录', desc: '每次保存都会留一份，可以退回到任意一版' },
];

/** 全局设置搜索索引：覆盖后台所有标签页与设置项关键词，点击直接跳转并滚动到对应分区 */
export const SETTING_SEARCH_INDEX: { section: Section; title: string; heading?: string; keywords: string }[] = [
  { section: 'rules', title: '规则列表与启用', heading: '规则分类', keywords: '规则 分类 顺序 启用 图解 说明 禁手 无禁手 RIF 山口 索索夫 塔拉 平衡' },
  { section: 'rules', title: '规则分类管理', heading: '规则分类', keywords: '规则分类 趣味 专业 入门 分组 排序' },
  { section: 'openings', title: '26 种标准开局', heading: '标准开局', keywords: '开局 标准 寒星 溪月 疏星 花月 残月 雨月 金星 松月 丘月 新月 瑞星 山月 游星 长星 峡月 恒星 水月 流星 云月 浦月 岚月 银月 明星 斜月 名月 彗星' },
  { section: 'openings', title: '自定义开局', heading: '自定义开局', keywords: '自定义开局 妖刀 新增开局 棋形 介绍' },
  { section: 'openings', title: '平衡开局库', heading: '平衡开局库', keywords: '平衡开局 胜率 库' },
  { section: 'defaults', title: '房间底栏按钮顺序', heading: '房间底栏按钮顺序', keywords: '底栏 按钮 顺序 房间 操作栏' },
  { section: 'defaults', title: '建房默认值', heading: '建房默认值', keywords: '建房 默认 规则 人数 执黑 执白 局时 步时 加秒 聊天模式 悔棋上限' },
  { section: 'defaults', title: '玩家设置默认值', heading: '玩家设置默认值', keywords: '玩家设置 默认 落子 棋盘 皮肤 音效 坐标 编号' },
  { section: 'defaults', title: '机器人与赛博斗蛐蛐', heading: '机器人', keywords: '机器人 AI 难度 默认难度 复盘 局面分析 赛博斗蛐蛐 最小间隔 思考间隔 毫秒' },
  { section: 'defaults', title: '掉线与托管', heading: '掉线与托管', keywords: '掉线 托管 观战席 倒计时 离开 悔棋 和棋' },
  { section: 'defaults', title: '网页功能开关', heading: '网页功能开关', keywords: '网页 功能开关 复盘 局面代码 截图 历史' },
  { section: 'defaults', title: '微信小游戏', heading: '微信小游戏', keywords: '微信 小游戏 入口 规则 机器人难度' },
  { section: 'simple', title: '简易模式', heading: '简易模式', keywords: '简易模式 新手 默认 浮窗 新手指引 页签 1v1 2v2 规则 时间 档位 每方' },
  { section: 'options', title: '时间档位', heading: '时间档位', keywords: '时间 档位 局时 步时 加秒 下拉框' },
  { section: 'options', title: '上限设置', heading: '上限', keywords: '上限 队伍人数 悔棋 闲置解散 分钟' },
  { section: 'options', title: '自己出题上限与定期清理', heading: '自己出题', keywords: '自己出题 自制 题目广场 上限 每天 标题 描述 次数 清理 下架' },
  { section: 'vcf', title: '玩家出的题', heading: '玩家出的题', keywords: '自己出题 自制 题目广场 屏蔽 玩家' },
  { section: 'options', title: '邀请海报样式', heading: '邀请海报样式', keywords: '邀请 海报 样式 主题 棋盘木色 墨夜金' },
  { section: 'chat', title: '特效总开关', heading: '特效总开关', keywords: '特效 开关 落子 表情 道具 语音 弹幕 结算 气泡' },
  { section: 'chat', title: '快捷短语与语音', heading: '快捷短语', keywords: '快捷短语 聊天 语音 间隔 排序' },
  { section: 'texts', title: '首页标语与水印', heading: '首页', keywords: '首页 标语 水印 文案' },
  { section: 'texts', title: '公告弹窗', heading: '公告', keywords: '公告 弹窗 标题 内容 版本' },
  { section: 'vcf', title: '残局题库总览与等级', heading: '题库总览', keywords: '残局 VCF 题库 等级 新增等级 最高级 兜底 连五 抓禁 显示名' },
  { section: 'vcf', title: '上传求解结果', heading: '上传求解结果', keywords: '上传 求解 结果 残局 练习' },
  { section: 'vcf', title: '三手胜题集', heading: '三手胜题集', keywords: '三手胜 VCT 追诘 题集 残局 属性 难度 出处' },
  { section: 'vcf', title: '上传三手胜题集', heading: '上传题集', keywords: '三手胜 上传 识别 开宝 题集 答案 讲解' },
  { section: 'vcf', title: 'PK 房间可选题数', heading: 'PK 房间可选题数', keywords: 'PK 房间 题数 挑战' },
  { section: 'feedback', title: '意见反馈', keywords: '意见 反馈 只读 玩家建议' },
  { section: 'debug', title: '调试日志', keywords: '调试 日志 引擎 多线程 报错' },
  { section: 'tg', title: 'Telegram 部署通知', keywords: 'Telegram TG 通知 部署 机器人' },
  { section: 'log', title: '修改记录与回退', keywords: '修改记录 历史 回退 版本' },
];

export const CHAT_MODES: [ChatMode, string][] = [
  ['single', '一个公共频道'],
  ['split', '玩家观众分开'],
  ['team', '队内私聊'],
];

export const ALL_POSTER_THEMES = DEFAULT_SITE_CONFIG.options.posterThemes;

export async function call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  try {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = {} as T & { error?: string };
    try {
      data = text ? JSON.parse(text) : data;
    } catch {
      /* 非 JSON */
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: '网络出错了，稍后再试' } as T & { error?: string } };
  }
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------- 小部件 ----------

/** 掉线时间的选项（当前值不在档位里也列出来） */
export function secOpts(cur: number): [number, string][] {
  const list = [...new Set([15, 30, 45, 60, 90, 120, 180, 300, 600, cur])].sort((a, b) => a - b);
  return list.map((n) => [n, n % 60 === 0 ? `${n / 60} 分钟` : `${n} 秒`]);
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} class={`adm-switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** 一个表单项。默认是 <label>（点文字聚焦输入框）；里面是一组按钮时用 group */
export function Field({ label, hint, children, wide, group }: { label: string; hint?: string; children: ComponentChildren; wide?: boolean; group?: boolean }) {
  const cls = `adm-field${wide ? ' wide' : ''}`;
  const inner = (
    <>
      <span class="adm-label">{label}</span>
      {children}
      {hint ? <span class="adm-hint">{hint}</span> : null}
    </>
  );
  return group ? (
    <div class={cls} role="group" aria-label={label}>
      {inner}
    </div>
  ) : (
    <label class={cls}>{inner}</label>
  );
}

export function Select<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <select
      class="adm-input"
      title={label}
      value={String(value)}
      onChange={(e) => {
        const raw = (e.target as HTMLSelectElement).value;
        const hit = options.find(([v]) => String(v) === raw);
        if (hit) onChange(hit[0]);
      }}
    >
      {options.map(([v, name]) => (
        <option key={String(v)} value={String(v)}>
          {name}
        </option>
      ))}
    </select>
  );
}

export const range = (lo: number, hi: number) => Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);

// ---------- 可选项 ----------

/**
 * 一组数字档位。seconds：存的是秒，显示成“1分”“30秒”，添加时可以选单位（秒 / 分）；
 * 否则存的就是 unit 本身（局时：分钟）。
 */
/** zero：0 这一档的叫法（步时的「不限」），给了就多一个「加一档 zero」按钮 */
export function NumChips({ label, unit, values, lo, hi, used, onChange, seconds, defaultUnit = 'min', zero }: { label: string; unit: string; values: number[]; lo: number; hi: number; used: number; onChange: (v: number[]) => void; seconds?: boolean; defaultUnit?: 'sec' | 'min'; zero?: string }) {
  const [text, setText] = useState('');
  const [inUnit, setInUnit] = useState<'sec' | 'min'>(defaultUnit);
  const n = seconds && inUnit === 'min' ? Math.round(Number(text) * 60) : Number(text);
  const valid = text !== '' && Number.isFinite(Number(text)) && Number.isInteger(n) && n >= lo && n <= hi && !values.includes(n);
  const show = (v: number) => (seconds ? (v === 0 ? (zero ?? '不加') : shortDuration(v)) : `${v}${unit}`);
  const range = seconds ? `${shortDuration(Math.max(1, lo))}（${lo ? '' : '可以是 0，'}最小）–${shortDuration(hi)}` : `${lo}–${hi} ${unit}`;
  const add = (e: Event) => {
    e.preventDefault();
    if (!valid) return;
    onChange([...values, n].sort((a, b) => a - b));
    setText('');
  };
  return (
    <Field label={label} hint={`${range}；当前默认 ${show(used)}（默认值不能删）`} wide group>
      <div class="adm-chips">
        {values.map((v) => (
          <span key={v} class="adm-chip static">
            {show(v)}
            <button class="adm-chip-x" disabled={v === used || values.length <= 1} onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`删除 ${show(v)}`}>
              ×
            </button>
          </span>
        ))}
        <form class="adm-chip-add" onSubmit={add}>
          <input class="adm-input adm-input-xs" inputMode="decimal" placeholder="加一档" value={text} onInput={(e) => setText((e.target as HTMLInputElement).value.trim())} aria-label={`${label}加一档`} />
          {seconds ? (
            <select class="adm-input adm-unit" aria-label="单位" value={inUnit} onChange={(e) => setInUnit((e.target as HTMLSelectElement).value as 'sec' | 'min')}>
              <option value="min">分</option>
              <option value="sec">秒</option>
            </select>
          ) : null}
          <button class="adm-btn adm-btn-sm" disabled={!valid}>
            添加
          </button>
        </form>
        {zero && !values.includes(0) ? (
          <button class="adm-btn adm-btn-sm" onClick={() => onChange([0, ...values])}>
            加「{zero}」
          </button>
        ) : null}
      </div>
    </Field>
  );
}

export const CUSTOM_PUZZLE_FIELDS: [keyof SiteConfig['customPuzzle'], string, number, number][] = [
  ['perDay', '每人每天最多出几道', 0, 100],
  ['titleMax', '标题最多几个字', 1, 40],
  ['noteMax', '描述最多几个字', 1, 200],
  ['triesPerPuzzle', '每题每人最多答几次', 1, 20],
  ['maxMoves', '答案和批改最多几手', 1, 100],
  ['cleanupEveryDays', '每隔几天清理一次（0 不清理）', 0, 365],
  ['cleanupOlderThanDays', '清理发布超过几天的题（0 不清理）', 0, 3650],
];

/** 能拖动排序的档位：按住 ≡ 拖；used 里的不能删；zero 可以加「不限」(0) */
export function OrderedChips({ label, values, used, show, lo, hi, unit, zero, onChange }: { label: string; values: number[]; used: number[]; show: (v: number) => string; lo: number; hi: number; unit: string; zero?: boolean; onChange: (v: number[]) => void }) {
  const [text, setText] = useState('');
  const n = Number(text);
  const ok = Number.isInteger(n) && n >= lo && n <= hi && !values.includes(n);
  return (
    <Field label={label} hint={`${lo}–${hi} ${unit}`} wide group>
      <div class="adm-groups">
        {values.map((v, i) => (
          <div key={v} class="adm-group-row" data-sort-row>
            <DragHandle index={i} onMove={(a, b) => { const next = [...values]; moveItem(next, a, b); onChange(next); }} label={show(v)} />
            <span class="grow">{show(v)}</span>
            <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={used.includes(v) || values.length <= 1} onClick={() => onChange(values.filter((x) => x !== v))}>
              删除
            </button>
          </div>
        ))}
      </div>
      <form
        class="row"
        style={{ gap: '8px', paddingTop: '8px' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          onChange([...values, n]);
          setText('');
        }}
      >
        <input class="adm-input adm-input-xs" inputMode="numeric" placeholder={unit} value={text} onInput={(e) => setText((e.target as HTMLInputElement).value.trim())} aria-label={`${label}加一档（${unit}）`} />
        <button class="adm-btn adm-btn-sm" disabled={!ok}>添加</button>
        {zero && !values.includes(0) ? (
          <button type="button" class="adm-btn adm-btn-sm" onClick={() => onChange([0, ...values])}>加「不限」</button>
        ) : null}
      </form>
    </Field>
  );
}
