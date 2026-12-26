// A request written without a connection (RequestForms.tsx): its task waits on this device (offlineBoard.ts) and has no id that anybody
// else knows. Which form it came from, and that this person follows it, is kept beside it until the Portal has the task.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { KvStore } from "./personal";
import type { Named } from "./forms";

/** `task`: the id the Portal gave it, once it is sent. */
interface Later { id: string; form: Named; at: number; task?: string }
const KEPT_MS = 30 * 864e5, MAX = 100;
const isLater = (x: unknown): x is Later => { const l = x as Partial<Later> | null; return typeof l?.id === "string" && typeof l.at === "number" && typeof l.form?.id === "string" && typeof l.form.name === "string"; };
const listOf = (v: unknown): Later[] => (Array.isArray(v) ? v.filter(isLater) : []);

export function useAskedLater({ store, key, sentAs, ready, mark }: {
  store: KvStore; key: string;
  /** The Portal's id of a task that was made here, once this window has sent it. */
  sentAs: (id: string) => string | undefined;
  /** What `mark` writes can be written now. */
  ready: boolean;
  /** Keep that this task is this person's request. False when it could not be: then it is tried again later. */
  mark: (task: string, form: Named) => Promise<boolean>;
}) {
  const [sent, setSent] = useState<readonly Later[]>([]);
  const live = useRef({ sentAs, mark }); live.current = { sentAs, mark };
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback((fn: (l: Later[]) => Later[]): Promise<Later[]> => {
    const run = queue.current.then(async () => {
      const raw = await store.get(key), was = listOf(raw), next = fn(was);
      if (JSON.stringify(next) !== JSON.stringify(raw ?? [])) await (next.length ? store.set(key, next) : store.delete ? store.delete(key) : store.set(key, next));
      return next;
    });
    queue.current = run.catch(() => {});
    return run;
  }, [store, key]);
  /** Look for what was sent since: after the board has sent what waited, and once when it opens. */
  const look = useCallback(() => {
    void change((l) => l.flatMap((x) => { const task = x.task ?? live.current.sentAs(x.id); return Date.now() - x.at > KEPT_MS ? [] : [task ? { ...x, task } : x]; }))
      .then((l) => setSent(l.filter((x) => x.task)), () => {});
  }, [change]);
  useEffect(() => { setSent([]); look(); }, [look]);
  useEffect(() => {
    if (!ready || !sent.length) return;
    void (async () => {
      const done = new Set<string>();
      for (const x of sent) if (x.task && await live.current.mark(x.task, x.form)) done.add(x.id);
      if (done.size) await change((l) => l.filter((x) => !done.has(x.id)));
    })().catch(() => {});
  }, [ready, sent, change]);
  const wait = useCallback((id: string, form: Named) => change((l) => [...l, { id, form: { id: form.id, name: form.name }, at: Date.now() }].slice(-MAX)).then(() => {}, () => {}), [change]);
  return { wait, look };
}
