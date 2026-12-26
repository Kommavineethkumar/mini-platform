// What the rest of the day already knows (Schedule, Focus and Board), read for the plan and close-out forms. Read-only: each
// app is asked through the read action it publishes, on its own, and only when that action is here now, so an app that is not
// installed is simply absent and is never a failed request. Nothing of Capital goes out: the inputs below hold days, counts
// and "me", never an intention or a note. Titles that come back are data to show, and are never logged.
import { mini } from "@mini/sdk";

/** Schedule's answer with titles, for Mini's own screens; an older Schedule has only the other one. */
export const DAY_ACTION = "schedule.day.v1";
export const EVENTS_ACTION = "schedule.events.list.v1";
export const TASKS_ACTION = "teamboard.tasks.list.v1";
export const FOCUS_ACTION = "focus.digest.list.v1";

/** The most each app is asked for. */
export const EVENTS_ASKED = 100, TASKS_ASKED = 500, DIGESTS_ASKED = 100;
/** Focus looks back at most this many days. */
const FOCUS_DAYS = 90;
/** An app that takes longer than this is left out: the form is there to be filled in, not waited for. */
export const WAIT_MS = 4000;
/** How long the list of actions here is kept. */
const LIST_MS = 5000;

export interface DaySources {
  /** The ids of the actions that can be called here now, or null when that cannot be told. */
  actions(): Promise<ReadonlySet<string> | null>;
  invoke(action: string, input: object): Promise<unknown>;
  workspace(): string | undefined;
}

/** One app's answer, or null: not here, refused, too slow, or the workspace changed while it was asked. */
export async function ask(src: DaySources, action: string, input: object, waitMs = WAIT_MS): Promise<unknown> {
  const workspace = src.workspace();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  const read = (async () => {
    const here = await src.actions();
    if (!here?.has(action) || src.workspace() !== workspace) return null;
    return src.invoke(action, input);
  })().catch(() => null);
  const out = await Promise.race([read, late]);
  clearTimeout(timer);
  return src.workspace() === workspace ? (out ?? null) : null;
}

/** Events that touch the local days `from` to `to`. */
export async function askEvents(src: DaySources, from: string, to: string): Promise<unknown> {
  const days = { from, to, limit: EVENTS_ASKED };
  const here = await src.actions().catch(() => null);
  return (here?.has(DAY_ACTION) ? await ask(src, DAY_ACTION, days) : null) ?? ask(src, EVENTS_ACTION, days);
}
/** The board's tasks. On a team's board only the person's own; a personal board is all theirs, assigned to nobody. */
export const askTasks = (src: DaySources, personal: boolean) => ask(src, TASKS_ACTION, { limit: TASKS_ASKED, ...(personal ? {} : { assignee: "me" }) });
/** Focus blocks finished since `since`; null when that is further back than Focus looks. */
export async function askFocus(src: DaySources, since: number, now: number): Promise<unknown> {
  const days = Math.max(1, Math.ceil((now - since) / 86400000));
  return days > FOCUS_DAYS ? null : ask(src, FOCUS_ACTION, { sinceDays: days, limit: DIGESTS_ASKED });
}

let listed: { at: number; workspace: string | undefined; ids: Promise<ReadonlySet<string> | null> } | null = null;
/** The apps of this workspace, through the SDK. */
export const miniSources: DaySources = {
  actions() {
    const now = Date.now(), workspace = mini.context?.workspace;
    if (!listed || listed.workspace !== workspace || now - listed.at > LIST_MS || now < listed.at) {
      const ids = Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then((r) => {
        const list = (r as { actions?: unknown } | null)?.actions;
        return Array.isArray(list) ? new Set(list.map((a) => String((a as { id?: unknown } | null)?.id))) : null;
      }).catch(() => null);
      listed = { at: now, workspace, ids };
    }
    return listed.ids;
  },
  invoke: (action, input) => mini.call(action, input),
  workspace: () => mini.context?.workspace,
};
