// One of this app's shared rooms, kept open while a view needs it, and what to call the people who wrote in it. The replies
// (useTalk.ts), the release checklist (useSignoffs.ts), the round (useRound.ts), what is in the way (useOpenBlockers.ts), the check-in days (useCheckinDays.ts) and the team's own questions
// (useQuestions.ts) each have their own room.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { authorId } from "./checkinBody";
import { explain, type Context, type Update } from "./core";
import { projectPeople, type Client } from "./service";

export type Room<V> = CollabRoom<V, never>;

export const collab = (): MiniCollab | undefined => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } };
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
/** Why a write did not go, in a sentence. `full`: what to do when the room holds no more; `changed`: when someone was first. */
export const whyNot = (e: unknown, what: string, full: string, changed?: string): string => {
  const code = codeOf(e);
  if (code === "collab_too_large") return full;
  if (code === "collab_forbidden") return `${what} Your access to this project is view only.`;
  if (code === "collab_closed") return `${what} You have left this project.`;
  if (code === "collab_conflict" && changed) return `${what} ${changed}`;
  return `${what} ${explain(e)}`;
};

export interface RoomSpec { name: string; validate(id: string, value: unknown): string | null; /** Said before the reason when it does not open. */ failed: string; /** How often this window says it is here. Left out: never. */ presenceMs?: number; /** The room one entry may take, when the usual 32 KB is too little. */ maxEntryBytes?: number }

/** The room of the project (or the team workspace) shown, opened again when the shell names another one or another account. Null while there is none. */
export function useRoom<V>(on: boolean, ctx: Context, spec: RoomSpec): { room: Room<V> | null; problem: string | null; retry(): void } {
  const [state, setState] = useState<{ ctx: Context; room: Room<V> | null; problem: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const c = collab();
    if (!on || !c) return;
    let live = true, opened: Room<V> | null = null, opening = 0;
    // The shell tells the context and the scope apart. Only the room of the very project the page is about will do.
    const here = () => {
      const s = c.scope();
      return s.kind === (ctx.project ? "project" : "workspace") && s.projectId === (ctx.project || undefined) && s.workspaceId === ctx.workspace && s.account === ctx.account ? s : null;
    };
    const open = async () => {
      const turn = ++opening;
      opened?.close();
      opened = null;
      setState(null);
      if (!here()) return;
      try {
        const room = await c.room<V, never>(spec.name, { scope: "team", validate: spec.validate, presenceMs: spec.presenceMs ?? 0, notifySetConfirmation: true, ...(spec.maxEntryBytes ? { maxEntryBytes: spec.maxEntryBytes } : {}) });
        if (!live || turn !== opening || room.scope.key !== here()?.key) { room.close(); return; }
        opened = room;
        setState({ ctx, room, problem: null });
      } catch (e) {
        if (live && turn === opening) setState({ ctx, room: null, problem: `${spec.failed} ${explain(e)}` });
      }
    };
    void open();
    const off = c.onScope(s => { if (!opened || opened.status === "closed" || opened.scope.key !== s.key || opened.scope.self?.id !== s.self?.id) void open(); });
    return () => { live = false; off(); opened?.close(); };
  }, [on, ctx, attempt, spec]);
  const mine = on && state?.ctx === ctx ? state : null;
  return { room: mine?.room ?? null, problem: mine?.problem ?? null, retry: () => setAttempt(n => n + 1) };
}

/** What to call the people who wrote (`by`: their ids): the project's people and the check-ins' authors. The people are asked for only when someone is missing. */
export function useNames(ctx: Context, client: Client, feed: readonly Update[] | null, by: readonly string[], self: { id: string; name: string } | undefined): Map<string, string> {
  const [people, setPeople] = useState<{ ctx: Context; names: Map<string, string> } | null>(null);
  const asked = useRef(new Set<string>()), here = useRef(ctx);
  here.current = ctx;
  useEffect(() => { asked.current = new Set(); }, [ctx]);
  const names = useMemo(() => {
    const all = new Map<string, string>();
    for (const u of feed ?? []) { const id = authorId(u); if (id && u.author?.name.trim() && !all.has(id)) all.set(id, u.author.name.trim()); }
    if (people?.ctx === ctx) for (const [id, name] of people.names) all.set(id, name);
    if (self?.name) all.set(self.id, self.name);
    return all;
  }, [ctx, feed, people, self?.id, self?.name]);
  const missing = by.filter(id => id && !names.has(id) && !asked.current.has(id));
  const who = [...new Set(missing)].sort().join(" ");
  useEffect(() => {
    if (!who) return;
    for (const id of who.split(" ")) asked.current.add(id);
    projectPeople(client, ctx).then(list => { if (here.current === ctx && list) setPeople({ ctx, names: new Map(list.map(p => [p.id, p.name])) }); }, () => { /* the names in the entries do */ });
  }, [who, client, ctx]);
  return names;
}
