import { useEffect, useState } from 'preact/hooks';
import { startPlay } from './play.ts';

/** 做一道题之前：做过的、没有题时直接放行；新题先扣体力，不够又不补就 onRefuse。放行了返回 true */
export function usePuzzleGate(id: string | undefined, solved: boolean, onRefuse: () => void): boolean {
  const [ok, setOk] = useState<string | null>(null);
  useEffect(() => {
    if (!id || solved) return;
    let alive = true;
    void startPlay('puzzle', id).then((yes) => alive && (yes ? setOk(id) : onRefuse()));
    return () => void (alive = false);
  }, [id]);
  return !id || solved || ok === id;
}
