// 由动效设计稿（renju-fx/fx-emotes.js）搬来，改动请先在设计稿里改
// 五子棋房间动效：表情片段和落子动画片段。配合 fx.css 使用，不依赖任何库。

/** 表情从出现到消失的总时长（毫秒）。到点后把片段移除。 */
export const EMOTE_MS = 2700;

const wrap = (id: string, inner: string): string => `<div class="em-face em-${id}"><div class="em-b">${inner}</div></div>`;

/** 8 种表情。html 插到头像容器（position: relative）里，再给 .em-face 设 font-size = 头像直径。 */
export const EMOTE_FX: { id: string; zh: string; html: string }[] = [
  { id: 'happy', zh: '开心', html: wrap('happy', '<i class="e l"></i><i class="e r"></i><i class="k l"></i><i class="k r"></i><i class="m"></i><i class="s s1">✦</i><i class="s s2">✦</i>') },
  { id: 'angry', zh: '发怒', html: wrap('angry', '<i class="w l"></i><i class="w r"></i><i class="e l"></i><i class="e r"></i><i class="m"></i><i class="v"><i class="v1"></i><i class="v2"></i><i class="v3"></i><i class="v4"></i></i><i class="p l"></i><i class="p r"></i>') },
  { id: 'awkward', zh: '尴尬', html: wrap('awkward', '<i class="w l"></i><i class="w r"></i><i class="e l"></i><i class="e r"></i><i class="k l"></i><i class="k r"></i><i class="m"></i><i class="d"></i>') },
  { id: 'cry', zh: '流泪', html: wrap('cry', '<i class="w l"></i><i class="w r"></i><i class="e l"></i><i class="e r"></i><i class="t l"></i><i class="t r"></i><i class="m"></i><i class="x l"></i><i class="x r"></i>') },
  { id: 'smug', zh: '得意', html: wrap('smug', '<i class="m"></i><i class="k l"></i><i class="k r"></i><i class="g"><i class="gl"></i><i class="gr"></i><i class="gb"></i><i class="gs"></i></i><i class="s s1">✦</i>') },
  { id: 'question', zh: '疑问', html: wrap('question', '<i class="w l"></i><i class="w r"></i><i class="e l"></i><i class="e r"></i><i class="m"></i><i class="q">?</i>') },
  { id: 'surprised', zh: '惊讶', html: wrap('surprised', '<i class="w l"></i><i class="w r"></i><i class="e l"></i><i class="e r"></i><i class="m"></i><i class="z z1"></i><i class="z z2"></i><i class="z z3"></i>') },
  { id: 'sleep', zh: '睡着', html: wrap('sleep', '<i class="e l"></i><i class="e r"></i><i class="m"></i><i class="n"></i><i class="zz z1">Z</i><i class="zz z2">z</i>') }
];

/**
 * 落子动画：头像从座位跳到交叉点踩一脚，再跳回座位。
 * MOVE_MS 整段时长；MOVE_LAND_MS 脚踩下去的时刻（此时播落子声、亮出真棋子）。
 * 播放期间给座位上的头像加 class "mv-away"（藏起来），给新棋子加 "mv-hold"（踩下去才出现），MOVE_MS 后移除片段。
 */
export const MOVE_MS = 700;
export const MOVE_LAND_MS = 280;

/**
 * 落子动画片段。坐标都是相对同一个定位容器的 px。
 * @param {{x0:number,y0:number,x1:number,y1:number,d:number,face:string,lift?:number}} o
 *   x0,y0 座位头像圆心；x1,y1 交叉点；d 头像直径；face 头像内部的 HTML（比如 <img>）；lift 弧线高度，默认 40。
 */
export function moveHTML(o: { x0: number; y0: number; x1: number; y1: number; d: number; face: string; lift?: number }): string {
  const vars = `--mv-x0:${o.x0}px;--mv-y0:${o.y0}px;--mv-x1:${o.x1}px;--mv-y1:${o.y1}px;--mv-d:${o.d}px` + (o.lift != null ? `;--mv-lift:${o.lift}px` : '');
  return `<div class="mv-fly" style="${vars}"><i class="mv-ring"></i><i class="mv-dust l"></i><i class="mv-dust r"></i><div class="mv-x"><div class="mv-y"><div class="mv-disc">${o.face}</div></div></div></div>`;
}
