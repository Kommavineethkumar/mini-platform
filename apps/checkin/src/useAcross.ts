// Reads the projects for "All your projects' check-ins" (across.ts), a few at a time, and gives each one as it arrives.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { closedProjects, latestOf, readProjects, type Project, type Row } from "./across";
import { explain, personal, type Context } from "./core";
import { savedHistory, type Client } from "./service";

/** Projects read at once. */
const AT_ONCE = 3;
/** Enough to find the newest one a person wrote among the ones Mini posts each week. */
const LOOK = 20;
/** The page opened again within this time shows what was read. */
const FRESH_MS = 30_000;
const enc = encodeURIComponent;

/** Does `work` for each of `list`, at most `n` at once, in order, for as long as `on` says so. */
export async function fewAtOnce<T>(list: readonly T[], n: number, on: () => boolean, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { for (let item = list[next++]; item !== undefined && on(); item = list[next++]) await work(item); }));
}

export interface Across { rows: Row[] | null; /** Projects that are finished or put away, which the page leaves out. */ closed: number; reading: boolean; problem: string | null; retry(id?: string): void }

export function useAcross(on: boolean, ctx: Context, client: Client): Across {
  const org = ctx.org, account = ctx.account;
  const [state, setState] = useState<{ org?: string; account?: string; rows: Row[] | null; closed: number; reading: boolean; problem: string | null; at: number }>({ rows: null, closed: 0, reading: false, problem: null, at: 0 });
  const turn = useRef(0), latest = useRef(state);
  latest.current = state;
  const readOne = useCallback(async (project: Project): Promise<Row> => {
    try {
      const reply = await client.request<{ updates?: unknown }>("GET", `projects/${enc(project.id)}/updates?limit=${LOOK}`);
      return { project, update: latestOf(savedHistory(reply?.updates, "Its check-ins came back incomplete.")) };
    } catch (e) { return { project, problem: explain(e) }; }
  }, [client]);
  const put = (row: Row) => setState(s => ({ ...s, rows: s.rows?.map(r => (r.project.id === row.project.id ? row : r)) ?? null }));

  const read = useCallback(async () => {
    const mine = ++turn.current, live = () => turn.current === mine;
    setState(s => ({ ...(s.org === org && s.account === account ? s : { rows: null, closed: 0 }), org, account, reading: true, problem: null, at: Date.now() }));
    try {
      const all = readProjects(await client.request("GET", "me"), org), closed = new Set<string>();
      // Whether a project is finished is only in its workspace's own list. One that cannot be read leaves nothing out.
      await fewAtOnce([...new Set(all.map(p => p.workspace))], AT_ONCE, live, async w => {
        const answer = await client.request("GET", `workspaces/${enc(w)}/projects`).catch(() => null);
        for (const id of closedProjects(answer)) closed.add(id);
      });
      if (!live()) return;
      const open = all.filter(p => !closed.has(p.id));
      // Read again: what was there stays until its new answer comes.
      setState(s => ({ ...s, closed: closed.size, rows: open.map(project => ({ ...(s.rows?.find(r => r.project.id === project.id) ?? {}), project })) }));
      await fewAtOnce(open, AT_ONCE, live, async project => { const row = await readOne(project); if (live()) put(row); });
      if (live()) setState(s => ({ ...s, reading: false }));
    } catch (e) { if (live()) setState(s => ({ ...s, reading: false, problem: explain(e) })); }
  }, [client, org, account, readOne]);

  useEffect(() => {
    if (!on || personal(ctx) || !org) return;
    const s = latest.current;
    if (s.org !== org || s.account !== account || Date.now() - s.at > FRESH_MS) void read();
    const stop = mini.on("visibility", v => { if (v && Date.now() - latest.current.at > FRESH_MS) void read(); });
    return stop;
  }, [on, read]);
  useEffect(() => () => { turn.current++; }, []);

  const here = state.org === org && state.account === account;
  return {
    rows: here ? state.rows : null, closed: here ? state.closed : 0, reading: here ? state.reading : on, problem: here ? state.problem : null,
    retry: id => {
      const row = id && state.rows?.find(r => r.project.id === id);
      if (!row) { void read(); return; }
      const mine = turn.current;
      put({ project: row.project });
      void readOne(row.project).then(r => { if (turn.current === mine) put(r); });
    },
  };
}
