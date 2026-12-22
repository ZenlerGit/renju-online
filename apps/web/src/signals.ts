import type { Signal } from '@preact/signals';

/** 设置一个状态：给新值，或者给「旧值 → 新值」的函数 */
export type Setter<T> = (v: T | ((old: T) => T)) => void;
export function setterOf<T>(sig: Signal<T>): Setter<T> {
  return (v) => {
    sig.value = typeof v === 'function' ? (v as (old: T) => T)(sig.peek()) : v;
  };
}
