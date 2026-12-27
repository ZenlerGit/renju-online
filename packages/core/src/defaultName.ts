const HEAD = '淡定|沉稳|机灵|爱笑|认真|悠闲|勇敢|温和|好奇|神秘|快乐|低调|专注|灵巧|豪爽|清醒|从容|稳重|活泼|安静';
const TAIL = '熊猫|山雀|白鹤|松鼠|海豚|狐狸|老虎|企鹅|棕熊|刺猬|猫头鹰|小鹿|水獭|鲸鱼|骆驼|考拉|雪豹|乌龟|大雁|麻雀';
const AUTO = new RegExp(`^(棋手( \\d{4})?|(${HEAD})(${TAIL})\\d{2})$`);

/** 是系统给过的名字（「棋手」「棋手 0123」「淡定熊猫27」），不是玩家自己写的：当作还没起名 */
export const isDefaultNickname = (name: string): boolean => AUTO.test(name);
