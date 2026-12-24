/** 这台设备点开过哪些首页条目（轮播、快捷入口、资讯）：「新」角标点过就不再显示 */
const KEY = 'renju.home.seen';
const MAX = 200;

function read(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function homeSeen(id: string): boolean {
  return read().includes(id);
}

export function markHomeSeen(id: string): void {
  const list = read().filter((x) => x !== id);
  list.push(id);
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {}
}
