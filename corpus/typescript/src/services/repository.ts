/** Generic keyed in-memory store. */
export class Repository<T> {
  private readonly items = new Map<string, T>();

  add(id: string, item: T): void {
    this.items.set(id, item);
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  all(): T[] {
    return [...this.items.values()];
  }
}
