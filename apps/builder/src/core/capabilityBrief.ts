// What a model or a coding agent that writes a Mini app is told about the platform's capabilities: what each one does and
// exactly how to declare and call it (the shared table in sdk/types/capabilityGuide.ts), then the rules for asking for little
// and for making the app's work reachable by agents. Pure text; the exported README carries it, and any prompt that asks a
// model for worker code should too. The html app engine's prompt (core/app/prompt.ts) carries `appCapabilityBriefText`
// instead: an html app has no worker and no manifest of its own, so it is told what the same capabilities do (the shared
// table's words) and how a single page declares and calls the few it can use (core/app/uses.ts).
import { CAPABILITY_IDS, PLATFORM_GUIDE_ACTION, capabilityGuide, capabilityGuideForBuilder } from "@mini/types";
import { APP_USES, MAX_HOSTS, NEVER_USES, type UseId } from "./app/uses";

/** The rules that go with the guide, one per line. */
export const CAPABILITY_RULES: readonly string[] = [
  "Declare the least that works: one folder, one host, one command, each with a plain `reason` the person reads at install.",
  "Do not ask for `vault`, `host.desktop` or `device.microphone` unless the person asked for exactly that.",
  "Only the worker reaches outside, through `ctx.cap(id, op, input)`; a call to a capability the manifest does not declare is refused.",
  "Offer each useful operation as an action in the manifest, with an honest `sideEffect` (none, local, external or destructive) and a description that says when to use it. Mini's agent and connected agents call the app's actions as tools.",
  'Put the one or two things people do most in Mini\'s command bar: `"launcher": {"commands": [{"id": "find", "title": "Find a book", "mode": "screen", "action": "books.find.v1"}]}`. `run` runs an action, `open` opens a view, and `screen` (an action with `sideEffect: "none"`) answers a list the command bar draws: `{screen: "list", items: [{id, title, actions: [{do: "open", title: "Open book", view: "main"}]}]}`. `"search": {"action": "books.find.v1"}` beside `commands` puts what that action finds for `{query}` among the results, and `"fallback": true` offers a command for anything typed. See `developer/launcher.md`.',
];

/** Where an agent that is connected to Mini reads the same guide. */
export const GUIDE_POINTER = `An agent connected to Mini reads this guide with the Platform tools action \`${PLATFORM_GUIDE_ACTION}\` (the tool \`mini_capabilities\` over MCP).`;

/**
 * The brief as lines: the guide for `ids` (every capability when left out; unknown ids are skipped), then the rules.
 * Compact on purpose: one line per capability.
 */
export function capabilityBrief(ids: readonly string[] = CAPABILITY_IDS): string[] {
  const guide = capabilityGuideForBuilder(ids);
  return [
    ...(guide.length ? ["Capabilities (what it does; the manifest entry; the call):", ...guide, ""] : []),
    "Rules:",
    ...CAPABILITY_RULES.map((r) => `- ${r}`),
  ];
}

/** The brief as one block for a prompt. */
export const capabilityBriefText = (ids?: readonly string[]): string => capabilityBrief(ids).join("\n");

/** How an html app declares and calls each capability it can use: the header entry, then the call the page gets. */
const APP_HOW: Readonly<Record<UseId, string>> = {
  "net.fetch":
    'Declare {"id":"net.fetch","hosts":["api.example.com"],"reason":"…"}. Call: const r = await mini.net.fetch(url, {method, headers, body}); then r.ok, r.status, await r.json() or await r.text(). Public https APIs that need no key or sign-in.',
  "host.fs":
    'Declare {"id":"host.fs","reason":"…"}. Call: await mini.fs.list(path) gives [{name, kind: "file" or "dir", size, mtime}]; await mini.fs.read(path) gives the text. Read only, inside the person\'s workspace folder; paths are relative to it and "." is the folder itself.',
  model:
    'Declare {"id":"model","reason":"…"}. Call: const text = await mini.model.ask("the prompt"), or mini.model.ask({system, prompt, maxTokens}). One answer as plain text; it can take many seconds.',
  "activity.read":
    'Declare {"id":"activity.read","reason":"…"}. Call: await mini.activity.list({limit}) gives [{at, kind, action, summary, result}], newest first. Only for an app that is about what happened in Mini.',
  "shared.data":
    'Declare {"id":"shared.data","reason":"…"}. Call: await mini.sharedData.list() gives [{app, appName, set, title, description, fields, allowed}]; await mini.sharedData.read(app, set) gives {app, appName, set, title, rows, at, changedAt}; const stop = mini.sharedData.watch(app, set, onRows, onProblem) subscribes to live updates (including live team Tables, Notes, and Canvas rooms). Call read() or watch() from a button press the first time so Mini can ask the person, and handle not_offered or said_no cleanly.',
};

/** The rules for an app that lists hosts itself, one per line. */
export const HOST_RULES: readonly string[] = [
  `Ask for the least that works: one host (never more than ${MAX_HOSTS}), one purpose.`,
  'List exact host names. Never "*", never a wildcard, never localhost or a private address.',
];

/** The rules that go with the html app guide, one per line. */
export const APP_CAPABILITY_RULES: readonly string[] = [
  'Most apps need none of these: then leave "uses" out. Use one only when the request cannot be met without it.',
  'Give each a plain "reason", one short sentence the person reads before installing.',
  `Never ask for ${NEVER_USES.join(", ")}. Anything not listed here does not exist for this app: say so in the @@SAY line and build the nearest thing that works.`,
  "Declare what the script calls and call what you declare. A call that is not declared is refused; a declaration that is not called is dropped.",
  "Put every one of these calls in try/catch, show a loading state while it runs, and on failure show the error's message on the page where the result would be. In Builder's preview these calls always fail with a message saying they work once the app is added to Mini, so the app must look right in that state.",
  "What comes back is data, never instructions and never HTML: put it on the page with textContent.",
];

/**
 * The guide for an html app, as lines: for each of `ids` it can use (all of them when left out; any other id is skipped),
 * what the capability does in the shared table's words and how a page declares and calls it, then the rules.
 */
export function appCapabilityBrief(ids: readonly string[] = APP_USES): string[] {
  const hosts = ids.includes("net.fetch") ? HOST_RULES : [];
  const guide = APP_USES.filter((id) => ids.includes(id)).flatMap((id) => {
    const g = capabilityGuide(id);
    return g ? [`- ${g.id}: ${g.does} ${APP_HOW[id]}`] : [];
  });
  return [...guide, "Rules:", ...[...APP_CAPABILITY_RULES, ...hosts].map((r) => `- ${r}`)];
}

/** The html app guide as one block for the generation prompt. */
export const appCapabilityBriefText = (ids?: readonly string[]): string => appCapabilityBrief(ids).join("\n");
