/** 段位名字的成套方案，后台一键换上；第几个名字给第几段，从低到高。段位比名字多时，后面的保持原来的名字 */
export interface TierNameSet {
  id: string;
  name: string;
  tiers: string[];
}

export const TIER_NAME_SETS: TierNameSet[] = [
  { id: 'shape', name: '棋形', tiers: ['落子', '连二', '活三', '冲四', '四三', '五连'] },
  { id: 'road', name: '棋路', tiers: ['执子', '见形', '布阵', '争先', '妙手', '入神'] },
];
