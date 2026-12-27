const HEAD = ['淡定', '沉稳', '机灵', '爱笑', '认真', '悠闲', '勇敢', '温和', '好奇', '神秘', '快乐', '低调', '专注', '灵巧', '豪爽', '清醒', '从容', '稳重', '活泼', '安静'];
const TAIL = ['熊猫', '山雀', '白鹤', '松鼠', '海豚', '狐狸', '老虎', '企鹅', '棕熊', '刺猬', '猫头鹰', '小鹿', '水獭', '鲸鱼', '骆驼', '考拉', '雪豹', '乌龟', '大雁', '麻雀'];
/** 「棋手」是服务器给新账号的占位名，「棋手 0123」是第一天用过的默认名 */
const AUTO = new RegExp(`^(棋手( \\d{4})?|(${HEAD.join('|')})(${TAIL.join('|')})\\d{2})$`);

/** 默认名字，比如「淡定熊猫27」；开头的字不一样，没选头像时也分得清 */
export function defaultNickname(): string {
  const pick = (n: number) => Math.floor(Math.random() * n);
  return `${HEAD[pick(HEAD.length)]}${TAIL[pick(TAIL.length)]}${10 + pick(90)}`;
}

/** 是系统给的名字，不是玩家自己写的 */
export const isDefaultNickname = (name: string): boolean => AUTO.test(name);
