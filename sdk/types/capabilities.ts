// What each capability means to a person: the one table the shell's install review and Builder's install preview both read, so
// they cannot drift (plain data and pure functions; no UI, no state). `CAPABILITY_IDS` is the host's list
// (crates/mini-contract CAPABILITIES); sdk/js/test/capabilityTable.test.ts pins it to the Rust source and every id to a case below.
import type { CapabilityRequest } from "./index";

export const CAPABILITY_IDS = [
  "storage.kv", "storage.docs", "storage.person", "host.fs", "host.git", "host.pty", "host.process", "net.fetch", "host.webview", "vault", "model", "condense",
  "actions.invoke", "notify", "portal.api", "shell.views", "activity.read", "browser.data", "schedule", "speech", "device.microphone",
  "shell.sidebar", "host.service", "host.metrics", "system.read", "collab.messages",
  "channels.read", "channels.send", "host.desktop", "skills.write", "shell.launcher", "shell.settings", "web.pdf", "net.listen", "web.data", "web.api", "shared.data", "collab.room",
] as const;

export interface CapInfo { id: string; title: string; sentence: string; sensitive: boolean }

/** Second parts under which a country's names are registered (`co.uk`), and endings of one country only. As in host_range.rs. */
const SECOND = new Set(["ac", "co", "com", "edu", "go", "gob", "gouv", "gov", "ltd", "mil", "ne", "net", "nom", "or", "org", "plc", "sch"]);
const EXACT = new Set(["me.uk", "nhs.uk", "id.au", "asn.au", "firm.in", "gen.in", "ind.in", "my.id", "web.id"]);

/**
 * What one entry of `net.fetch` `hosts` reaches when that is more than one site: "any website", "any website ending in .com".
 * Undefined for a named host and for one site's subdomains. The host's `mini_contract::host_range`; both run
 * sdk/js/contract/host-range.cases.json.
 */
export function wideHost(entry: string): string | undefined {
  const host = entry.trim().toLowerCase().replace(/:\d+$/, "");
  if (host === "*" || host === "*.*") return "any website";
  if (!host.startsWith("*.")) return undefined;
  const end = host.slice(2).replace(/\.+$/, "");
  const parts = end.split(".");
  const [first = "", country = ""] = parts;
  const registry = parts.length === 1 ? first !== "" && !["internal", "local", "localhost"].includes(first)
    : parts.length === 2 && ((country.length === 2 && SECOND.has(first)) || EXACT.has(end));
  return registry ? `any website ending in .${end}` : undefined;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const join = (xs: string[], max = 3) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);

/** An action as a person reads it: the app it belongs to and what it does there. */
export interface ActionName { app: string; title: string }

/** "Add an entry" reads "add an entry" inside a sentence; "AI model" keeps its case. */
const inside = (t: string): string => (/^\p{Lu}(?!\p{Lu})/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);

/** What an action does, beside its app's name: "Add a client to Client book" is "add a client", since the name stands there already. */
export function actionInApp({ app, title }: ActionName): string {
  const at = app && title.endsWith(` ${app}`) ? title.slice(0, -app.length - 1) : "";
  const said = / shared in$/.test(at) ? at.replace(/in$/, "there") : / into$/.test(at) ? `${at} it` : / (?:to|in|from)$/.test(at) ? at.replace(/ \S+$/, "") : title;
  return inside(said);
}

/** Without the app that offers it, an id still reads as words: `spending.linked.update.v1` is Spending, "linked update". */
function readableAction(id: string): ActionName {
  const [first = "", ...rest] = id.split(".").slice(0, -1);
  return { app: first === "*" ? "" : first.charAt(0).toUpperCase() + first.slice(1), title: rest.join(" ").replace(/[_-]/g, " ") };
}

const ANY_APP = "any app that has it";

/** Action ids by app, in the order given. An id nobody can name is read as words; a `*.` pattern is any app that has it. */
function byApp(ids: readonly string[], names: Readonly<Record<string, ActionName>>): [app: string, titles: string[]][] {
  const apps = new Map<string, string[]>();
  for (const id of ids) {
    const n = Object.hasOwn(names, id) ? names[id] : undefined;
    const { app, title } = n ? { app: n.app, title: actionInApp(n) } : readableAction(id);
    apps.set(app || ANY_APP, [...(apps.get(app || ANY_APP) ?? []), title]);
  }
  return [...apps];
}
const and = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * Action ids in plain words, by app: "Spending (add an entry, see linked entries) and Notes (list notes)", made as the host's
 * review makes it (mini_contract::invoke_scope `in_words`). `names` are the actions someone could name. Never an id.
 */
export const actionsInWords = (ids: readonly string[], names: Readonly<Record<string, ActionName>> = {}): string =>
  and(byApp(ids, names).map(([app, titles]) => `${app} (${join(titles, 4)})`));

/** Only the apps those actions belong to, for a short line: "Spending, Notes and other apps". */
export const actionApps = (ids: readonly string[], names: Readonly<Record<string, ActionName>> = {}): string => {
  const apps = byApp(ids, names).map(([app]) => app);
  const known = apps.filter((a) => a !== ANY_APP);
  return and(known.length < apps.length ? [...known, "other apps"] : known);
};

/**
 * What an app does with a capability, as a refusal says it. The same words as the host's (mini_contract `capability_use`);
 * sdk/js/test/testing.test.ts pins this table to that source.
 */
const CAPABILITY_USE: Record<(typeof CAPABILITY_IDS)[number], string> = {
  "storage.kv": "use its own storage",
  "storage.docs": "use its own search index",
  "storage.person": "use your own data across workspaces",
  "host.fs": "use your files",
  "host.git": "use Git",
  "host.pty": "use the terminal",
  "host.process": "run programs on this computer",
  "net.fetch": "use the network",
  "host.webview": "show web pages",
  "vault": "use the vault",
  "model": "use AI models",
  "condense": "shorten or translate text",
  "actions.invoke": "use other apps",
  "notify": "show notifications",
  "portal.api": "use your organisation's portal",
  "shell.views": "open other apps",
  "activity.read": "read the activity log",
  "browser.data": "use browser data",
  "schedule": "use reminders and schedules",
  "speech": "use speech on this device",
  "device.microphone": "use the microphone",
  "shell.sidebar": "use the sidebar",
  "host.service": "run a helper program",
  "host.metrics": "see Mini's own resource use",
  "system.read": "see this computer's resource use",
  "collab.messages": "use team messages",
  "channels.read": "see your connected chats",
  "channels.send": "send messages to your chats",
  "host.desktop": "use other programs",
  "skills.write": "save skills",
  "shell.launcher": "change the command bar",
  "shell.settings": "change everyday settings",
  "web.pdf": "save PDFs from the web",
  "net.listen": "answer other programs on this computer",
  "web.data": "read data from websites",
  "web.api": "use website APIs",
  "shared.data": "read data other apps share",
  "collab.room": "read its own team rooms",
};

/** The host's refusal of an access the person declined or took back: what it is in plain words, and where to allow it. */
export function notAllowedText(appName: string, id: string): string {
  const what = Object.hasOwn(CAPABILITY_USE, id) ? CAPABILITY_USE[id as keyof typeof CAPABILITY_USE] : "do this";
  return `${appName} is not allowed to ${what}. You can allow it on ${appName}${/s$/i.test(appName) ? "'" : "'s"} page in the Library.`;
}

/** What a person is told about one capability request: a title, a plain sentence, and whether it is lit as sensitive. */
export function capabilityInfo(id: string, c: Partial<CapabilityRequest> & { constraints?: unknown } = {}): CapInfo {
  const k: Record<string, unknown> = { ...((c.constraints as object) ?? {}), ...c };
  const reason = typeof c.reason === "string" && c.reason ? c.reason : "";
  const hosts = list(k.hosts);
  const roots = list(k.roots);
  const cmds = list(k.commands);
  const rw = k.mode === "rw";
  switch (id) {
    case "storage.kv": return { id, title: "Its own storage", sentence: "Keep its own data on this computer", sensitive: false };
    case "storage.docs": return { id, title: "Its own search index", sentence: "Search its own documents in this workspace", sensitive: false };
    case "host.fs":
      return { id, title: rw ? "Files (read and change)" : "Files (read)", sentence: `${rw ? "Read and change" : "Read"} files in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: rw };
    case "host.git": return { id, title: rw ? "Git (read and change)" : "Git (read)", sentence: `${rw ? "See and change (stage, commit, worktrees, fetch and push)" : "See (status, diffs, history)"} git repositories in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: rw };
    case "host.pty": return { id, title: "Terminal", sentence: "Open terminal sessions on this computer", sensitive: true };
    case "host.process": return { id, title: "Run programs", sentence: cmds.length ? `Run programs on this computer: ${join(cmds)}` : "Run programs on this computer", sensitive: true };
    case "net.fetch": {
      // The wide ones come first, so none of them is folded into "and 2 more".
      const wide = [...new Set(hosts.flatMap((h) => wideHost(h) ?? []))];
      const named = wide.includes("any website") ? "any website" : join([...wide, ...hosts.filter((h) => !wideHost(h))], Math.max(3, wide.length));
      return { id, title: "Network", sentence: `${hosts.length ? `Send and receive data with ${named}` : "Send and receive data over the internet"}${k.askLocal === true ? " and, if you say yes each time, addresses on your own network" : ""}`, sensitive: wide.length > 0 || !hosts.length };
    }
    // Not capabilities an app can ask for: what a person said always to while using one (crates/mini-host/src/net_ask.rs).
    case "net.fetch.local": return { id, title: "An address on your own network", sentence: typeof k.at === "string" ? `Reach ${k.at} on your own network` : "Reach an address on your own network", sensitive: true };
    case "vault.send": return { id, title: "Send a saved key", sentence: `Send ${typeof k.item === "string" && k.item ? `“${k.item}”` : "a saved key or password"}${typeof k.origin === "string" ? ` to ${k.origin.replace(/^https:\/\/(.*?)(?::443)?$/, "$1").replace(/^(http:.*):80$/, "$1")}` : ""}. It is never shown to the app`, sensitive: true };
    // The same: one source of website data, and the site its rows come from.
    case "web.data.source": return { id, title: "Data from a website", sentence: `Read ${typeof k.name === "string" && k.name ? `“${k.name}”` : "one source of website data"}${typeof k.site === "string" ? ` from ${k.site}` : ""}`, sensitive: false };
    // The same: reading with one website API, and one call of it that changes something there.
    case "web.api.read": return { id, title: "Reading from a website as you", sentence: `Read ${typeof k.site === "string" ? `from ${k.site}` : "from a website"} as you`, sensitive: true };
    case "web.api.change": return { id, title: "Changing something on a website", sentence: `${typeof k.name === "string" && k.name ? `Do “${k.name}”` : "Change something"}${typeof k.site === "string" ? ` on ${k.site}` : " on a website"} as you`, sensitive: true };
    case "web.api": return { id, title: "Website APIs", sentence: "Call the website APIs you made in the Browser, with your sign-in there: you are asked about each one, and each time before anything is changed", sensitive: true };
    case "shared.data.set": return { id, title: "Data from another app", sentence: `Read ${typeof k.title === "string" && k.title ? `“${k.title}”` : "one set of data"}${typeof k.appName === "string" && k.appName ? ` from ${k.appName}` : ""}`, sensitive: true };
    // The same: changing one kind of record in another app made in Builder (crates/mini-host/src/made_access.rs).
    case "apps.records.change": return { id, title: "Changes in another app", sentence: `${k.reach === "remove" ? "Remove" : "Add and change"} ${typeof k.title === "string" && k.title ? `“${k.title}”` : "what another app keeps"}${typeof k.appName === "string" && k.appName ? ` in ${k.appName}` : ""}${k.reach === "team" ? ", for everyone who shares it" : ""}`, sensitive: true };
    case "shared.data": {
      const kinds = Array.isArray(k.kinds) ? k.kinds.filter((x) => typeof x === "string").join(", ") : "";
      return { id, title: "Data from other apps", sentence: kinds ? `See which of your other apps keep records of these kinds, and read them: ${kinds}. You are asked about each app` : "Read data your other apps offer, set by set: you are asked about each one", sensitive: false };
    }
    case "collab.room": return { id, title: "Its own team rooms", sentence: "Read its own team collab rooms in this workspace or project", sensitive: false };
    case "web.data": return { id, title: "Website data", sentence: "Read data from websites, source by source: you are asked about each one, and Mini fetches it signed in nowhere", sensitive: false };
    case "net.listen": return { id, title: "Answering other programs", sentence: "Answer other programs on this computer, at an address only this computer can reach, while its window is open", sensitive: true };
    case "host.webview": return { id, title: "Web pages", sentence: "Show web pages inside Mini", sensitive: false };
    case "vault": return { id, title: "Vault", sentence: "Use saved logins and keys when you or a rule allows it. Secrets are never shown to the app", sensitive: true };
    case "model": return { id, title: "AI models", sentence: "Ask your connected AI models, using your keys", sensitive: false };
    case "condense": return { id, title: "Shorten or translate text", sentence: "Shorten or translate text it shows you with your AI model, for display only", sensitive: false };
    case "actions.invoke": {
      // Narrowed with `actions` (mini_contract::invoke_scope): the same words as the host's install review.
      const only = list(k.actions);
      return { id, title: "Other apps", sentence: only.length ? `Use only these actions of other apps: ${actionsInWords(only, (k.actionNames ?? {}) as Record<string, ActionName>)}` : "Use actions that other apps offer", sensitive: false };
    }
    case "notify": return { id, title: "Notifications", sentence: "Show progress and messages in Mini", sensitive: false };
    case "portal.api": return { id, title: "Portal", sentence: "Talk to your organisation's portal as you", sensitive: true };
    case "shell.views": return { id, title: "Open other apps", sentence: "Open other apps and hand them what to do", sensitive: false };
    case "schedule": return { id, title: "Schedule", sentence: "Run its own actions on a schedule while Mini is open", sensitive: false };
    // The same words as the host's install review (crates/mini-host/src/apps.rs).
    case "web.pdf": return { id, title: "PDFs from the web", sentence: "Save a PDF you choose, from a public web address or your Downloads, into the PDFs folder of your workspace", sensitive: false };
    case "speech": return { id, title: "Speech on this device", sentence: "Download speech models to this computer when you ask, and remove them", sensitive: false };
    case "device.microphone": return { id, title: "Microphone", sentence: "Use your microphone while you talk to it", sensitive: true };
    case "activity.read": return { id, title: "Activity log", sentence: "Read the activity log", sensitive: true };
    case "host.metrics": return { id, title: "Mini's own resource use", sentence: "See how much memory, processor and disk space Mini itself uses (never your other programs)", sensitive: false };
    case "system.read": {
      // Same wording as the host's install review (crates/mini-host/src/sysread.rs `review_label`).
      const f = list(k.fields);
      const parts = [["cpu", "how busy the processor is"], ["mem", "how much memory is in use"], ["disk", "how full the disks are"], ["net", "how much data the network moves"]].filter(([n]) => f.includes(n)).map(([, t]) => t);
      const procs = f.includes("procs");
      const base = parts.length ? `See ${parts.join(", ")} on this computer (read only)` : "Read numbers about this computer";
      const more = procs ? `${parts.length ? ", and" : ":"} the names, processor and memory of the programs that are running (including programs other than Mini)` : "";
      return { id, title: "This computer's resource use", sentence: base + more, sensitive: procs };
    }
    case "host.desktop": {
      // Same wording as the host's install review (crates/mini-host/src/desktop_gate.rs `review_label`). Every program is
      // named, by the bundle id the app declared: the list is what the person agrees to, so none of it is folded away.
      const apps = list(k.apps);
      const named = apps.length > 1 ? `${apps.slice(0, -1).join(", ")} and ${apps[apps.length - 1]}` : apps.join("");
      const sentence = apps.length
        ? `Read what is on screen in ${named}, and press buttons and type there (asks you each time)`
        : "Read and press in other programs (none is named, so it reaches nothing)";
      return { id, title: "Other programs", sentence, sensitive: true };
    }
    case "browser.data": return { id, title: "Browser data", sentence: "Read and change browser history, bookmarks and downloads", sensitive: true };
    case "collab.messages": return { id, title: "Team messages", sentence: "Read and send your team chats, mentions and mail as you", sensitive: true };
    case "channels.read": return { id, title: "Connected chats", sentence: "See which chat channels are connected", sensitive: false };
    case "channels.send": return { id, title: "Messages to your chats", sentence: "Send you messages through your connected chat channels", sensitive: true };
    case "skills.write": return { id, title: "Save skills", sentence: "Save and change skills in your skills folder after you approve it", sensitive: true };
    case "shell.launcher": return { id, title: "Command bar", sentence: "Arrange your command bar and add commands to it. You are asked before one first runs", sensitive: false };
    case "shell.settings": return { id, title: "Everyday settings", sentence: "Change how Mini looks, where it opens and Do Not Disturb. Mini's own apps only", sensitive: false };
    case "storage.person": return { id, title: "Your own data, across workspaces", sentence: "Keep its own data for you, the same in every workspace. Other apps cannot open it", sensitive: true };
    case "shell.sidebar": return { id, title: "Sidebar", sentence: "Add entries to Mini's sidebar", sensitive: false };
    case "host.service": if (k.confined === true) return { id, title: "Its own program", sentence: `Run its own program on this computer${cmds.length ? ` with ${join(cmds)}` : ""}, kept to this app's own files and data, with no internet`, sensitive: true };
      return { id, title: "Helper program", sentence: cmds.length ? `Keep a helper program running on this computer while you use it: ${join(cmds)}` : "Keep a helper program running on this computer while you use it", sensitive: true };
    // A name this version of Mini does not know (a newer app): say so and light it, so it is never shown as ordinary.
    default: return { id, title: id, sentence: `Not recognised by this version of Mini, so it cannot say what this reaches${reason ? `. The app says: ${reason}` : ""}`, sensitive: true };
  }
}

type CapId = (typeof CAPABILITY_IDS)[number];

/**
 * What each known capability can lead to, for the two "rules out" claims in `capabilitySummary`. `local`: nothing it does
 * sends data over the network. `programs`: it can lead to a program running (a terminal, a process or service, git with
 * its hooks and filters, another app's actions, which may hold a terminal). `host.fs` leads to programs only with write
 * access (a written script or config), see `canRunPrograms`; `host.git` reaches the network only with write access (fetch,
 * pull and push), see `staysLocal`. The table covers every id, so a new capability that is not
 * classified here fails to compile; a claim is never made for an id this version does not know.
 */
export const CAPABILITY_REACH: Record<CapId, { local: boolean; programs: boolean }> = {
  "storage.kv": { local: true, programs: false }, "storage.docs": { local: true, programs: false }, "storage.person": { local: true, programs: false },
  "host.fs": { local: true, programs: false }, "host.git": { local: true, programs: true },
  "host.pty": { local: false, programs: true }, "host.process": { local: false, programs: true }, "host.service": { local: false, programs: true },
  "net.fetch": { local: false, programs: false }, "host.webview": { local: false, programs: false }, vault: { local: false, programs: false },
  model: { local: false, programs: false }, condense: { local: false, programs: false },
  "actions.invoke": { local: false, programs: true }, notify: { local: true, programs: false }, "portal.api": { local: false, programs: false },
  "shell.views": { local: true, programs: false }, "activity.read": { local: true, programs: false }, "browser.data": { local: true, programs: false },
  schedule: { local: true, programs: false }, speech: { local: false, programs: false }, "device.microphone": { local: false, programs: false },
  "shell.sidebar": { local: true, programs: false }, "host.metrics": { local: true, programs: false }, "system.read": { local: true, programs: false },
  "collab.messages": { local: false, programs: false }, "channels.read": { local: true, programs: false }, "channels.send": { local: false, programs: false },
  // Pressing and typing in another program can do whatever that program can: send data out, or run a command in a terminal.
  "host.desktop": { local: false, programs: true },
  // A saved skill is a file in the profile, so nothing leaves; the Agent follows it later and the Agent can run programs.
  "skills.write": { local: true, programs: true },
  // A command it adds may run another app's action, which may hold a terminal, once the person agreed to it.
  "shell.launcher": { local: true, programs: true },
  // A short list of looks, the start page and Do Not Disturb: no address and no program is among them.
  "shell.settings": { local: true, programs: false },
  // Only this computer can ask it, and it gives what the app handed over; it reaches nothing by itself.
  "net.listen": { local: true, programs: false },
  // Mini asks a site for its page, and what an app fills in goes into that address.
  "web.data": { local: false, programs: false },
  "web.api": { local: false, programs: false },
  // Another app's rows, on this computer.
  "shared.data": { local: true, programs: false },
  // The app's own Portal collaboration rooms.
  "collab.room": { local: false, programs: false },
  // It asks a site for a file. What it writes is a PDF under a new name, never a script.
  "web.pdf": { local: false, programs: false },
};
const reachOf = (id: string) => (Object.hasOwn(CAPABILITY_REACH, id) ? CAPABILITY_REACH[id as CapId] : undefined);
/** Whether nothing this request allows sends data over the network. False for an id this version does not know. */
const staysLocal = (r: { id: string; mode?: unknown }): boolean => Boolean(reachOf(r.id)?.local) && !(r.id === "host.git" && r.mode === "rw");
/** Whether this request can lead to a program running. Unknown ids are not ruled out by the caller, so this is only asked of known ones. */
const canRunPrograms = (r: { id: string; mode?: unknown }): boolean => Boolean(reachOf(r.id)?.programs) || (r.id === "host.fs" && r.mode === "rw");
/** `Its own storage` reads as `its own storage` after "Uses"; names (AI, Mini) keep their capital. */
const lowerFirst = (t: string): string => (/^(AI|Mini)\b/.test(t) ? t : `${t.charAt(0).toLowerCase()}${t.slice(1)}`);

/**
 * One plain sentence for a whole request list, shown above the detailed lines in the install review: what it uses, then
 * the two things people most want ruled out. Titles come from `capabilityInfo`, so it cannot disagree with the lines below it.
 * It claims only what the app asked for: "does not ask for network access" is said only when every id is known to be free of it
 * (an unknown id says nothing), and never as "no network", since a program the app runs is outside the manifest.
 */
export function capabilitySummary(requests: readonly { id: string; reason?: string; mode?: unknown; [constraint: string]: unknown }[]): string {
  if (!requests.length) return "It asks for no permissions.";
  const titles: string[] = [];
  for (const r of requests) {
    const t = capabilityInfo(r.id, r as Partial<CapabilityRequest>).title;
    if (!titles.includes(t)) titles.push(t);
  }
  const known = requests.every((r) => reachOf(r.id));
  // Only what the app asked for is described. What a program it runs does later is outside the manifest, so the sentence never says "no network" outright.
  const notAsked: string[] = [];
  if (requests.every(staysLocal)) notAsked.push("network access");
  if (known && !requests.some(canRunPrograms)) notAsked.push("a terminal", "programs");
  const out = `Asks to use ${join(titles.map(lowerFirst), 4)}.`;
  if (!notAsked.length) return out;
  const list = notAsked.length > 1 ? `${notAsked.slice(0, -1).join(", ")} or ${notAsked[notAsked.length - 1]}` : notAsked[0];
  return `${out} It does not ask for ${list}.`;
}

/** Strip a capability request down to its constraint fields (everything except id and reason). */
export function constraintsOf(c: CapabilityRequest): Record<string, unknown> {
  const { id: _i, reason: _r, ...rest } = c;
  return rest;
}
