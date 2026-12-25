/**
 * Tell Recipes that something the person did just happened, so a routine that waits for it can run ("When a page is
 * bookmarked"). One small message through `recipes.trigger.event.v1`; what may be sent for each event is in
 * docs/design/cross-app-flow.md ("Apps to Recipes"): names, ids and addresses, never the text of a note or a page.
 * The one exception is there too: what changed on a watched page, where the person ticked it.
 *
 * - Best effort: it never throws, and it never holds the action up for more than `WAIT_MS`. Recipes only takes the message
 *   and starts its runs afterwards. In a worker, `await` it: the host drops a call the worker did not wait for.
 * - Nothing is sent when Recipes is not installed.
 * - No loops: only the person's own doing counts (the person, or the app's own view or timer). What a recipe's step, an
 *   agent or another app asked this app to do sends nothing, so a routine cannot start itself again.
 *
 * No imports, so a QuickJS worker can bundle it.
 */
export const ROUTINE_EVENT_ACTION = "recipes.trigger.event.v1";
export const WAIT_MS = 1500;

/** What an event is about. Names, ids and addresses only. */
export type RoutineEventPayload = Readonly<Record<string, string | number>>;

type Listing = { actions?: readonly { id?: unknown }[] } | null | undefined;
type Caller = { kind?: string; appId?: string } | undefined;

/** Did the person do this, as far as routines go: themselves, or through this app's own view or timer? */
export function startsRoutines(caller: { actor?: Caller; task?: string }, self: string): boolean {
  if (caller.task) return false;
  const a = caller.actor;
  return a?.kind === "user" || a?.kind === "system" || (a?.kind === "app" && a.appId === self);
}

async function send(list: () => Promise<Listing>, invoke: (action: string, input: unknown) => Promise<unknown>, event: string, payload: RoutineEventPayload): Promise<void> {
  const tell = async () => {
    const has = (await list())?.actions?.some((a) => a.id === ROUTINE_EVENT_ACTION);
    if (has) await invoke(ROUTINE_EVENT_ACTION, { event, payload });
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => { if (typeof setTimeout === "function") timer = setTimeout(resolve, WAIT_MS); });
  try { await Promise.race([tell(), late]); } catch { /* the action itself is done: a routine that did not start is not its failure */ }
  finally { if (timer !== undefined) clearTimeout(timer); }
}

/** From a worker action, after what it did is saved. `self` is the app's own id. */
export async function tellRoutines(
  ctx: { actor?: Caller; task?: string; cap(capability: string, op: string, args?: unknown): Promise<unknown>; invoke?(action: string, input?: unknown): Promise<unknown> },
  self: string, event: string, payload: RoutineEventPayload,
): Promise<void> {
  const invoke = ctx.invoke;
  if (!invoke || !startsRoutines(ctx, self)) return;
  await send(async () => (await ctx.cap("actions.invoke", "list", {})) as Listing, (action, input) => invoke.call(ctx, action, input), event, payload);
}

/** From a view, after the person's press is saved. The view does not need to wait for it. */
export async function tellRoutinesFromView(
  mini: { cap(capability: string, op: string, args?: unknown): Promise<unknown>; call(action: string, input?: unknown): Promise<unknown> },
  event: string, payload: RoutineEventPayload,
): Promise<void> {
  await send(async () => (await mini.cap("actions.invoke", "list", {})) as Listing, (action, input) => mini.call(action, input), event, payload);
}
