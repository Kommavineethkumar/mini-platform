// Mini's own library, already built (mini.js). The full guide is developer/sdk-reference.md in Mini.
export const mini: {
  ready(): Promise<{ context: { workspace: string }; view: { id: string; params?: Record<string, unknown> } }>;
  readonly context: { workspace: string };
  on(event: string, cb: (e: any) => void): () => void;
  /** `cb` runs when events may have been missed. */
  onResync(cb: () => void): () => void;
  /** One of the capabilities in manifest.json. */
  cap<T = any>(capability: string, op: string, args?: unknown): Promise<T>;
  /** Answers an action whose `handler` in manifest.json is "ui". */
  handle(action: string, fn: (input: any) => unknown): () => void;
  invoke<T = any>(action: string, input?: unknown): Promise<T>;
  ui: { setTitle(title: string, subtitle?: string): void; toast(text: string): void };
};
