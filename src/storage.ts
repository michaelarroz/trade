export interface Task { id: string; kind: 'signal' | 'submit' | 'reconcile' | 'cancel' | 'reprice' | 'position';
  at: number; created: number; attempts: number; intentId?: string; }
export interface Tx {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<unknown>;
  list<T>(options: { prefix: string; startAfter?: string; limit?: number }): Promise<Map<string, T>>;
  setAlarm?(at: number): Promise<void>;
  deleteAlarm?(): Promise<void>;
}
export interface Store { atomic<T>(fn: (tx: Tx) => Promise<T>): Promise<T>; }
export async function schedule(tx: Tx, task: Task): Promise<void> {
  const old = await tx.get<Task>(`task:${task.id}`);
  if (!old || task.at < old.at) await tx.put(`task:${task.id}`, old ? { ...old, at: task.at } : task);
}
export async function arm(tx: Tx): Promise<void> {
  const tasks = [...(await tx.list<Task>({ prefix: 'task:' })).values()];
  if (tasks.length) await tx.setAlarm?.(Math.min(...tasks.map(t => t.at)));
  else await tx.deleteAlarm?.();
}
export function key(...parts: string[]): string { return parts.map(encodeURIComponent).join(':'); }
export class DurableStore implements Store {
  constructor(private readonly storage: { transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> }) {}
  atomic<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.storage.transaction(async tx => { const result = await fn(tx); await arm(tx); return result; });
  }
}
