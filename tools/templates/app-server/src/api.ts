// The screen's way to its own server. Mini starts server/__SERVER__, picks a free port and passes requests through.
import { createHelper, mini, type Helper, type HelperState } from "./mini.js";

let made: Helper | undefined;
/** Made on first use: `mini` works only after `mini.ready()`, which main.tsx waits for. */
const server = () => (made ??= createHelper(mini, { id: "server", command: "__COMMAND__", args: ["${appDir}/server/__SERVER__", "--port", "${port}", "--data", "${dataDir}"] }));
export const start = () => server().start();
/** Ends the server and starts it again: for one that no longer answers. */
export const restart = () => server().restart();
export const onState = (fn: (s: HelperState) => void) => server().subscribe(fn);

/** The server took too long: `restart` is the way out. */
export class NoAnswer extends Error {}

export async function api<T = any>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const r = await server().fetch(path, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) {
    // The server's own words are text. Mini's, when it could not pass the request on, are { code, message }.
    const say = out.error?.message ?? out.error ?? `The server answered ${r.status}.`;
    throw out.error?.code === "timeout" ? new NoAnswer(say) : new Error(say);
  }
  return out as T;
}
