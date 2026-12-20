/**
 * 我的棋谱、收藏、残局进度存在哪：
 * 'local'：存这台设备的浏览器（localStorage），换设备、清浏览器数据会丢。
 * 'server'：存服务器，挂在账号下（要先有账号，见 规划-首页与账号.md 第四节）。
 */
export const STORAGE_MODE: 'local' | 'server' = 'local';
