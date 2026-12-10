// What each capability means to a person: the one table the shell's install review and Builder's install preview both read, so
// they cannot drift (plain data and pure functions; no UI, no state). `CAPABILITY_IDS` is the host's list
// (crates/mini-contract CAPABILITIES); sdk/js/test/capabilityTable.test.ts pins it to the Rust source and every id to a case below.
import type { CapabilityRequest } from "./index";

export const CAPABILITY_IDS = [
  "storage.kv", "storage.docs", "storage.person", "host.fs", "host.git", "host.pty", "host.process", "net.fetch", "host.webview", "vault", "model", "condense",
  "actions.invoke", "notify", "portal.api", "shell.views", "activity.read", "browser.data", "schedule", "speech", "device.microphone",
  "shell.sidebar", "host.service", "host.metrics", "system.read", "collab.messages",
  "channels.read", "channels.send",
] as const;

export interface CapInfo { id: string; title: string; sentence: string; sensitive: boolean }

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const join = (xs: string[], max = 3) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);

/** What a person is told about one capability request: a title, a plain sentence, and whether it is lit as sensitive. */
export function capabilityInfo(id: string, c: Partial<CapabilityRequest> & { constraints?: unknown } = {}): CapInfo {
  const k: Record<string, unknown> = { ...((c.constraints as object) ?? {}), ...c };
  const reason = typeof c.reason === "string" && c.reason ? c.reason : "";
  const hosts = list(k.hosts);
  const roots = list(k.roots);
  const cmds = list(k.commands);
  const rw = k.mode === "rw";
  switch (id) {
    case "storage.kv": return { id, title: "Its own storage", sentence: "Keep its own data on this Mac", sensitive: false };
    case "storage.docs": return { id, title: "Its own search index", sentence: "Search its own documents in this workspace", sensitive: false };
    case "host.fs":
      return { id, title: rw ? "Files (read and change)" : "Files (read)", sentence: `${rw ? "Read and change" : "Read"} files in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: rw };
    case "host.git": return { id, title: rw ? "Git (read and change)" : "Git (read)", sentence: `${rw ? "See and change (stage, commit, worktrees)" : "See (status, diffs, history)"} git repositories in ${roots.length ? join(roots) : "folders you pick"}`, sensitive: rw };
    case "host.pty": return { id, title: "Terminal", sentence: "Open terminal sessions on this Mac", sensitive: true };
    case "host.process": return { id, title: "Run programs", sentence: cmds.length ? `Run programs on this Mac: ${join(cmds)}` : "Run programs on this Mac", sensitive: true };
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
    case "system.read": {
      // Same wording as the host's install review (crates/mini-host/src/sysread.rs `review_label`).
      const f = list(k.fields);
      const parts = [["cpu", "how busy the processor is"], ["mem", "how much memory is in use"], ["disk", "how full the disks are"], ["net", "how much data the network moves"]].filter(([n]) => f.includes(n)).map(([, t]) => t);
      const procs = f.includes("procs");
      const base = parts.length ? `See ${parts.join(", ")} on this computer (read only)` : "Read numbers about this computer";
      const more = procs ? `${parts.length ? ", and" : ":"} the names, processor and memory of the programs that are running (including programs other than Mini)` : "";
      return { id, title: "This computer's resource use", sentence: base + more, sensitive: procs };
    }
    case "browser.data": return { id, title: "Browser data", sentence: "Read and change browser history, bookmarks and downloads", sensitive: true };
    case "collab.messages": return { id, title: "Team messages", sentence: "Read and send your team chats, mentions and mail as you", sensitive: true };
    case "channels.read": return { id, title: "Connected chats", sentence: "See which chat channels are connected", sensitive: false };
    case "channels.send": return { id, title: "Messages to your chats", sentence: "Send you messages through your connected chat channels", sensitive: true };
    case "storage.person": return { id, title: "Your own data, across workspaces", sentence: "Keep data for you that other apps and the Agent can also reach, in every workspace", sensitive: true };
    case "shell.sidebar": return { id, title: "Sidebar", sentence: "Add entries to Mini's sidebar", sensitive: false };
    case "host.service": return { id, title: "Helper program", sentence: cmds.length ? `Keep a helper program running on this Mac while you use it: ${join(cmds)}` : "Keep a helper program running on this Mac while you use it", sensitive: true };
    // A name this version of Mini does not know (a newer app): say so and light it, so it is never shown as ordinary.
    default: return { id, title: id, sentence: `Not recognised by this version of Mini, so it cannot say what this reaches${reason ? `. The app says: ${reason}` : ""}`, sensitive: true };
  }
}

/** Capabilities that keep to this Mac: nothing they do sends data over the network. Everything else (or any id this version does not know) is never called offline. */
const STAYS_ON_THIS_MAC: ReadonlySet<string> = new Set([
  "storage.kv", "storage.docs", "storage.person", "host.fs", "host.git", "notify", "shell.views", "activity.read", "browser.data",
  "schedule", "shell.sidebar", "host.metrics", "system.read", "channels.read",
]);
/** Capabilities that can run programs, so "no terminal" is only said when none of them is asked for. */
const RUNS_PROGRAMS: ReadonlySet<string> = new Set(["host.pty", "host.process", "host.service"]);

/**
 * One plain sentence for a whole request list, shown above the detailed lines in the install review: what it uses, then
 * the two things people most want ruled out. Titles come from `capabilityInfo`, so it cannot disagree with the lines below it.
 * A "no network" or "no terminal" claim is made only when every id is known to be free of it; an unknown id says nothing.
 */
export function capabilitySummary(requests: readonly { id: string; reason?: string; [constraint: string]: unknown }[]): string {
  if (!requests.length) return "It asks for no permissions.";
  const titles: string[] = [];
  for (const r of requests) {
    const t = capabilityInfo(r.id, r as Partial<CapabilityRequest>).title;
    if (!titles.includes(t)) titles.push(t);
  }
  const known = requests.every((r) => (CAPABILITY_IDS as readonly string[]).includes(r.id));
  const ruledOut: string[] = [];
  if (requests.every((r) => STAYS_ON_THIS_MAC.has(r.id))) ruledOut.push("no network");
  if (known && !requests.some((r) => RUNS_PROGRAMS.has(r.id))) ruledOut.push("no terminal or programs");
  const out = `Uses ${join(titles, 4)}.`;
  return ruledOut.length ? `${out} ${ruledOut[0]!.charAt(0).toUpperCase()}${ruledOut.join(", ").slice(1)}.` : out;
}

/** Strip a capability request down to its constraint fields (everything except id and reason). */
export function constraintsOf(c: CapabilityRequest): Record<string, unknown> {
  const { id: _i, reason: _r, ...rest } = c;
  return rest;
}
