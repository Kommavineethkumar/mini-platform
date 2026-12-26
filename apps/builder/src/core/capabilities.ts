// The capabilities an app can ask for, and what the person is told about each at install.
// The list and the install-review sentences are the shared table in sdk/types/capabilities.ts (the same one the shell reads);
// test/capabilities.test.ts pins both. What stays here is Builder-only: starter picks, least-privilege hints, manifest helpers.
import { CAPABILITY_IDS, capabilityInfo, type CapInfo } from "@mini/types";
import type { CapDraft } from "./types";

export { CAPABILITY_IDS };

/** The manifest's name for this workspace's folder. */
const WORKSPACE = "${workspace}";

/** Granted without a review prompt (crates/mini-contract AUTO_GRANTED). */
export const AUTO_GRANTED: readonly string[] = ["storage.kv", "storage.docs", "notify", "shell.sidebar"];

/** The ones a starter app is likely to want, in the order Builder lists them. The rest sit under "More". */
export const COMMON: readonly string[] = ["storage.kv", "notify", "host.fs", "net.fetch", "schedule", "actions.invoke", "shell.views", "model"];

/** The sentence in the install review; `sensitive` is shown with a warning mark (and the words "Look closely"), never by colour alone. */
export type Review = CapInfo;

/** What the install review says about a capability request. The shell's words, from the shared table. An id it does not know reads as sensitive. */
export function review(c: Pick<CapDraft, "id" | "hosts" | "roots" | "mode">): Review {
  // A folder named by its manifest variable is read as the folder it is, in the words the Library uses.
  const roots = c.roots?.map((r) => r.replace(WORKSPACE, "this workspace’s folder").replace("${home}", "your home folder"));
  return capabilityInfo(c.id, { hosts: c.hosts, roots, mode: c.mode });
}

/** A capability by its plain name ("Notifications"). An id Mini does not know is its own name. */
export const capabilityName = (id: string): string => capabilityInfo(id, {}).title;

/**
 * What the requests that need the person's OK let the app do, as one plain sentence part: "send and receive data with
 * api.example.com and ask your connected AI models, using your keys". Empty when nothing needs an OK.
 */
export function asksSentence(caps: readonly CapDraft[]): string {
  const parts = caps
    .filter((c) => !AUTO_GRANTED.includes(c.id))
    .map((c) => {
      const s = review(c).sentence;
      return s.charAt(0).toLowerCase() + s.slice(1);
    });
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** One line on what to ask for instead, shown beside a capability that is wider than a starter app usually needs. */
export const LEAST_PRIVILEGE: Record<string, string> = {
  "storage.kv": "Needed for anything the app should remember.",
  "host.fs": "Prefer read-only, and name one folder instead of the whole home folder.",
  "net.fetch": "List only the hosts the app talks to. Never `*`.",
  "host.git": "Prefer read-only (status and diffs); ask for rw only if the app commits or makes worktrees.",
  "host.pty": "A terminal can do anything you can: ask only if the app is a terminal.",
  "host.process": "Name the exact programs, not a shell.",
  "vault": "Secrets are never shown to the app; ask only if it signs in for you.",
  "portal.api": "Gives the app your organisation login: ask only if it is a team tool.",
  "activity.read": "Shows what other apps did: ask only if the app summarises activity.",
  "browser.data": "Reads your history: ask only for a browser tool.",
  "device.microphone": "Ask only while the person is talking to the app.",
};

/** The reason that goes into a new request: short, in the person's terms. */
export function defaultReason(id: string): string {
  switch (id) {
    case "storage.kv": return "Keep your settings and what you add.";
    case "notify": return "Tell you when something needs your attention.";
    case "host.fs": return "Read and write files in your workspace folder.";
    case "net.fetch": return "Reach the sites you list.";
    case "schedule": return "Run on time while Mini is open.";
    case "actions.invoke": return "Use actions that other apps offer.";
    case "shell.views": return "Open other apps and hand them work.";
    case "model": return "Ask your connected AI models.";
    case "web.pdf": return "Save a PDF you choose into your workspace.";
    case "condense": return "Shorten long text on screen, or translate it, when you ask.";
    default: return "";
  }
}

/** A request with the constraint fields its capability needs, ready to edit. */
export function newCapability(id: string): CapDraft {
  const c: CapDraft = { id, reason: defaultReason(id) };
  if (id === "host.fs" || id === "host.git") { c.roots = [WORKSPACE]; c.mode = "r"; }
  if (id === "net.fetch") c.hosts = [];
  return c;
}

/** Does this capability take extra fields that the manifest must carry (hosts, roots)? */
export const takesHosts = (id: string) => id === "net.fetch";
export const takesFolders = (id: string) => id === "host.fs" || id === "host.git";

/** The capability request as it is written in manifest.json. */
export function toManifestCapability(c: CapDraft): Record<string, unknown> {
  const out: Record<string, unknown> = { id: c.id };
  if (c.id === "net.fetch") out.hosts = c.hosts ?? [];
  if (c.id === "host.fs" || c.id === "host.git") { out.roots = c.roots?.length ? c.roots : [WORKSPACE]; out.mode = c.mode ?? "r"; }
  if (c.reason.trim()) out.reason = c.reason.trim();
  return out;
}

// ---- which capabilities does the code use?

// Every id of the shared table is here: with one missing the checks stop, and no app that is made as code opens.
const USES: Record<(typeof CAPABILITY_IDS)[number], RegExp> = {
  "storage.kv": /["']storage\.kv["']|\bmini\.kv\b/,
  "storage.docs": /["']storage\.docs["']|\bindexedSearchKeys\s*\(/,
  "storage.person": /["']storage\.person["']/,
  "host.fs": /["']host\.fs["']|\bmini\.fs\b/,
  "host.git": /["']host\.git["']|\bmini\.git\b/,
  "host.pty": /["']host\.pty["']|\bmini\.pty\b/,
  "host.process": /["']host\.process["']/,
  "net.fetch": /["']net\.fetch["']|\bmini\.net\b/,
  "host.webview": /["']host\.webview["']|\bmini\.webview\b/,
  "vault": /["']vault["']|\bmini\.vault\b/,
  "model": /["']model["']|\bmini\.model\b/,
  "condense": /["']condense["']|\bmini\.condense\b/,
  "actions.invoke": /\bctx\.invoke\(|\bmini\.invoke\(/,
  "notify": /["']notify["']|\bmini\.notify\b/,
  "portal.api": /["']portal\.api["']|\bmini\.portal\b/,
  "shell.views": /["']shell\.views["']|\bmini\.ui\.openView\b/,
  "activity.read": /["']activity\.read["']|\bmini\.activity\b/,
  "browser.data": /["']browser\.data["']/,
  "schedule": /["']schedule["']/,
  "web.pdf": /["']web\.pdf["']/,
  "speech": /["']speech["']/,
  "device.microphone": /["']device\.microphone["']/,
  "shell.sidebar": /["']shell\.sidebar["']|\bmini\.sidebar\b/,
  "host.service": /["']host\.service["']/,
  "host.metrics": /["']host\.metrics["']/,
  "system.read": /["']system\.read["']/,
  "host.desktop": /["']host\.desktop["']/,
  "collab.messages": /["']collab\.messages["']|\bmini\.messages\b/,
  "collab.room": /["']collab\.room["']/,
  "channels.read": /["']channels\.read["']|\bmini\.channels\.list\b/,
  "channels.send": /["']channels\.send["']|\bmini\.channels\.send\b/,
  "skills.write": /["']skills\.write["']/,
  "shell.launcher": /["']shell\.launcher["']/,
  "shell.settings": /["']shell\.settings["']/,
  "net.listen": /["']net\.listen["']/,
  "web.data": /["']web\.data["']|\bmini\.webData\b/,
  "web.api": /["']web\.api["']|\bmini\.webApi\b/,
  "shared.data": /["']shared\.data["']|\bmini\.sharedData\b/,
};

/** The capabilities the code reaches for (a plain reading of `ctx.cap("…")`, `mini.cap("…")` and the `mini.*` helpers). */
export function usedCapabilities(...sources: string[]): string[] {
  const text = sources.join("\n");
  return CAPABILITY_IDS.filter((id) => USES[id].test(text));
}

/** Does the code write or delete through host.fs? (A read-only request is enough when it does not.) */
export function writesFiles(...sources: string[]): boolean {
  const text = sources.join("\n");
  return /["']host\.fs["']\s*,\s*["'](write|mkdir|remove)["']/.test(text) || /\bmini\.fs\.(write|mkdir|remove)\b/.test(text);
}
