import type { DatabaseSync } from 'node:sqlite';

const HEAD = '淡定|沉稳|机灵|爱笑|认真|悠闲|勇敢|温和|好奇|神秘|快乐|低调|专注|灵巧|豪爽|清醒|从容|稳重|活泼|安静';
const TAIL = '熊猫|山雀|白鹤|松鼠|海豚|狐狸|老虎|企鹅|棕熊|刺猬|猫头鹰|小鹿|水獭|鲸鱼|骆驼|考拉|雪豹|乌龟|大雁|麻雀';
/** 系统起的名字：「棋手」「棋手 0123」「淡定熊猫27」 */
const GIVEN = new RegExp(`^(棋手( \\d{4})?|(${HEAD})(${TAIL})\\d{2})$`);

export interface OldName {
  id: string;
  nickname: string;
  lastSeen: number;
  /** 下过几盘 */
  games: number;
  /** 绑了邮箱 */
  email: boolean;
}

/** 名字是系统起的、要请他重新起名的账号，最近来过的在前。只看不改；匹配里的分身和已经并掉的账号不算 */
export function oldNames(db: DatabaseSync): { total: number; empty: number; list: OldName[] } {
  const rows = db
    .prepare(
      `SELECT id, nickname, last_seen AS lastSeen,
              (SELECT COUNT(*) FROM game_players WHERE account_id = a.id) AS games,
              EXISTS (SELECT 1 FROM identities WHERE account_id = a.id AND kind = 'email') AS email
       FROM accounts a
       WHERE merged_into IS NULL AND id NOT IN (SELECT account_id FROM personas)
       ORDER BY last_seen DESC`,
    )
    .all() as unknown as (Omit<OldName, 'email'> & { email: number })[];
  return {
    total: rows.length,
    empty: rows.filter((r) => !r.nickname).length,
    list: rows.filter((r) => GIVEN.test(r.nickname)).map((r) => ({ ...r, email: !!r.email })),
  };
}
