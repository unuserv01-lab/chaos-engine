import type { WorldEvent } from "./types";

type Listener = (event: WorldEvent) => void;

/** In-memory event dispatch. Persistence is handled by the world event ledger. */
export class EventBus {
  private listeners = new Map<string, Set<Listener>>();

  on(type: string, listener: Listener): () => void {
    const bucket = this.listeners.get(type) ?? new Set<Listener>();
    bucket.add(listener);
    this.listeners.set(type, bucket);
    return () => bucket.delete(listener);
  }

  emit(event: WorldEvent): void {
    this.listeners.get(event.type)?.forEach(listener => listener(event));
    this.listeners.get("*")?.forEach(listener => listener(event));
  }
}
