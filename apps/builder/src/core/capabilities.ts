// The capabilities an app can ask for, and what the person is told about each at install.
// `CAPABILITY_IDS` is the host's list (crates/mini-contract CAPABILITIES) and `review` uses the same sentences as the shell's
// install review (ui/shell/src/pages/common/capabilities.ts); test/capabilities.test.ts pins both.
import type { CapDraft } from "./types";

export const CAPABILITY_IDS = [
  "storage.kv", "storage.docs", "storage.person", "host.fs", "host.git", "host.pty", "host.process", "net.fetch", "host.webview", "vault", "model", "condense",
  "actions.invoke", "notify", "portal.api", "shell.views", "activity.read", "browser.data", "schedule", "speech", "device.microphone",
  "shell.sidebar", "host.service", "host.metrics", "system.read", "collab.messages",
] as const;

/** Granted without a review prompt (crates/mini-contract AUTO_GRANTED). */
export const AUTO_GRANTED: readonly string[] = ["storage.kv", "storage.docs", "notify", "shell.sidebar"];

/** The ones a starter app is likely to want, in the order Builder lists them. The rest sit under "More". */
export const COMMON: readonly string[] = ["storage.kv", "notify", "host.fs", "net.fetch", "schedule", "actions.invoke", "shell.views", "model"];

export interface Review {
  id: string;
  title: string;
  /** The sentence in the install review. */
  sentence: string;
  /** Shown with a warning mark in the review. */
  sensitive: boolean;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const join = (xs: string[], max = 3) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);

/** What the install review says about a capability request. Same words as the shell. */
export function review(c: Pick<CapDraft, "id" | "hosts" | "roots" | "mode">): Review {
  const id = c.id;
  const hosts = list(c.hosts);
  const roots = list(c.roots);
  const rw = c.mode === "rw";
  switch (id) {
    case "storage.kv": return { id, title: "Its own storage", sentence: "Keep its own data on this Mac", sensitive: false };
    case "storage.docs": return { id, title: "Its own search index", sentence: "Search its own documents in this workspace", sensitive: false };
    case "host.fs": return { id, title: rw ? "Files (read and change)" : "Files (read)", sentence: `${rw ? "Read and change" : "Read"} files in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: rw };
    case "host.git": return { id, title: rw ? "Git (read and change)" : "Git (read)", sentence: `${rw ? "See and change (stage, commit, worktrees)" : "See (status, diffs, history)"} git repositories in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: rw };
    case "host.pty": return { id, title: "Terminal", sentence: "Open terminal sessions on this Mac", sensitive: true };
    case "host.process": return { id, title: "Run programs", sentence: "Run programs on this Mac", sensitive: true };
    case "net.fetch": {
      const wide = hosts.some((h) => h === "*" || h === "*.*");
      return { id, title: "Network", sentence: hosts.length ? `Send and receive data with ${wide ? "any website" : join(hosts)}` : "Send and receive data over the internet", sensitive: wide || !hosts.length };
    }
    case "host.webview": return { id, title: "Web pages", sentence: "Show web pages inside Mini", sensitive: false };
    case "vault": return { id, title: "Vault", sentence: "Use saved logins and keys when you or a rule allows it. Secrets are never shown to the app", sensitive: true };
    case "model": return { id, title: "AI models", sentence: "Ask your connected AI models, using your keys", sensitive: false };
    case "condense": return { id, title: "Shorten text", sentence: "Shorten text it shows you with your AI model, for display only", sensitive: false };
    case "actions.invoke": return { id, title: "Other apps", sentence: "Use actions that other apps offer", sensitive: false };
    case "notify": return { id, title: "Notifications", sentence: "Show progress and messages in Mini", sensitive: false };
    case "portal.api": return { id, title: "Portal", sentence: "Talk to your organisation's portal as you", sensitive: true };
    case "shell.views": return { id, title: "Other apps", sentence: "Open other apps and hand them what to do", sensitive: false };
    case "schedule": return { id, title: "Schedule", sentence: "Run its own actions on a schedule while Mini is open", sensitive: false };
    case "speech": return { id, title: "Speech on this device", sentence: "Download speech models to this computer when you ask, and remove them", sensitive: false };
    case "device.microphone": return { id, title: "Microphone", sentence: "Use your microphone while you talk to it", sensitive: true };
    case "activity.read": return { id, title: "Activity log", sentence: "Read the activity log", sensitive: true };
    case "host.metrics": return { id, title: "Mini's own resource use", sentence: "See how much memory, processor and disk space Mini itself uses (never your other programs)", sensitive: false };
    case "system.read": return { id, title: "This computer's resource use", sentence: "Read numbers about this computer", sensitive: false };
    case "collab.messages": return { id, title: "Team messages", sentence: "Read and send your team chats, mentions and mail as you", sensitive: true };
    case "browser.data": return { id, title: "Browser data", sentence: "Read and change browser history, bookmarks and downloads", sensitive: true };
    default: return { id, title: id, sentence: "Use a Mini capability", sensitive: false };
  }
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
    case "condense": return "Shorten long text on screen when you pinch or ask.";
    default: return "";
  }
}

/** A request with the constraint fields its capability needs, ready to edit. */
export function newCapability(id: string): CapDraft {
  const c: CapDraft = { id, reason: defaultReason(id) };
  if (id === "host.fs" || id === "host.git") { c.roots = ["${workspace}"]; c.mode = "r"; }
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
  if (c.id === "host.fs" || c.id === "host.git") { out.roots = c.roots?.length ? c.roots : ["${workspace}"]; out.mode = c.mode ?? "r"; }
  if (c.reason.trim()) out.reason = c.reason.trim();
  return out;
}

// ---- which capabilities does the code use?

const USES: Record<string, RegExp> = {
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
  "speech": /["']speech["']/,
  "device.microphone": /["']device\.microphone["']/,
  "shell.sidebar": /["']shell\.sidebar["']|\bmini\.sidebar\b/,
  "host.service": /["']host\.service["']/,
  "host.metrics": /["']host\.metrics["']/,
  "system.read": /["']system\.read["']/,
  "collab.messages": /["']collab\.messages["']|\bmini\.messages\b/,
};

/** The capabilities the code reaches for (a plain reading of `ctx.cap("…")`, `mini.cap("…")` and the `mini.*` helpers). */
export function usedCapabilities(...sources: string[]): string[] {
  const text = sources.join("\n");
  return CAPABILITY_IDS.filter((id) => USES[id]!.test(text));
}

/** Does the code write or delete through host.fs? (A read-only request is enough when it does not.) */
export function writesFiles(...sources: string[]): boolean {
  const text = sources.join("\n");
  return /["']host\.fs["']\s*,\s*["'](write|mkdir|remove)["']/.test(text) || /\bmini\.fs\.(write|mkdir|remove)\b/.test(text);
}
