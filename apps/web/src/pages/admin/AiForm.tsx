import { useEffect, useState } from 'preact/hooks';
import { BOT_LEVELS, BOT_LEVEL_NAMES, DEFAULT_SITE_CONFIG, type BotLevel, type HumanProfile } from '@renju/core';
import { call, Card, Field, Num, Select, Switch, type FormProps, type Notices } from './kit.tsx';

/** 后台「AI」：每个用到 AI 的地方一块 */
export const AI_TABS = [
  { id: 'bot', name: '房间机器人' },
  { id: 'human', name: '拟人' },
  { id: 'review', name: '复盘分析' },
  { id: 'endgame', name: '残局', own: true },
  { id: 'engine', name: '引擎' },
] as const;
export type AiTab = (typeof AI_TABS)[number]['id'];

export function AiForm({ c, set, tab }: FormProps & { tab: AiTab }) {
  if (tab === 'bot') return <BotCards c={c} set={set} />;
  if (tab === 'human') return <HumanCard c={c} set={set} />;
  if (tab === 'review') return <ReviewCards c={c} set={set} />;
  return tab === 'engine' ? <EngineCard c={c} set={set} /> : null;
}

const wan = (nodes: number) => nodes / 10_000;
const nodesOf = (v: number) => Math.round(v * 10_000);

function BotCards({ c, set }: FormProps) {
  const b = c.bots;
  return (
    <>
      <Card title="添加机器人">
        <div class="adm-form">
          <Field label="可选难度" hint="玩家点「添加 AI」时能选的" wide group>
            <div class="adm-chips">
              {BOT_LEVELS.map((lv) => {
                const on = b.levels.includes(lv);
                return (
                  <button
                    key={lv}
                    type="button"
                    class={`adm-chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() =>
                      set((x) => {
                        x.bots.levels = BOT_LEVELS.filter((l) => (l === lv ? !on : x.bots.levels.includes(l)));
                        if (!x.bots.levels.includes(x.bots.defaultLevel) && x.bots.levels.length) x.bots.defaultLevel = x.bots.levels[0]!;
                      })
                    }
                  >
                    {BOT_LEVEL_NAMES[lv]}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="默认难度">
            <Select<BotLevel> label="默认难度" value={b.defaultLevel} options={b.levels.map((lv) => [lv, BOT_LEVEL_NAMES[lv]])} onChange={(v) => set((x) => (x.bots.defaultLevel = v))} />
          </Field>
          <Field label="每步至少等多久" hint="算得再快也等到这个时间才落子；赛博斗蛐蛐也一样">
            <Num label="每步至少等多久" value={b.minMoveMs / 1000} lo={0.3} hi={30} step={0.1} unit="秒" onChange={(v) => set((x) => (x.bots.minMoveMs = Math.round(v * 1000)))} />
          </Field>
        </div>
      </Card>
      <Card title="困难和大师的强度" note="哪个先到就停。确认必胜会提前出棋。入门、简单、中等用简易算法，不用调。">
        <div class="adm-table-wrap">
          <table class="adm-table adm-table-form">
            <thead>
              <tr><th />{['每步最长', '一盘总共', '计算量', '棋力'].map((t) => <th key={t}><span class="adm-label">{t}</span></th>)}</tr>
            </thead>
            <tbody>
              {([4, 5] as const).map((lv) => {
                const s = b.strength[lv];
                const name = BOT_LEVEL_NAMES[lv];
                const put = (f: (st: typeof s) => void) => set((x) => f(x.bots.strength[lv]));
                return (
                  <tr key={lv}>
                    <td><b>{name}</b></td>
                    <td><Num label={`${name}每步最长`} value={s.maxSeconds} lo={1} hi={300} unit="秒" onChange={(v) => put((st) => (st.maxSeconds = v))} /></td>
                    <td><Num label={`${name}一盘总共`} value={s.matchSeconds / 60} lo={0} hi={120} unit="分钟" onChange={(v) => put((st) => (st.matchSeconds = v * 60))} /></td>
                    <td><Num label={`${name}计算量`} value={wan(s.nodes)} lo={0} hi={10_000} step={0.1} unit="万步" onChange={(v) => put((st) => (st.nodes = nodesOf(v)))} /></td>
                    <td><Num label={`${name}棋力`} value={s.skill} lo={1} hi={100} unit="%" onChange={(v) => put((st) => (st.skill = v))} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p class="adm-hint">一盘总共、计算量填 0 是不限。棋力低于 100% 会少算几层、偶尔挑次好的点。</p>
      </Card>
      <Card title="服务器代算" note="手机微信这类只能单线程的设备，可以让服务器替机器人算。房间里只要有一台能多线程的设备，就不用服务器。">
        <div class="adm-form">
          <Switch label="房间机器人由服务器代算" on={b.serverAssist.room} onChange={(v) => set((x) => (x.bots.serverAssist.room = v))} />
          <Field label="只代算前几手" hint="0 是一直代算">
            <Num label="只代算前几手" value={b.serverAssist.roomMoves} lo={0} hi={225} unit="手" onChange={(v) => set((x) => (x.bots.serverAssist.roomMoves = v))} />
          </Field>
        </div>
      </Card>
    </>
  );
}

function HumanCard({ c, set }: FormProps) {
  const h = c.bots.human;
  const put = (k: keyof HumanProfile, v: number) => set((x) => (x.bots.human[k] = v));
  return (
    <Card title="拟人机器人" note="像中等水平的真人那样下，有快有慢。留给以后匹配时当机器人玩家，不出现在「添加 AI」里。">
      <div class="adm-form">
        <Field label="计算量" hint="越大越强">
          <Num label="拟人计算量" value={wan(h.nodes)} lo={0.1} hi={1000} step={0.1} unit="万步" onChange={(v) => put('nodes', nodesOf(v))} />
        </Field>
        <Field label="引擎最多算多久">
          <Num label="拟人引擎最多算多久" value={h.maxSeconds} lo={1} hi={60} unit="秒" onChange={(v) => put('maxSeconds', v)} />
        </Field>
        <Field label="从前几个好点里挑">
          <Num label="拟人候选点" value={h.nbest} lo={1} hi={10} unit="个" onChange={(v) => put('nbest', v)} />
        </Field>
        <Field label="随意程度" hint="越大越爱走次好的点，0 是只走最好的">
          <Num label="拟人随意程度" value={Math.round(h.looseness * 100)} lo={0} hi={100} unit="%" onChange={(v) => put('looseness', v / 100)} />
        </Field>
        <Field label="最多亏多少胜率" hint="比最好的点差这么多以上就不走">
          <Num label="拟人最多亏" value={Math.round(h.maxLoss * 100)} lo={0} hi={100} unit="%" onChange={(v) => put('maxLoss', v / 100)} />
        </Field>
        <Field label="思考快慢" hint="显然的手快，难选的手慢，整体按它放大">
          <Num label="拟人思考快慢" value={h.paceSeconds} lo={0} hi={30} step={0.5} unit="秒" onChange={(v) => put('paceSeconds', v)} />
        </Field>
        <Field label="最多想多久才落子">
          <Num label="拟人最多想多久" value={h.paceMaxSeconds} lo={1} hi={120} unit="秒" onChange={(v) => put('paceMaxSeconds', v)} />
        </Field>
      </div>
    </Card>
  );
}

function ReviewCards({ c, set }: FormProps) {
  const b = c.bots;
  const g = b.gameAnalysis;
  const put = (k: keyof typeof g, v: number) => set((x) => (x.bots.gameAnalysis[k] = v));
  const percent = (k: 'mistake' | 'dubious' | 'goodGap', label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <Num label={label} value={Math.round(g[k] * 100)} lo={1} hi={99} unit="%" onChange={(v) => put(k, v / 100)} />
    </Field>
  );
  return (
    <>
      <Card title="单步分析" note="在看棋的人自己的设备上算，边算边显示。时间和计算量哪个先到就停，确认必胜必败会提前停。">
        <div class="adm-form">
          <Switch label="开放 AI 分析" hint="关掉后复盘里没有 AI 分析" on={b.analysis} onChange={(v) => set((x) => (x.bots.analysis = v))} />
          <Field label="候选点个数" hint="1 个最快最深，3 个能看到别的选择">
            <Num label="候选点个数" value={b.analysisNbest} lo={1} hi={5} unit="个" onChange={(v) => set((x) => (x.bots.analysisNbest = v))} />
          </Field>
          <Field label="最长时间">
            <Num label="单步分析最长时间" value={b.analysisMaxSeconds} lo={5} hi={600} unit="秒" onChange={(v) => set((x) => (x.bots.analysisMaxSeconds = v))} />
          </Field>
          <Field label="计算量" hint="手机 App 每秒能算约 100 万步">
            <Num label="单步分析计算量" value={wan(b.analysisNodes)} lo={1} hi={10_000} unit="万步" onChange={(v) => set((x) => (x.bots.analysisNodes = nodesOf(v)))} />
          </Field>
          <Switch label="单线程设备由服务器代算" hint="手机微信这类设备算得慢，可以让服务器算" on={b.serverAssist.review} onChange={(v) => set((x) => (x.bots.serverAssist.review = v))} />
        </div>
      </Card>
      <Card title="整盘分析" note="先把每一手快扫一遍，再挑关键手细算。">
        <div class="adm-form">
          <Field label="快扫计算量" hint="每一手">
            <Num label="快扫计算量" value={wan(g.scanNodes)} lo={1} hi={1000} unit="万步" onChange={(v) => put('scanNodes', nodesOf(v))} />
          </Field>
          <Field label="快扫最长时间" hint="每一手">
            <Num label="快扫最长时间" value={g.scanMaxSeconds} lo={1} hi={120} unit="秒" onChange={(v) => put('scanMaxSeconds', v)} />
          </Field>
          <Field label="细算计算量" hint="每个关键手">
            <Num label="细算计算量" value={wan(g.deepNodes)} lo={1} hi={10_000} unit="万步" onChange={(v) => put('deepNodes', nodesOf(v))} />
          </Field>
          <Field label="细算最长时间" hint="每个关键手">
            <Num label="细算最长时间" value={g.deepMaxSeconds} lo={1} hi={600} unit="秒" onChange={(v) => put('deepMaxSeconds', v)} />
          </Field>
          <Field label="最多标几手关键手">
            <Num label="最多标几手关键手" value={g.keyMoves} lo={1} hi={10} unit="手" onChange={(v) => put('keyMoves', v)} />
          </Field>
          {percent('mistake', '失误门槛', '胜率掉这么多以上算失误')}
          {percent('dubious', '疑问手门槛', '掉这么多以上算疑问手，不能高于失误门槛')}
          {percent('goodGap', '好手门槛', '走了最佳点，且比第二好的高出这么多')}
        </div>
      </Card>
    </>
  );
}

function EngineCard({ c, set }: FormProps) {
  const m = c.bots.engineMemoryMb;
  return (
    <Card title="引擎内存" note="大一些深算更顺，太大会崩。改了要等玩家刷新页面才生效。">
      <div class="adm-form">
        <Field label="多线程" hint="电脑、安卓 App">
          <Num label="多线程内存" value={m.multi} lo={16} hi={1024} step={16} unit="MB" onChange={(v) => set((x) => (x.bots.engineMemoryMb.multi = v))} />
        </Field>
        <Field label="单线程" hint="手机浏览器、手机微信">
          <Num label="单线程内存" value={m.single} lo={16} hi={1024} step={16} unit="MB" onChange={(v) => set((x) => (x.bots.engineMemoryMb.single = v))} />
        </Field>
      </div>
    </Card>
  );
}

/** 残局里的 AI：设置和三手胜题库存在一起，不跟着右上角的保存走 */
export function EndgameAiCard({ onOk, onError, onOut }: Notices) {
  const [saved, setSaved] = useState<{ defendNodes: number; defendSeconds: number } | null>(null);
  const [nodes, setNodes] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const run = async (method: 'GET' | 'POST', body?: unknown) => {
    const r = await call<{ defendNodes: number; defendSeconds: number }>(method, method === 'GET' ? '/api/manage/sanshou' : '/api/manage/sanshou/apply', body);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '没成功，再试一次');
    setSaved(r.data);
    setNodes(r.data.defendNodes);
    setSeconds(r.data.defendSeconds);
    if (method === 'POST') onOk('已保存，立即生效');
  };
  useEffect(() => void run('GET'), []);
  if (!saved) return <p class="adm-muted">加载中…</p>;
  const save = async () => {
    setBusy(true);
    await run('POST', { defendNodes: nodes, defendSeconds: seconds });
    setBusy(false);
  };
  return (
    <Card
      title="VCT 的防守方"
      note="玩家走一步，AI 只找一个最顽强的应对。一盘的总时间用大师那一档的。"
      right={
        <button type="button" class="adm-btn adm-btn-primary adm-btn-sm" disabled={busy || (nodes === saved.defendNodes && seconds === saved.defendSeconds)} onClick={() => void save()}>
          {busy ? '保存中…' : '保存'}
        </button>
      }
    >
      <div class="adm-form">
        <Field label="每步最长">
          <Num label="残局每步最长" value={seconds} lo={1} hi={300} unit="秒" onChange={setSeconds} />
        </Field>
        <Field label="计算量">
          <Num label="残局计算量" value={wan(nodes)} lo={0.1} hi={10_000} step={0.1} unit="万步" onChange={(v) => setNodes(nodesOf(v))} />
        </Field>
      </div>
    </Card>
  );
}

/** 「恢复出厂值」：只管 AI 这一页（残局的单独存，不在内）。调试模式的开关不动 */
export function resetAi({ set }: Pick<FormProps, 'set'>): void {
  if (!confirm('把 AI 这一页恢复成出厂值？点「保存」才生效。')) return;
  set((x) => (x.bots = { ...structuredClone(DEFAULT_SITE_CONFIG.bots), debugMode: x.bots.debugMode }));
}
