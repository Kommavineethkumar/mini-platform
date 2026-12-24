// Words typed into a box that can go away before they are sent: an edit closed with Escape, an answer half written when
// the person goes to look something up. They wait in this view's memory until the box is back; nothing is stored, and a
// reload or a closed view drops them.

export interface KeptWords<T> {
  get(view: object, key: string): T | undefined;
  /** Keep `value` for `key`; undefined forgets it. */
  set(view: object, key: string, value: T | undefined): void;
}

/** What was typed, by the box it was typed into, for each view (its controller). Past `max` boxes the oldest is forgotten. */
export function keptWords<T>(max = 20): KeptWords<T> {
  const views = new WeakMap<object, Map<string, T>>();
  return {
    get: (view, key) => views.get(view)?.get(key),
    set(view, key, value) {
      const kept = views.get(view) ?? new Map<string, T>();
      views.set(view, kept);
      kept.delete(key);
      if (value === undefined) return;
      kept.set(key, value);
      const oldest = kept.keys().next();
      if (kept.size > max && !oldest.done) kept.delete(oldest.value);
    },
  };
}
