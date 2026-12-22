import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { RoomModel } from './useRoomView.tsx';

/** 房间页算好的全部东西（状态、计算结果、操作），房间页里的各块从这里取 */
export const RoomCtx = createContext<RoomModel | null>(null);

export function useRoom(): RoomModel {
  return useContext(RoomCtx)!;
}
