// What each capability means to a person: the one table the shell's install review and Builder's install preview both read, so
// they cannot drift (plain data and pure functions; no UI, no state). `CAPABILITY_IDS` is the host's list
// (crates/mini-contract CAPABILITIES); sdk/js/test/capabilityTable.test.ts pins it to the Rust source and every id to a case below.
import type { CapabilityRequest } from "./index";

export const CAPABILITY_IDS = [
  "storage.kv", "storage.docs", "storage.person", "host.fs", "host.git", "host.pty", "host.process", "net.fetch", "host.webview", "vault", "model", "condense",
  "actions.invoke", "notify", "portal.api", "shell.views", "activity.read", "browser.data", "schedule", "speech", "device.microphone",
  "shell.sidebar", "host.service", "host.metrics", "system.read", "collab.messages",
  "channels.read", "channels.send", "host.desktop", "skills.write",
] as const;

export interface CapInfo { id: string; title: string; sentence: string; sensitive: boolean }

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const join = (xs: string[], max = 3) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);

/**
 * Endings that are registered like a top-level domain although they have two labels. A short, explicit list, so this is a
 * heuristic and not the full public suffix list: an ending that is missing here reads as an ordinary site.
 */
const TWO_LEVEL_SUFFIXES: ReadonlySet<string> = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "sch.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "co.nz", "net.nz", "org.nz", "govt.nz", "ac.nz",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp", "co.kr", "or.kr", "co.in", "net.in", "org.in", "ac.in", "gov.in",
  "com.br", "net.br", "org.br", "gov.br", "com.cn", "net.cn", "org.cn", "gov.cn", "com.hk", "com.tw", "com.sg", "com.my",
  "com.mx", "com.ar", "com.co", "com.tr", "com.ua", "com.pl", "com.ru", "co.za", "org.za", "co.il", "co.id", "co.th",
]);

/**
 * Does this `net.fetch` host pattern reach far more than one site? It reads the pattern the way the provider does
 * (crates/mini-caps/src/net.rs `parse_pattern`: trimmed, lower case, an optional `:port`, a leading `*.` for subdomains), so
 * ` *.COM ` is judged as `*.com`. Wide: `*`; a `*.` pattern over a bare ending (`*.com`), over fewer than two labels, or over
 * a two-label ending from the short list above (`*.co.uk`, a heuristic); and anything the provider cannot parse (`*.*`,
 * `*:443`, `a*.com`, an empty string), which is lit so that a person looks at it. The portal scan has the same rule
 * (crates/mini-portal/src/scan.rs `is_wide_host_pattern`).
 */
export function isWideHostPattern(pattern: string): boolean {
  const p = String(pattern).trim().toLowerCase();
  if (!p) return true;
  if (p === "*") return true;
  const colon = p.lastIndexOf(":");
  const head = colon < 0 ? "" : p.slice(0, colon);
  const port = colon < 0 ? "" : p.slice(colon + 1);
  const host = colon >= 0 && !head.includes(":") && /^[0-9]+$/.test(port) ? head : p.replace(/^[\[\]]+|[\[\]]+$/g, "");
  if (!host.startsWith("*.")) return host.includes("*") || !host;
  const base = host.slice(2);
  if (!base || base.includes("*")) return true;
  const labels = base.split(".");
  if (labels.some((l) => !l)) return true;
  return labels.length < 2 || TWO_LEVEL_SUFFIXES.has(base);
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
    case "host.git":
      // Read and change includes `push`, which sends commits to the repository's remote (crates/mini-caps/src/git.rs).
      return rw
        ? { id, title: "Git (read, change and push)", sentence: `See and change (stage, commit, worktrees) git repositories in ${roots.length ? join(roots) : "folders you pick"}, and push them to their remote`, sensitive: true }
        : { id, title: "Git (read)", sentence: `See (status, diffs, history) git repositories in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: false };
    case "host.pty": return { id, title: "Terminal", sentence: "Open terminal sessions on this computer", sensitive: true };
    case "host.process": return { id, title: "Run programs", sentence: cmds.length ? `Run programs on this computer: ${join(cmds)}` : "Run programs on this computer", sensitive: true };
    case "net.fetch": {
      // No hosts listed: the provider refuses every request, so the line says that instead of promising the internet.
      if (!hosts.length) return { id, title: "Network", sentence: "Asks for the network but names no websites, so it reaches nothing", sensitive: true };
      const any = hosts.some((h) => h.trim() === "*");
      const wide = any || hosts.some(isWideHostPattern);
      const sentence = any ? "Send and receive data with any website" : wide ? `Send and receive data with a wide range of websites: ${join(hosts)}` : `Send and receive data with ${join(hosts)}`;
      return { id, title: "Network", sentence, sensitive: wide };
    }
    case "host.webview": return { id, title: "Web pages", sentence: "Show web pages inside Mini", sensitive: false };
    case "vault": return { id, title: "Vault", sentence: "Use saved logins and keys when you or a rule allows it. Secrets are never shown to the app", sensitive: true };
    case "model": return { id, title: "AI models", sentence: "Ask your connected AI models, using your keys", sensitive: false };
    case "condense": return { id, title: "Shorten text", sentence: "Shorten text it shows you with your AI model, for display only", sensitive: false };
    case "actions.invoke":
      // `as: "agent"`: its calls are made in your Agent's name (crates/mini-host/src/dispatch.rs `may_act_as_agent`).
      return k.as === "agent"
        ? { id, title: "Act as your agent", sentence: "Can act as your agent: use actions that other apps offer, in your Agent's name", sensitive: true }
        : { id, title: "Other apps", sentence: "Use actions that other apps offer", sensitive: false };
    case "notify": return { id, title: "Notifications", sentence: "Show progress and messages in Mini", sensitive: false };
    case "portal.api": return { id, title: "Portal", sentence: "Talk to your organisation's portal as you", sensitive: true };
    case "shell.views": return { id, title: "Other apps", sentence: "Open other apps and hand them what to do (for example, ask the Agent)", sensitive: false };
    case "schedule": return { id, title: "Schedule", sentence: "Run its own actions on a schedule while Mini is open", sensitive: false };
    case "speech": return { id, title: "Speech on this device", sentence: "Download speech models to this computer when you ask, and remove them", sensitive: false };
    case "device.microphone": return { id, title: "Microphone", sentence: "Use your microphone while you talk to it", sensitive: true };
    case "activity.read": return { id, title: "Activity log", sentence: "Read the activity log", sensitive: true };
    case "host.metrics":
      // `manage: true` adds the two ops that change something: open a cache folder and clear a cache (crates/mini-host/src/metrics.rs).
      return k.manage === true
        ? { id, title: "Mini's own resource use", sentence: "See how much memory, processor and disk space Mini itself uses (never your other programs), open the folders of its caches and clear the ones it can rebuild", sensitive: true }
        : { id, title: "Mini's own resource use", sentence: "See how much memory, processor and disk space Mini itself uses (never your other programs)", sensitive: false };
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
    case "browser.data": return { id, title: "Browser data", sentence: "Read and change browser history, bookmarks and downloads (reserved: not available in this version of Mini)", sensitive: true };
    case "collab.messages": return { id, title: "Team messages", sentence: "Read and send your team chats, mentions and mail as you", sensitive: true };
    case "channels.read": return { id, title: "Connected chats", sentence: "See which chat channels are connected", sensitive: false };
    case "channels.send": return { id, title: "Messages to your chats", sentence: "Send you messages through your connected chat channels", sensitive: true };
    case "skills.write": return { id, title: "Save skills", sentence: "Save a skill to your skills folder after you approve it", sensitive: true };
    case "storage.person": return { id, title: "Your own data, across workspaces", sentence: "Keep data for you that other apps and the Agent can also reach, in every workspace", sensitive: true };
    case "shell.sidebar": return { id, title: "Sidebar", sentence: "Add entries to Mini's sidebar", sensitive: false };
    case "host.service": return { id, title: "Helper program", sentence: cmds.length ? `Keep a helper program running on this computer while you use it: ${join(cmds)}` : "Keep a helper program running on this computer while you use it", sensitive: true };
    // A name this version of Mini does not know (a newer app): say so and light it, so it is never shown as ordinary.
    default: return { id, title: id, sentence: `Not recognised by this version of Mini, so it cannot say what this reaches${reason ? `. The app says: ${reason}` : ""}`, sensitive: true };
  }
}

type CapId = (typeof CAPABILITY_IDS)[number];

/**
 * What each known capability can lead to, for the two "rules out" claims in `capabilitySummary`. `local`: nothing it does
 * sends data over the network. `programs`: it can lead to a program running (a terminal, a process or service, git with
 * its hooks and filters, another app's actions, which may hold a terminal). `host.fs` leads to programs only with write
 * access (a written script or config), see `canRunPrograms`. `host.git` stays on this computer only when it is read-only:
 * with write access it can push to the repository's remote, see `reachesNetwork`. The table covers every id, so a new capability that is not
 * classified here fails to compile; a claim is never made for an id this version does not know.
 */
export const CAPABILITY_REACH: Record<CapId, { local: boolean; programs: boolean }> = {
  "storage.kv": { local: true, programs: false }, "storage.docs": { local: true, programs: false }, "storage.person": { local: true, programs: false },
  "host.fs": { local: true, programs: false }, "host.git": { local: true, programs: true },
  "host.pty": { local: false, programs: true }, "host.process": { local: false, programs: true }, "host.service": { local: false, programs: true },
  "net.fetch": { local: false, programs: false }, "host.webview": { local: false, programs: false }, vault: { local: false, programs: false },
  model: { local: false, programs: false }, condense: { local: false, programs: false },
  "actions.invoke": { local: false, programs: true }, notify: { local: true, programs: false }, "portal.api": { local: false, programs: false },
  "activity.read": { local: true, programs: false }, "browser.data": { local: true, programs: false },
  schedule: { local: true, programs: false }, speech: { local: false, programs: false }, "device.microphone": { local: false, programs: false },
  "shell.sidebar": { local: true, programs: false }, "host.metrics": { local: true, programs: false }, "system.read": { local: true, programs: false },
  "collab.messages": { local: false, programs: false }, "channels.read": { local: true, programs: false }, "channels.send": { local: false, programs: false },
  // Opening another app with work to do is the same reach as using its actions: the Agent it asks can run programs and
  // sends what it is handed to an AI model.
  "shell.views": { local: false, programs: true },
  // Pressing and typing in another program can do whatever that program can: send data out, or run a command in a terminal.
  "host.desktop": { local: false, programs: true },
  // A saved skill is a file in the profile, so nothing leaves; the Agent follows it later and the Agent can run programs.
  "skills.write": { local: true, programs: true },
};
const reachOf = (id: string) => (Object.hasOwn(CAPABILITY_REACH, id) ? CAPABILITY_REACH[id as CapId] : undefined);
type Req = { id: string; mode?: unknown; constraints?: unknown };
/** The request's mode, whether it is written beside the id (a manifest) or under `constraints` (the host's review lines). */
const isRw = (r: Req): boolean => (r.mode ?? (r.constraints as { mode?: unknown } | null | undefined)?.mode) === "rw";
/** Whether this request can lead to a program running. Unknown ids are not ruled out by the caller, so this is only asked of known ones. */
const canRunPrograms = (r: Req): boolean => Boolean(reachOf(r.id)?.programs) || (r.id === "host.fs" && isRw(r));
/** Whether this request can send data over the network: anything not marked `local`, and git with write access (it can push). */
const reachesNetwork = (r: Req): boolean => !reachOf(r.id)?.local || (r.id === "host.git" && isRw(r));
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
  if (!requests.some(reachesNetwork)) notAsked.push("network access");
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
