// Which apps a run read and which it changed (docs/design/agent-apps.md), worked out from the steps the run already keeps and
// those of its helpers. Nothing of its own is recorded: the run is the one history. Pure, tested (test/apps-used.test.ts).
//
// The risk the gate put on a step before it ran says whether it only read. A step that did not run is not a use: one that was
// refused is named as not allowed, one that was cut off, or whose effect is not known, only as one that may have changed.
import { classifyActionRisk } from "./permissions";
import { AGENT_APP_ID, type ActionInfo, type Run, type Step } from "./types";
import { isUpkeepStep } from "./virtual-names";

export interface AppUse {
  /** The app's id, or `mcp.<server>` for a connected tool: what a limit is kept under (crates/mini-host/src/app_limits.rs). */
  app: string;
  name: string;
  /** What was read and what was changed, by the action's title, each with how often. Kept in the order it happened. */
  read: Map<string, number>;
  changed: Map<string, number>;
  /** A change that was cut off, or whose effect the app could not confirm. */
  unsure: Map<string, number>;
  /** Refused: by the person's limit on the app, by a rule, or by their no. */
  refused: Map<string, number>;
  /** Writes a dry run only wrote down. */
  tried: Map<string, number>;
}
export interface AppsUsed {
  /** Changed apps first, then the ones only read, each in the order it was first used. */
  apps: AppUse[];
  /** A helper's own record is not here, or an outside agent did work that Mini did not see. */
  partial: boolean;
}

type UsedRun = Pick<Run, "steps"> & Partial<Pick<Run, "id">>;
type Info = Pick<ActionInfo, "id" | "appId" | "appName" | "title" | "sideEffect">;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The app an action belongs to, also when the app is no longer installed. */
function appOf(action: string, info: Info | undefined): { app: string; name: string } {
  const [first = "", second = ""] = action.split(".");
  if (first === "mcp") return { app: `mcp.${second}`, name: capital(second.replace(/[-_]+/g, " ")) };
  return { app: info?.appId ?? first, name: info?.appName || capital(first) };
}

const add = (m: Map<string, number>, title: string) => m.set(title, (m.get(title) ?? 0) + 1);

/** `runs` looks a helper's run up; `actions` is the catalog the view already holds. */
export function appsUsed(run: UsedRun, runs: Readonly<Record<string, UsedRun | undefined>> = {}, actions: readonly Info[] = []): AppsUsed {
  const infoOf = new Map(actions.map((a) => [a.id, a]));
  const found = new Map<string, AppUse>();
  const seen = new Set<string>();
  let partial = false;
  const visit = (r: UsedRun) => {
    if (r.id) { if (seen.has(r.id)) return; seen.add(r.id); }
    for (const s of r.steps) {
      for (const id of [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)]) {
        if (!id) continue;
        const sub = runs[id];
        if (sub) visit(sub); else partial = true;
      }
      if (s.kind === "agent") { partial = true; continue; }
      note(s);
    }
  };
  const note = (s: Step) => {
    // The loop's own tools and the Agent's memory are not apps.
    if (s.kind !== "tool" || s.virtual || isUpkeepStep(s) || !s.action?.includes(".") || s.blocked) return;
    if (s.status === "running" || s.status === "waiting") return;
    const info = infoOf.get(s.action);
    const { app, name } = appOf(s.action, info);
    if (app === AGENT_APP_ID || app === "agent") return;
    const reads = (s.risk ?? classifyActionRisk(s.action, info, s.input)) === "read";
    const into: keyof Pick<AppUse, "read" | "changed" | "unsure" | "refused" | "tried"> | undefined =
      s.status === "denied" ? "refused"
        : reads ? (s.status === "ok" ? "read" : undefined)
          : s.simulated ? "tried"
            : s.status === "ok" && !s.unsettled ? "changed"
              // A write that failed says so itself; one that was stopped, or never confirmed, may have taken effect.
              : s.status === "stopped" || s.unsettled ? "unsure" : undefined;
    if (!into) return;
    const use = found.get(app) ?? { app, name, read: new Map(), changed: new Map(), unsure: new Map(), refused: new Map(), tried: new Map() };
    found.set(app, use);
    add(use[into], info?.title || s.title);
  };
  visit(run);
  const all = [...found.values()];
  const rank = (u: AppUse) => (u.changed.size ? 0 : u.unsure.size ? 1 : u.read.size ? 2 : 3);
  return { apps: all.map((u, i) => ({ u, i })).sort((a, b) => rank(a.u) - rank(b.u) || a.i - b.i).map((x) => x.u), partial };
}

/** The most apps one part of the line names before it counts the rest. */
const NAMED = 3;
function names(uses: readonly AppUse[]): string {
  const shown = uses.length > NAMED ? uses.slice(0, NAMED - 1).map((u) => u.name) : uses.map((u) => u.name);
  const all = uses.length > NAMED ? [...shown, `${uses.length - shown.length} more`] : shown;
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}

/**
 * "Read Notes and Schedule · Changed Board". An app is named once, by the most that was done to it: one that was read and
 * changed is changed. Empty when the run used no app.
 */
export function appsLine(used: AppsUsed): string {
  const rest = new Set(used.apps);
  const take = (which: (u: AppUse) => boolean) => { const got = [...rest].filter(which); for (const u of got) rest.delete(u); return got; };
  const changed = take((u) => u.changed.size > 0), unsure = take((u) => u.unsure.size > 0), read = take((u) => u.read.size > 0);
  const tried = take((u) => u.tried.size > 0), refused = take((u) => u.refused.size > 0);
  return [
    read.length ? `Read ${names(read)}` : "",
    changed.length ? `Changed ${names(changed)}` : "",
    unsure.length ? `May have changed ${names(unsure)}` : "",
    tried.length ? `Would change ${names(tried)}` : "",
    refused.length ? `Not allowed: ${names(refused)}` : "",
  ].filter(Boolean).join(" · ");
}

const counted = (m: ReadonlyMap<string, number>) => [...m].map(([title, n]) => (n > 1 ? `${title} (${n} times)` : title)).join(", ");
/** What was done in one app, for the open list: "Changed: Create task (2 times)", "Read: List tasks". */
export function useWords(u: AppUse): string[] {
  return ([["Changed", u.changed], ["May have changed", u.unsure], ["Read", u.read], ["Would change", u.tried], ["Not allowed", u.refused]] as const)
    .flatMap(([word, m]) => (m.size ? [`${word}: ${counted(m)}`] : []));
}

/** The key an action's app has its limit under. */
export const limitKey = (a: Pick<ActionInfo, "id" | "appId">): string => (a.appId === "mcp" ? a.id.split(".", 2).join(".") : a.appId);

/**
 * What the model is told of the person's limits, or nothing without one. The host refuses the calls whatever is said here;
 * this keeps the agent from hunting for a tool that is not there, or for a way round, and lets it say what to change.
 */
export function limitsNote(actions: readonly ActionInfo[]): string {
  const by = { off: new Set<string>(), read: new Set<string>() };
  for (const a of actions) if (a.agentUse) by[a.agentUse].add(a.appId === "mcp" ? appOf(a.id, a).name : a.appName);
  if (!by.off.size && !by.read.size) return "";
  return [
    "The person limited what agents may do in their apps.",
    by.off.size ? `Not at all: ${[...by.off].sort().join(", ")}.` : "",
    by.read.size ? `Only read: ${[...by.read].sort().join(", ")}.` : "",
    "Do not reach the same data another way (a file, a command, another app). If the request needs it, say which app is limited and that they can change it in Settings › Agent.",
  ].filter(Boolean).join(" ");
}
