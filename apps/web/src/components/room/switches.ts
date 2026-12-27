/**
 * 房间改版的开关：只在 herz 明确要求保留两种做法时才加。
 * 存在本机 localStorage，默认值就是要上线的那一种；在房间布局调试台里切换。
 */
export const ROOM_SWITCHES = {
  /** 结束卡按刚下完那局的颜色和名字写；关 = 用下一局的颜色（旧做法） */
  resultByFinishedGame: { label: '结束卡按刚下完那局写', def: true },
  /** 2v2 座位上显示黑白标识；关 = 不显示 */
  teamColorMarks: { label: '2v2 显示黑白标识', def: true },
  /** 聊天有位置才显示最近几条；关 = 一直显示（旧做法） */
  chatOnlyWhenRoom: { label: '聊天有位置才显示', def: true },
  /** 名字放头像右边，下面显示每人剩余时间；关 = 名字在下（旧做法） */
  nameBesideAvatar: { label: '名字放头像右边 + 时间条', def: false },
} as const;

export type RoomSwitch = keyof typeof ROOM_SWITCHES;
const PREFIX = 'renju.room-switch.';

export function roomSwitch(k: RoomSwitch): boolean {
  try {
    const v = localStorage.getItem(PREFIX + k);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    /* 隐私模式下读不到，用默认值 */
  }
  return ROOM_SWITCHES[k].def;
}

export function setRoomSwitch(k: RoomSwitch, on: boolean): void {
  try {
    localStorage.setItem(PREFIX + k, on ? '1' : '0');
  } catch {
    /* 存不了就只在本次页面生效 */
  }
}
