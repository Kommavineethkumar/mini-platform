// What the SDK does not expose: the app token (for `GET /api/v1/widgets` and friends) and `view.params`. This is a second,
// read-only listener on the same `window` message channel (CONTRACT § 5). It must be installed before `mini.ready()` so it
// sees `init`. (CHANGE_REQUESTS DB1: `mini.request` / `mini.token`.) Lifecycle goes through the SDK's `mini.on("lifecycle")`.

type Listener<T> = (v: T) => void;

export interface Bridge {
  token(): string | null;
  hostUrl(): string | null;
  onToken(fn: Listener<string>): () => void;
  onViewParams(fn: Listener<unknown>): () => void;
}

interface Env {
  parent: { postMessage(m: unknown, o: string): void } | null;
  listen(cb: (data: unknown, fromParent: boolean) => void): () => void;
}

const windowEnv = (w: Window): Env => ({
  parent: w.parent === w ? null : w.parent,
  listen(cb) { const h = (e: MessageEvent) => cb(e.data, e.source === w.parent); w.addEventListener("message", h); return () => w.removeEventListener("message", h); },
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function createBridge(env: Env = windowEnv(window)): Bridge {
  let token: string | null = null, hostUrl: string | null = null;
  const tokenL = new Set<Listener<string>>(), paramsL = new Set<Listener<unknown>>();

  env.listen((data, fromParent) => {
    if (!fromParent || !isObj(data) || data.mini !== 1 || typeof data.type !== "string") return;
    switch (data.type) {
      case "init":
        if (typeof data.token === "string") token = data.token;
        if (typeof data.hostUrl === "string") hostUrl = data.hostUrl.replace(/\/+$/, "");
        break;
      case "token":
        if (typeof data.token === "string") { token = data.token; tokenL.forEach((f) => f(data.token as string)); }
        break;
      case "command":
        if (data.name === "view.params") paramsL.forEach((f) => f((data.args as { params?: unknown } | undefined)?.params));
        break;
    }
  });

  const sub = <T,>(set: Set<Listener<T>>) => (fn: Listener<T>) => { set.add(fn); return () => { set.delete(fn); }; };
  return {
    token: () => token,
    hostUrl: () => hostUrl,
    onToken: sub(tokenL),
    onViewParams: sub(paramsL),
  };
}
