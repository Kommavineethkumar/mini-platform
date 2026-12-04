/** The environment a window's shell shows: `window.__MINI__.environment`, injected by the desktop. */
export type MiniEnvironment = { id: string; name: string; kind: "local" | "remote" };

/** The one typed view of `window.__MINI__` (existing inline casts elsewhere are left alone). */
export type MiniGlobal = {
  token: string;
  hostUrl: string;
  desktop?: boolean;
  platform?: string;
  windowId?: string;
  runtimeId?: string;
  environment?: MiniEnvironment;
};

/** What the desktop injected, or `undefined` outside a desktop window. */
export const mini = (): MiniGlobal | undefined =>
  typeof window === "undefined" ? undefined : (window as Window & { __MINI__?: MiniGlobal }).__MINI__;
