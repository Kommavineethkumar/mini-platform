// One question, asked once. When a view opens or comes back, several of its parts often want the same thing at the same moment:
// which apps are here, or every task of the Board. Each of them still asks; the first one's request answers all of them.
//
// This is no cache: a request answers for half a second from when it was made, whether it is back by then or not, and leaving the
// view or coming back to it ends that at once. After changing what was asked about, call `askAgain`.

/** How long after a question the same one gets the same answer. */
const MOMENT_MS = 500;

/** `now`: asked in this very turn of the page. */
interface Asked { at: number; answer: Promise<unknown>; now: boolean }
/** By the app's own `mini`. */
const asked = new WeakMap<object, Map<string, Asked>>();

/** What this needs of an app's `mini`. The kit never imports @mini/sdk. */
export interface AskHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  on?(name: "visibility", fn: (visible: boolean) => void): (() => void) | undefined;
  readonly context?: { account?: string | undefined; org?: string | undefined; workspace?: string | undefined; project?: string | undefined } | null | undefined;
}

function asksOf(host: Pick<AskHost, "on">): Map<string, Asked> {
  const had = asked.get(host);
  if (had) return had;
  const mine = new Map<string, Asked>();
  asked.set(host, mine);
  // Those who ask again when the view is back hear of it one after the other: what one of them just asked answers the next.
  try { host.on?.("visibility", () => { for (const [key, a] of mine) if (!a.now) mine.delete(key); }); } catch { /* not hosted yet: half a second is all there is */ }
  return mine;
}

/** Asks at once; a host that is not there yet fails like one that refuses. */
const begin = (ask: () => Promise<unknown>): Promise<unknown> => { try { return Promise.resolve(ask()); } catch (e) { return Promise.reject(e); } };

/** `host`: the app's `mini`. `key`: the whole question, with the workspace it is about. */
export function oneAsk<T>(host: Pick<AskHost, "on">, key: string, ask: () => Promise<T>): Promise<T> {
  const all = asksOf(host), had = all.get(key), now = Date.now(), age = had ? now - had.at : 0;
  if (had && age >= 0 && age < MOMENT_MS) return had.answer as Promise<T>;
  const mine: Asked = { at: now, answer: begin(ask), now: true };
  all.set(key, mine);
  queueMicrotask(() => { mine.now = false; });
  // One that failed answers those who waited for it, and nobody after them.
  mine.answer.catch(() => { if (all.get(key) === mine) all.delete(key); });
  return mine.answer as Promise<T>;
}

/** Forgets what was asked: all of it, or one question. The next one who asks is answered anew. */
export function askAgain(host: object, key?: string): void {
  if (key === undefined) asked.get(host)?.clear(); else asked.get(host)?.delete(key);
}

const placeOf = (m: AskHost): string => { try { const c = m.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); } catch { return ""; /* not hosted yet */ } };

/** What the installed, switched-on apps can do here (`{ actions: [{ id }] }`), to know who is here before asking them anything. */
export const actionsHere = <T = unknown>(m: AskHost): Promise<T> => oneAsk(m, `actions ${placeOf(m)}`, () => m.cap("actions.invoke", "list", {})) as Promise<T>;

/** One read of another app, for everyone who wants the same of it. Only for actions that change nothing. */
export const oneRead = <T = unknown>(m: AskHost & { call(action: string, input: unknown): Promise<unknown> }, action: string, input: unknown): Promise<T> =>
  oneAsk(m, readKey(m, action, input), () => m.call(action, input)) as Promise<T>;
const readKey = (m: AskHost, action: string, input: unknown): string => `${action} ${JSON.stringify(input)} ${placeOf(m)}`;
/** The same read, after something that changes its answer. */
export const readAnew = <T = unknown>(m: AskHost & { call(action: string, input: unknown): Promise<unknown> }, action: string, input: unknown): Promise<T> => {
  askAgain(m, readKey(m, action, input));
  return oneRead<T>(m, action, input);
};
