// The leading icon of a tool step: what the step did (search, read, write, send …) or, when the step belongs to an
// installed app that has an icon, that app's own icon, so a person sees "Notes" or "Browser" at a glance. A step that
// deletes or sends keeps its glyph (a bin, a paper plane) over the app's icon, so a risky step is known at a glance. Its state is a
// small mark on the icon's corner (a spinner while it works, a dot while it waits on the person, a triangle when it
// failed, a barred circle when it was denied, a square when it stopped); a finished step is the plain icon. The mark is
// cut out of the icon, so it reads on any background. Every icon is decorative (`aria-hidden`): the row's text names the
// step and says its state.
import { Icon, ICONS, Spinner } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { AGENT_APP_ID, type ActionInfo, type Step } from "../core/types";
import { stepFamily } from "./run/model";

/**
 * Glyphs the kit's set lacks, drawn as the kit draws its own (Lucide outlines on the 24-unit grid; the stroke, caps and
 * joins come from the same `<svg>` attributes as the kit's `Icon`).
 */
export const STEP_GLYPHS: Record<string, string> = {
  // Lucide "file-plus": the kit's `file` with a plus inside.
  create: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M9 15h6"/><path d="M12 18v-6"/>',
  // Lucide "bot": a sub-agent, or a bot the task was handed to.
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  // Lucide "split": several sub-agents side by side.
  fanout: '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>',
  // Lucide "message-circle-question-mark": the agent asks the person.
  ask: '<path d="M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  // Lucide "list-todo": the run's own checklist.
  todo: '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><rect x="3" y="4" width="6" height="6" rx="1"/>',
  // Lucide "camera": a picture of a page or a screen.
  camera: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
  // Lucide "wrench": a tool of no named kind.
  tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
};

/** What a step does, as one glyph: a kit icon name or a `STEP_GLYPHS` key. */
export type StepGlyph = string;

const short = (id = "") => id.replace(/\.v\d+$/, "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The words an action id ends in, by what they do. The first that matches the action's verb wins. */
const VERBS: [RegExp, StepGlyph][] = [
  [/^(search|find|query|grep|glob|recall|lookup|look_?up)$/, "search"],
  [/^(list|sessions|tabs|runs|bots|ls|index)$/, "list"],
  [/^(screenshot|snapshot|picture|capture)$/, "camera"],
  [/^(navigate|visit|browse|goto|go)$/, "globe"],
  [/^(click|fill|type|press|select|hover|scroll|drag)$/, "cursor"],
  [/^(create|new|add|save|import|draft|compose)$/, "create"],
  [/^(delete|remove|trash|forget|clear|purge|deadletter)$/, "trash"],
  [/^(send|publish|share|reply|post|forward|notify)$/, "send"],
  [/^(write|edit|update|patch|replace|append|change|rename|move|set|merge|steer)$/, "edit"],
  [/^(restore|undo|revert|rewind|replay|revisions)$/, "history"],
  [/^(remember|memory|kept|pin)$/, "bookmark"],
  [/^(wake|schedule|remind|trigger|later|at|every|cron)$/, "clock"],
  [/^(run|exec|execute|start|input|test|tests|work|spawn)$/, "play"],
  [/^(read|get|fetch|open|output|about|item|view|show|status|state|files|load|download|health|printout)$/, "file"],
];

/** An app's own word for its kind of work, when the verb says nothing more (`notes.*` is a note, `teamboard.*` a board). */
const APPS: Record<string, StepGlyph> = {
  notes: "note", files: "folder", browser: "globe", web: "globe", editor: "code", terminal: "term", tests: "term", mail: "mail", email: "mail",
  calendar: "cal", contacts: "user", teamboard: "kanban", recipes: "book", docs: "doc", reader: "reader", mcp: "puzzle", pay: "send",
  vault: "lock", sync: "sync", schedule: "clock",
};

/** The Agent's own actions (`agent.*`): the loop's tools, its memory, its bots. */
const AGENT_OWN: [RegExp, StepGlyph][] = [
  [/^agent\.(ask|ask_user)$/, "ask"],
  [/^agent\.(delegate(\.parallel)?|handoff|task\.assign|send|wait|status|cancel)$/, "bot"],
  [/^agent\.(todo|todo\.update|plan\.step\.update|goal(\.\w+)?)$/, "todo"],
  [/^agent\.(plan\.submit|task_graph\.submit)$/, "map"],
  [/^agent\.review\.submit$/, "eye"],
  [/^agent\.run\.script$/, "list"],
  [/^agent\.show\.ui$/, "window"],
  [/^agent\.report\.issue$/, "flag"],
  [/^agent\.board\.(draw|respond)$/, "edit"],
  [/^agent\.escalate\.model$/, "zap"],
  [/^agent\.memory\.(remember|files)$/, "bookmark"],
  [/^agent\.bot\.wake(\.\w+)?$/, "clock"],
  [/^agent\.(bot\.(state|seen)(\.\w+)?|read\.output|activate\.tools)$/, "file"],
  [/^agent\.mail\.send$/, "mail"],
  [/^agent\.skill\.read$/, "book"],
];

/** A step of this risk does this kind of thing, when its action says nothing clearer. */
const RISK: Record<string, StepGlyph> = { destructive: "trash", send_publish: "send", credential: "key", write_external: "edit", write_local: "edit", read: "file" };

/**
 * The glyph for what a step does. In order: the loop's own steps (a question, a sub-agent, several side by side, a plan),
 * a command, the action's verb (a URL makes a read a page), the Agent's own tools, the app's kind of work, the risk the
 * step was classed as, and last a plain tool.
 */
export function stepGlyph(step: Pick<Step, "kind" | "action" | "virtual" | "virtualKind" | "children" | "subRunId" | "input" | "risk" | "diff">): StepGlyph {
  if (step.kind === "model") return "agent";
  if (step.virtualKind === "fanout" || (step.children?.length ?? 0) > 0) return "fanout";
  if (step.virtual === "ask") return "ask";
  if (step.virtual === "delegate" || step.virtual === "handoff" || step.subRunId) return "bot";
  if (step.virtual === "plan") return "map";
  if (step.virtual === "review") return "eye";
  if (step.virtual === "surface") return "window";
  if (step.virtualKind === "escalate") return "zap";
  const a = short(step.action).toLowerCase();
  const parts = a.split(".");
  const app = parts[0] ?? "";
  // A local agent's report on its own work (`local_agent.<kind>`): what it says it did.
  if (step.kind === "agent") return /edit|write|patch/.test(a) ? "edit" : /command|shell|exec|bash/.test(a) ? "term" : /plan|todo/.test(a) ? "todo" : /search|grep|glob/.test(a) ? "search" : /read|view/.test(a) ? "file" : "agent";
  const input = rec(step.input);
  const web = app === "browser" || app === "web" || typeof input.url === "string";
  if (app === "agent") {
    for (const [re, g] of AGENT_OWN) if (re.test(a)) return g;
    if (/^agent\.(run|runs|chat|conversations?)\b/.test(a)) {
      const verb = parts[parts.length - 1] ?? "";
      return /search/.test(verb) ? "search" : /list|board/.test(verb) ? "list" : verb === "cancel" ? "stop" : "agent";
    }
    if (/^agent\.(bot|bots|widget)\b/.test(a)) return /list|runs/.test(parts[parts.length - 1] ?? "") ? "list" : "bot";
  }
  // A command reads as a command whatever its verb (`terminal.input`, `terminal.output`), save a list of sessions.
  if ((app === "terminal" || typeof input.command === "string") && !/^(list|sessions)$/.test(parts[parts.length - 1] ?? "")) return "term";
  // The verb: the last word of the id that names a doing (`notes.revisions.restore` → restore, `browser.tabs.list` → list).
  for (let i = parts.length - 1; i >= 1; i--) {
    // `read_file` reads as `read`.
    const word = parts[i] ?? "";
    const head = word.split("_")[0] ?? "";
    for (const [re, g] of VERBS) {
      if (!re.test(word) && !re.test(head)) continue;
      if (g === "file" && web) return "globe";
      if (g === "play" && app === "tests") return "term";
      if (g === "send" && (app === "mail" || app === "email")) return "send";
      return g;
    }
  }
  if (step.diff) return "edit";
  const own = APPS[app];
  if (own) return own;
  if (app === "agent") return "agent";
  if (web) return "globe";
  const risky = step.risk && RISK[step.risk];
  if (risky) return risky;
  return stepFamily(step as Step) === "read" ? "file" : "tool";
}

/** Risks a person must recognise at a glance: a step classed as one keeps its glyph over its app's icon. */
const LOUD_RISKS: ReadonlySet<string> = new Set(["destructive", "send_publish"]);
/** Glyphs that say "this deletes" or "this sends": they win over the app's icon too, whatever the step's risk. */
const LOUD_GLYPHS: ReadonlySet<StepGlyph> = new Set(["trash", "send"]);

/** Whether a step's glyph leads its row even where its app has an icon: it destroys, or it sends or publishes. */
export function glyphOverApp(step: Parameters<typeof stepGlyph>[0]): boolean {
  return (step.risk !== undefined && LOUD_RISKS.has(step.risk)) || LOUD_GLYPHS.has(stepGlyph(step));
}

/**
 * The installed app whose icon leads a step's row (`appOfAction`), or `undefined` when the glyph leads: a step that is
 * not an app's tool call, and one that deletes, sends or publishes (`glyphOverApp`).
 */
export function stepAppId(step: Parameters<typeof stepGlyph>[0], actions: readonly ActionInfo[] | undefined): string | undefined {
  if (step.kind !== "tool" || step.virtual || glyphOverApp(step)) return undefined;
  return appOfAction(step.action, actions);
}

/** The glyph of a batch of reads: the one they share ("search" for searches alone), else a stack. */
export function batchGlyph(steps: readonly Step[]): StepGlyph {
  const kinds = new Set(steps.map((s) => stepGlyph(s)));
  return kinds.size === 1 ? ([...kinds][0] ?? "layers") : "layers";
}

/** What the mark on the icon's corner says, for a step's state. `undefined`: no mark (a finished step). */
export type StepMark = "running" | "quiet" | "waiting" | "error" | "denied" | "stopped";
export function stepMark(status: Step["status"], quiet = false): StepMark | undefined {
  if (status === "running") return quiet ? "quiet" : "running";
  if (status === "ok") return undefined;
  return status;
}

// ---------------------------------------------------------------- the app a step belongs to

const APP_OF = new WeakMap<readonly ActionInfo[], Map<string, string>>();

/**
 * The installed app an action belongs to (its own id, else the first app whose actions share its first word), or
 * `undefined` for the Agent's own actions and for an action no installed app offers.
 */
export function appOfAction(action: string | undefined, actions: readonly ActionInfo[] | undefined): string | undefined {
  if (!action || !actions?.length) return undefined;
  let map = APP_OF.get(actions);
  if (!map) {
    map = new Map();
    for (const a of actions) {
      if (typeof a?.id !== "string" || typeof a.appId !== "string" || !a.appId) continue;
      map.set(a.id, a.appId);
      const prefix = `${a.id.split(".")[0]}.*`;
      if (!map.has(prefix)) map.set(prefix, a.appId);
    }
    APP_OF.set(actions, map);
  }
  const app = map.get(action) ?? map.get(`${action.split(".")[0]}.*`);
  return app && app !== AGENT_APP_ID ? app : undefined;
}

/** The app's icon, as Mini serves it to apps (`/api/v1/apps/<id>/icon`, the same host the Agent talks to; never a third party). */
export const appIconSrc = (hostUrl: string, appId: string): string => `${hostUrl.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(appId)}/icon`;

const LOADED = new Map<string, boolean>();
const LOADING = new Map<string, Promise<boolean>>();
function probe(src: string): Promise<boolean> {
  const p = LOADING.get(src) ?? new Promise<boolean>((resolve) => {
    if (typeof Image === "undefined") return resolve(false);
    const img = new Image();
    img.onload = () => { LOADED.set(src, true); resolve(true); };
    img.onerror = () => { LOADED.set(src, false); resolve(false); };
    img.src = src;
  });
  LOADING.set(src, p);
  return p;
}

/** The app icon once it has loaded; until then, and when it cannot load, none (the glyph stands in). */
function useAppIcon(src: string | undefined): boolean {
  const [ok, setOk] = useState<boolean>(() => (src ? LOADED.get(src) === true : false));
  useEffect(() => {
    if (!src) return setOk(false);
    const known = LOADED.get(src);
    if (known !== undefined) return setOk(known);
    let live = true;
    void probe(src).then((v) => { if (live) setOk(v); });
    return () => { live = false; };
  }, [src]);
  return ok;
}

// ---------------------------------------------------------------- drawing

/** The rendered size of a glyph in a context: chat rows, and the smaller rows of the side panel and a sub-agent's card. */
export const GLYPH_PX = { row: 14, small: 12 } as const;

/** One glyph at a size, from the kit's set or `STEP_GLYPHS`, with the kit's stroke. */
export function Glyph({ name, size }: { name: StepGlyph; size: number }) {
  const own = STEP_GLYPHS[name];
  if (!own) return <Icon name={Object.hasOwn(ICONS, name) ? name : "box"} size={size} />;
  // The kit's stroke (components.tsx: 2 grid units, at least 1.25 rendered pixels), so a local glyph cannot be told apart.
  const width = Math.round(Math.max(2, (1.25 * 24) / size) * 100) / 100;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ flex: "none" }} dangerouslySetInnerHTML={{ __html: own }} />;
}

/** The mark on the icon's corner. Each state has its own shape, so colour is never the only difference. */
function Mark({ mark }: { mark: StepMark }) {
  if (mark === "running") return <span class="smark" data-m={mark}><Spinner size={8} color="var(--ink2)" /></span>;
  // The failed mark's "!" is a hole in the triangle (even-odd), so it shows whatever is behind it.
  const shape = mark === "quiet" ? <circle cx="5" cy="5" r="2.7" fill="none" stroke="currentColor" stroke-width="1.5" />
    : mark === "waiting" ? <circle cx="5" cy="5" r="3.5" fill="currentColor" />
    : mark === "error" ? <path fill-rule="evenodd" fill="currentColor" d="M4.13 1.55Q5 0 5.87 1.55L9.25 7.55Q10.1 9.05 8.4 9.05H1.6Q-.1 9.05.75 7.55ZM4.35 3.95a.65.65 0 0 1 1.3 0v1.9a.65.65 0 0 1-1.3 0ZM5 6.85a.65.65 0 1 1 0 1.3a.65.65 0 1 1 0-1.3Z" />
    : mark === "denied" ? <><circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="m2.7 7.3 4.6-4.6" stroke="currentColor" stroke-width="1.4" /></>
    : <rect x="1.7" y="1.7" width="6.6" height="6.6" rx="1.3" fill="currentColor" />;
  return <span class="smark" data-m={mark}><svg viewBox="0 0 10 10" width="100%" height="100%" aria-hidden="true">{shape}</svg></span>;
}

/**
 * The leading icon of a step row: the app's icon or the step's glyph, with its state's mark. `small` is the panel's and a
 * sub-agent card's size. `src` is the app icon to try (`appIconSrc`); the glyph shows until it has loaded and when it cannot.
 */
export function StepLead({ glyph, status, quiet, small, src }: { glyph: StepGlyph; status: Step["status"]; quiet?: boolean; small?: boolean; src?: string }) {
  const app = useAppIcon(src);
  const mark = stepMark(status, quiet);
  const size = small ? GLYPH_PX.small : GLYPH_PX.row;
  return (
    <span class="sicon" data-s={status} data-quiet={mark === "quiet" ? "" : undefined} data-mark={mark} data-glyph={app ? undefined : glyph} data-app={app ? "" : undefined} data-size={small ? "sm" : undefined} aria-hidden="true">
      <span class="sglyph">{app && src ? <img src={src} alt="" width={size} height={size} draggable={false} /> : <Glyph name={glyph} size={size} />}</span>
      {mark && <Mark mark={mark} />}
    </span>
  );
}
