/**
 * 复盘推演的「禁点」：后台「功能开关」是总闸（studyBans）；开着时，在意见反馈里输过 BANS_CODE 的设备才有这个按钮。
 */
/** 在意见反馈里原样输入：这台设备打开禁点，再输一次关掉；不当反馈发出 */
export const BANS_CODE = '禁点模式';
const DEVICE_KEY = 'renju.studyBans.device';

/** 这台设备输过暗号（记在本机，直到再输一次） */
export const deviceBansOn = (): boolean => localStorage.getItem(DEVICE_KEY) === '1';
/** 切换这台设备的禁点，返回切换后的状态 */
export function toggleDeviceBans(): boolean {
  const on = !deviceBansOn();
  if (on) localStorage.setItem(DEVICE_KEY, '1');
  else localStorage.removeItem(DEVICE_KEY);
  return on;
}
