/** 手指挪动超过这么多像素就是在滑动或捏合，不算点 */
const SLOP = 14;
/** 从第一根手指按下到两根都松开，最多这么久 */
const MAX_MS = 350;

type P = Pick<PointerEvent, 'pointerId' | 'pointerType' | 'isPrimary' | 'clientX' | 'clientY' | 'timeStamp'>;

/** 认「双指点一下」：两指一起按下、很快都松开、几乎没挪动。四个方法接在元素的指针事件上，up 返回真就是点成了 */
export function twoFingerTap() {
  const at = new Map<number, { x: number; y: number }>();
  let since = 0;
  let fingers = 0;
  let still = true;
  return {
    down(e: P) {
      if (e.pointerType !== 'touch') return;
      if (e.isPrimary) {
        at.clear();
        since = e.timeStamp;
        fingers = 0;
        still = true;
      }
      at.set(e.pointerId, { x: e.clientX, y: e.clientY });
      fingers++;
    },
    move(e: P) {
      const from = at.get(e.pointerId);
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP) still = false;
    },
    up(e: P): boolean {
      if (!at.delete(e.pointerId)) return false;
      return at.size === 0 && fingers === 2 && still && e.timeStamp - since <= MAX_MS;
    },
    cancel() {
      still = false;
    },
  };
}
