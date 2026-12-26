// Mini's own library, already built (mini.js). The full guide is developer/sdk-reference.md in Mini.
export interface HelperState { phase: "idle" | "starting" | "ready" | "failed"; message?: string; note?: string; logTail?: string }
export interface Helper {
  state(): HelperState; subscribe(fn: (s: HelperState) => void): () => void; start(): Promise<void>; restart(): Promise<void>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
}
export const mini: {
  ready(): Promise<{ context: { workspace: string }; view: { id: string; params?: Record<string, unknown> } }>;
  on(event: string, cb: (e: any) => void): () => void;
  invoke<T = any>(action: string, input?: unknown): Promise<T>;
  ui: { setTitle(title: string, subtitle?: string): void; toast(text: string): void };
};
export function createHelper(host: typeof mini, o: { id: string; command: string; args?: string[]; readyTimeoutMs?: number }): Helper;
