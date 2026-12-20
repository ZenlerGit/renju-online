export class StoreFullError extends Error {
  readonly limit: number;
  constructor(limit: number, message = `已达上限（${limit} 条）`) {
    super(message);
    this.name = 'StoreFullError';
    this.limit = limit;
  }
}

export interface Store<T extends { id: string }> {
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  put(item: T): Promise<void>;
  remove(id: string): Promise<void>;
}
